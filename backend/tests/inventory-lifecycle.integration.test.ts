import "dotenv/config";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import {
  inventoryAreas,
  inventoryObservations,
  inventoryScanSessions,
  inventorySessionAreas,
} from "../src/db/schema.js";

const url = process.env.TEST_DATABASE_URL;
if (process.env.REQUIRE_TEST_DATABASE === "1" && !url)
  throw new Error("Set a local TEST_DATABASE_URL");

describe("inventory lifecycle API", { skip: !url }, () => {
  const parsed = new URL(url!);
  if (
    !["postgres:", "postgresql:"].includes(parsed.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
    parsed.pathname !== "/student_cupboard_test" ||
    parsed.search ||
    parsed.hash
  )
    throw new Error(
      "Tests require a local student_cupboard_test URL without query parameters or fragments",
    );
  const { db, pool } = createDatabase({
    connectionString: url,
    ssl: false,
    connectionTimeoutMillis: 2000,
  });
  const marker = `lifecycle-${randomUUID()}`;
  const staff = { id: marker, role: "staff" as const, token: randomUUID() };
  const coworker = {
    id: `${marker}-staff`,
    role: "staff" as const,
    token: randomUUID(),
  };
  const viewer = {
    id: `${marker}-viewer`,
    role: "viewer" as const,
    token: randomUUID(),
  };
  const app = createApp(db, { staff: [staff, coworker, viewer] });
  const areaPath = "/api/inventory/areas";
  const sessionPath = "/api/inventory/scan-sessions";
  const observationPath = "/api/inventory/observations";
  const areaIds: string[] = [];

  async function request(
    path: string,
    {
      method = "GET",
      input,
      token = staff.token,
      key,
    }: {
      method?: string;
      input?: unknown;
      token?: string | null;
      key?: string;
    } = {},
  ) {
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    if (key) headers.set("Idempotency-Key", key);
    if (input !== undefined) headers.set("Content-Type", "application/json");
    const response = await app.request(path, {
      method,
      headers,
      body: JSON.stringify(input),
    });
    return {
      status: response.status,
      location: response.headers.get("Location"),
      body: await response.json(),
    };
  }

  async function createArea(suffix: string) {
    const name = `${marker} ${suffix}`;
    const response = await request(areaPath, {
      method: "POST",
      input: { name: ` ${name} ` },
    });
    assert.equal(response.status, 201);
    const area = response.body.data;
    areaIds.push(area.id);
    assert.equal(area.name, name);
    assert.equal(area.archivedAt, null);
    assert.equal(response.location, `${areaPath}/${area.id}`);
    return area;
  }

  before(async () => {
    assert.equal(
      (await pool.query("select current_database() as name")).rows[0].name,
      "student_cupboard_test",
    );
    await migrate(db, { migrationsFolder: "./drizzle" });
  });
  after(async () => {
    try {
      await db.transaction(async (tx) => {
        const actors = [staff.id, coworker.id];
        const sessions = await tx
          .select({ id: inventoryScanSessions.id })
          .from(inventoryScanSessions)
          .where(inArray(inventoryScanSessions.actorId, actors));
        await tx
          .delete(inventoryObservations)
          .where(inArray(inventoryObservations.actorId, actors));
        if (sessions.length) {
          const sessionIds = sessions.map(({ id }) => id);
          await tx
            .delete(inventorySessionAreas)
            .where(inArray(inventorySessionAreas.sessionId, sessionIds));
          await tx
            .delete(inventoryScanSessions)
            .where(inArray(inventoryScanSessions.id, sessionIds));
        }
        if (areaIds.length)
          await tx
            .delete(inventoryAreas)
            .where(inArray(inventoryAreas.id, areaIds));
      });
    } finally {
      await pool.end();
    }
  });

  test("registers, lists, renames, archives and restores an area under the same ID", async () => {
    const area = await createArea("Shelf A");
    const active = await request(`${areaPath}?limit=100`);
    assert.equal(active.status, 200);
    assert.ok(
      active.body.data.some((row: { id: string }) => row.id === area.id),
    );
    assert.equal(active.body.pagination.limit, 100);
    const path = `${areaPath}/${area.id}`;
    assert.deepEqual((await request(path)).body, { data: area });

    const name = `${marker} North shelf`;
    const archived = await request(path, {
      method: "PATCH",
      input: { name, archived: true },
    });
    assert.equal(archived.status, 200);
    assert.equal(archived.body.data.name, name);
    assert.equal(archived.body.data.id, area.id);
    assert.ok(Number.isFinite(Date.parse(archived.body.data.archivedAt)));
    assert.deepEqual(
      (await request(path, { method: "PATCH", input: { archived: true } }))
        .body,
      archived.body,
    );
    assert.deepEqual((await request(path)).body, archived.body);
    const defaultList = await request(`${areaPath}?limit=100`);
    assert.ok(
      defaultList.body.data.every((row: { id: string }) => row.id !== area.id),
    );
    const allAreas = await request(
      `${areaPath}?limit=100&includeArchived=true`,
    );
    assert.ok(
      allAreas.body.data.some((row: { id: string }) => row.id === area.id),
    );
    const restored = await request(path, {
      method: "PATCH",
      input: { archived: false },
    });
    assert.deepEqual(restored.body.data, { ...area, name });
  });

  test("rejects invalid area requests and duplicate names even when archived", async () => {
    const area = await createArea("Archived shelf");
    const another = await createArea("Spare shelf");
    await request(`${areaPath}/${area.id}`, {
      method: "PATCH",
      input: { archived: true },
    });
    for (const requestOptions of [
      {
        path: areaPath,
        method: "POST",
        input: { name: area.name.toUpperCase() },
      },
      {
        path: `${areaPath}/${another.id}`,
        method: "PATCH",
        input: { name: area.name },
      },
    ]) {
      const { path, ...options } = requestOptions;
      const response = await request(path, options);
      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, "CONFLICT");
    }
    for (const input of [
      {},
      { name: "" },
      { name: "Shelf\nB" },
      { name: "x".repeat(121) },
      { name: "ok", archived: true },
    ]) {
      assert.equal(
        (await request(areaPath, { method: "POST", input })).status,
        400,
      );
    }
    for (const input of [{}, { archived: "true" }, { id: area.id }]) {
      assert.equal(
        (await request(`${areaPath}/${area.id}`, { method: "PATCH", input }))
          .status,
        400,
      );
    }
    for (const query of [
      "includeArchived=1",
      "includeArchived=true&includeArchived=false",
      "unknown=1",
      "limit=0",
    ]) {
      assert.equal((await request(`${areaPath}?${query}`)).status, 400);
    }
    assert.equal((await request(`${areaPath}/invalid`)).status, 400);
    const missing = await request(`${areaPath}/${randomUUID()}`);
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, "AREA_NOT_FOUND");
  });

  test("requires staff credentials for area reads and management", async () => {
    const area = await createArea("Protected shelf");
    for (const [path, method, input] of [
      [areaPath, "GET", undefined],
      [`${areaPath}/${area.id}`, "GET", undefined],
      [areaPath, "POST", { name: "Forbidden" }],
      [`${areaPath}/${area.id}`, "PATCH", { archived: true }],
    ] as const) {
      assert.equal(
        (await request(path, { method, input, token: null })).status,
        401,
      );
      assert.equal(
        (await request(path, { method, input, token: viewer.token })).status,
        403,
      );
    }
    assert.deepEqual((await request(`${areaPath}/${area.id}`)).body.data, area);
  });

  test("creates individual and full sessions and preserves the original manifest on replay", async () => {
    const chosen = await createArea("Selected area");
    const retired = await createArea("Retired prior to session");
    await request(`${areaPath}/${retired.id}`, {
      method: "PATCH",
      input: { archived: true },
    });
    const input = { mode: "individual", areaIds: [chosen.id] };
    const key = randomUUID();
    const individual = await request(sessionPath, {
      method: "POST",
      input,
      key,
    });
    assert.equal(individual.status, 201);
    assert.equal(
      individual.location,
      `${sessionPath}/${individual.body.data.id}`,
    );
    assert.deepEqual(individual.body.data.areaIds, [chosen.id]);
    assert.equal(individual.body.data.isOwner, true);
    assert.equal(individual.body.data.closedAt, null);
    assert.equal(individual.body.data.actorId, staff.id);
    const same = await request(sessionPath, { method: "POST", input, key });
    assert.equal(same.status, 200);
    assert.equal(same.location, individual.location);
    assert.deepEqual(same.body, individual.body);

    const fullKey = randomUUID();
    const full = await request(sessionPath, {
      method: "POST",
      input: { mode: "full" },
      key: fullKey,
    });
    assert.equal(full.status, 201);
    assert.ok(full.body.data.areaIds.includes(chosen.id));
    assert.ok(!full.body.data.areaIds.includes(retired.id));
    const newer = await createArea("Registered after session opened");
    const archived = await request(`${areaPath}/${chosen.id}`, {
      method: "PATCH",
      input: { name: `${marker} New shelf name`, archived: true },
    });
    assert.equal(archived.status, 200);
    assert.deepEqual((await request(full.location!)).body, full.body);
    assert.deepEqual(
      (
        await request(sessionPath, {
          method: "POST",
          input: { mode: "full" },
          key: fullKey,
        })
      ).body,
      full.body,
    );
    assert.deepEqual(
      (await request(sessionPath, { method: "POST", input, key })).body,
      individual.body,
    );
    const next = await request(sessionPath, {
      method: "POST",
      input: { mode: "full" },
      key: randomUUID(),
    });
    assert.equal(next.status, 201);
    assert.ok(next.body.data.areaIds.includes(newer.id));
    assert.ok(!next.body.data.areaIds.includes(chosen.id));

    const conflict = await request(sessionPath, {
      method: "POST",
      input: { mode: "full" },
      key,
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, "IDEMPOTENCY_CONFLICT");
  });

  test("lists open and closed sessions, restricts closure to the creator, and closes idempotently", async () => {
    const area = await createArea("Owning session area");
    const input = { mode: "individual", areaIds: [area.id] };
    const key = randomUUID();
    const opened = await request(sessionPath, { method: "POST", input, key });
    assert.equal(opened.status, 201);
    const location = opened.location!;
    const closePath = `${location}/close`;
    const read = await request(location, { token: coworker.token });
    assert.equal(read.status, 200);
    assert.deepEqual(read.body.data, { ...opened.body.data, isOwner: false });
    for (const [path, method, maybeInput] of [
      [sessionPath, "GET", undefined],
      [location, "GET", undefined],
      [sessionPath, "POST", input],
      [closePath, "POST", undefined],
    ] as const) {
      const options = { method, input: maybeInput, key: randomUUID() };
      assert.equal(
        (await request(path, { ...options, token: null })).status,
        401,
      );
      assert.equal(
        (await request(path, { ...options, token: viewer.token })).status,
        403,
      );
    }
    assert.equal(
      (await request(closePath, { method: "POST", token: coworker.token }))
        .status,
      403,
    );
    const open = await request(`${sessionPath}?status=open&limit=100`, {
      token: coworker.token,
    });
    assert.ok(
      open.body.data.some(
        (row: { id: string; isOwner: boolean }) =>
          row.id === opened.body.data.id && !row.isOwner,
      ),
    );
    const closed = await Promise.all([
      request(closePath, { method: "POST" }),
      request(closePath, { method: "POST" }),
    ]);
    for (const result of closed) {
      assert.equal(result.status, 200);
      assert.ok(
        Date.parse(result.body.data.closedAt) >=
          Date.parse(opened.body.data.createdAt),
      );
      assert.deepEqual(result.body.data.areaIds, [area.id]);
      assert.deepEqual(result.body, closed[0]!.body);
    }
    const reloaded = await request(sessionPath, { method: "POST", input, key });
    assert.equal(reloaded.status, 200);
    assert.deepEqual(reloaded.body, closed[0]!.body);
    const historical = await request(`${sessionPath}?status=closed&limit=100`);
    assert.ok(
      historical.body.data.some(
        (row: { id: string }) => row.id === opened.body.data.id,
      ),
    );
    const remainingOpen = await request(`${sessionPath}?status=open&limit=100`);
    assert.ok(
      remainingOpen.body.data.every(
        (row: { id: string }) => row.id !== opened.body.data.id,
      ),
    );
  });

  test("validates session endpoints and leaves the key reusable after a failed creation", async () => {
    const area = await createArea("Valid session area");
    for (const input of [
      {},
      { mode: "invalid" },
      { mode: "full", areaIds: [] },
      { mode: "individual", areaIds: [] },
      { mode: "individual", areaIds: [area.id, area.id] },
      { mode: "individual", areaIds: ["invalid"] },
      { mode: "individual", areaIds: [area.id], actorId: coworker.id },
    ]) {
      const result = await request(sessionPath, {
        method: "POST",
        key: randomUUID(),
        input,
      });
      assert.equal(result.status, 400, JSON.stringify(input));
      assert.equal(result.body.error.code, "VALIDATION_ERROR");
    }
    assert.equal(
      (await request(sessionPath, { method: "POST", input: { mode: "full" } }))
        .status,
      400,
    );
    for (const query of [
      "status=invalid",
      "status=open&status=closed",
      "other=1",
      "page=0",
    ])
      assert.equal((await request(`${sessionPath}?${query}`)).status, 400);
    const key = randomUUID();
    const unknownArea = await request(sessionPath, {
      method: "POST",
      key,
      input: { mode: "individual", areaIds: [randomUUID()] },
    });
    assert.equal(unknownArea.status, 404);
    assert.equal(unknownArea.body.error.code, "AREA_NOT_FOUND");
    const input = { mode: "individual", areaIds: [area.id] };
    await request(`${areaPath}/${area.id}`, {
      method: "PATCH",
      input: { archived: true },
    });
    const archived = await request(sessionPath, { method: "POST", key, input });
    assert.equal(archived.status, 409);
    assert.equal(archived.body.error.code, "AREA_ARCHIVED");
    await request(`${areaPath}/${area.id}`, {
      method: "PATCH",
      input: { archived: false },
    });
    const created = await request(sessionPath, { method: "POST", key, input });
    assert.equal(created.status, 201);
    assert.equal(
      (
        await request(`${created.location}/close`, {
          method: "POST",
          input: {},
        })
      ).status,
      400,
    );
    assert.equal((await request(`${sessionPath}/invalid`)).status, 400);
    const missing = `${sessionPath}/${randomUUID()}`;
    for (const response of [
      await request(missing),
      await request(`${missing}/close`, { method: "POST" }),
    ]) {
      assert.equal(response.status, 404);
      assert.equal(response.body.error.code, "SESSION_NOT_FOUND");
    }
  });

  test("keeps archived area associations and observation history after API closure", async () => {
    const area = await createArea("Archive while capturing");
    const session = await request(sessionPath, {
      method: "POST",
      key: randomUUID(),
      input: { mode: "individual", areaIds: [area.id] },
    });
    assert.equal(session.status, 201);
    const input = {
      observedAt: "2026-11-23T17:15:30Z",
      areaId: area.id,
      scannerResult: { barcode: "00123" },
    };
    const archived = await request(`${areaPath}/${area.id}`, {
      method: "PATCH",
      input: { archived: true },
    });
    assert.equal(archived.status, 200);
    const standalone = await request(observationPath, {
      method: "POST",
      key: randomUUID(),
      input,
    });
    assert.equal(standalone.status, 409);
    assert.equal(standalone.body.error.code, "AREA_ARCHIVED");
    const grouped = { ...input, sessionId: session.body.data.id };
    const options = { method: "POST", key: randomUUID(), input: grouped };
    assert.equal(
      (await request(observationPath, { ...options, token: coworker.token }))
        .status,
      403,
    );
    const captured = await request(observationPath, options);
    assert.equal(captured.status, 201);
    const closed = await request(`${session.location}/close`, {
      method: "POST",
    });
    assert.equal(closed.status, 200);
    assert.deepEqual(closed.body.data.areaIds, [area.id]);
    const afterClose = await request(observationPath, {
      ...options,
      key: randomUUID(),
    });
    assert.equal(afterClose.status, 409);
    assert.equal(afterClose.body.error.code, "SESSION_CLOSED");
    const replay = await request(observationPath, options);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, captured.body);
    const history = await request(
      `${observationPath}?sessionId=${grouped.sessionId}&areaId=${area.id}`,
      { token: coworker.token },
    );
    assert.equal(history.status, 200);
    assert.deepEqual(history.body.data, [captured.body.data]);
  });
});

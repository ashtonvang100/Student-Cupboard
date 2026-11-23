import "dotenv/config";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import { inventoryAreas } from "../src/db/schema.js";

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
  const viewer = {
    id: `${marker}-viewer`,
    role: "viewer" as const,
    token: randomUUID(),
  };
  const app = createApp(db, { staff: [staff, viewer] });
  const areaPath = "/api/inventory/areas";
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
      if (areaIds.length)
        await db
          .delete(inventoryAreas)
          .where(inArray(inventoryAreas.id, areaIds));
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
});

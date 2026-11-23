import "dotenv/config";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import {
  categories,
  inventory,
  inventoryAreaCounts,
  inventoryAreas,
  inventoryObservations,
  inventoryScans,
  inventoryScanSessions,
  inventorySessionAreas,
  inventoryTransactions,
  products,
} from "../src/db/schema.js";
import { createInventoryScanSession } from "../src/services/scan-session-persistence.js";
import { scannerContractFixtures } from "./scanner-contract-fixtures.js";

const url = process.env.TEST_DATABASE_URL;
if (process.env.REQUIRE_TEST_DATABASE === "1" && !url)
  throw new Error("Set a local TEST_DATABASE_URL");

describe("inventory observation history", { skip: !url }, () => {
  const parsed = new URL(url!);
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
    parsed.pathname !== "/student_cupboard_test" ||
    parsed.search ||
    parsed.hash ||
    !["postgres:", "postgresql:"].includes(parsed.protocol)
  )
    throw new Error(
      "Tests require a local student_cupboard_test URL without query parameters or fragments",
    );

  const { db, pool } = createDatabase({
    connectionString: url,
    ssl: false,
    connectionTimeoutMillis: 2000,
  });
  const actorId = `observations-${randomUUID()}`;
  const staff = { id: actorId, token: randomUUID(), role: "staff" as const };
  const otherStaff = {
    id: `${actorId}-other`,
    token: randomUUID(),
    role: "staff" as const,
  };
  const path = "/api/inventory/observations";
  const simulatorPath = "/api/dev/inventory/observations";
  const options = {
    staff: [staff, otherStaff],
    vision: {
      analyze: async () =>
        assert.fail("Observation ingestion must not invoke vision"),
    },
  };
  const app = createApp(db, options);
  const observedAt = "2026-11-23T09:15:30.123-08:00";
  const evidence = {
    barcode: "00123",
    quantity: 4,
    unit: "cans",
    details: { warnings: ["partial view"] },
  };
  const payload = { observedAt, scannerResult: evidence };
  const areaIds: string[] = [];
  let categoryId: number;
  let productId: number;
  let legacyScanId: string;
  let areaId: string;
  let otherAreaId: string;

  async function submit(
    input: unknown,
    key: string = randomUUID(),
    token = staff.token,
    target = path,
    targetApp = app,
  ) {
    const response = await targetApp.request(target, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify(input),
    });
    return {
      status: response.status,
      location: response.headers.get("Location"),
      json: await response.json(),
    };
  }

  const startSession = async () =>
    (
      await createInventoryScanSession(db, {
        mode: "individual",
        areaId,
        actorId,
        idempotencyKey: randomUUID(),
      })
    ).session.id;

  const lookup = (location: string, token = staff.token) =>
    app.request(location, { headers: { Authorization: `Bearer ${token}` } });

  before(async () => {
    assert.equal(
      (await pool.query("select current_database() as name")).rows[0].name,
      "student_cupboard_test",
    );
    await migrate(db, { migrationsFolder: "./drizzle" });
    await db.transaction(async (tx) => {
      const [category] = await tx
        .insert(categories)
        .values({ name: actorId })
        .returning();
      const [product] = await tx
        .insert(products)
        .values({ name: "Black Beans", categoryId: category!.id })
        .returning();
      const areas = await tx
        .insert(inventoryAreas)
        .values([
          { name: `${actorId} shelf` },
          { name: `${actorId} other shelf` },
          { name: `${actorId} archived shelf`, archivedAt: new Date() },
        ])
        .returning();
      const [legacy] = await tx
        .insert(inventoryScans)
        .values({
          actorId,
          idempotencyKey: randomUUID(),
          fingerprint: randomUUID(),
          area: actorId,
          status: "approved",
        })
        .returning();
      await tx
        .insert(inventory)
        .values({ productId: product!.id, quantity: 11 });
      await tx.insert(inventoryAreaCounts).values({
        productId: product!.id,
        quantity: 4,
        area: actorId,
        scanId: legacy!.id,
      });
      await tx.insert(inventoryTransactions).values({
        productId: product!.id,
        transactionType: "addition",
        quantityChange: 11,
        reason: "initial fixture",
      });
      categoryId = category!.id;
      productId = product!.id;
      legacyScanId = legacy!.id;
      areaIds.push(...areas.map((area) => area.id));
      [areaId, otherAreaId] = areaIds as [string, string, string];
    });
  });

  after(async () => {
    try {
      if (!categoryId) return;
      await db.transaction(async (tx) => {
        await tx
          .delete(inventoryObservations)
          .where(
            inArray(inventoryObservations.actorId, [actorId, otherStaff.id]),
          );
        await tx
          .delete(inventorySessionAreas)
          .where(
            inArray(
              inventorySessionAreas.sessionId,
              tx
                .select({ id: inventoryScanSessions.id })
                .from(inventoryScanSessions)
                .where(eq(inventoryScanSessions.actorId, actorId)),
            ),
          );
        await tx
          .delete(inventoryScanSessions)
          .where(eq(inventoryScanSessions.actorId, actorId));
        await tx
          .delete(inventoryAreas)
          .where(inArray(inventoryAreas.id, areaIds));
        await tx
          .delete(inventoryAreaCounts)
          .where(eq(inventoryAreaCounts.productId, productId));
        await tx
          .delete(inventoryScans)
          .where(eq(inventoryScans.id, legacyScanId));
        await tx
          .delete(inventoryTransactions)
          .where(eq(inventoryTransactions.productId, productId));
        await tx.delete(inventory).where(eq(inventory.productId, productId));
        await tx.delete(products).where(eq(products.id, productId));
        await tx.delete(categories).where(eq(categories.id, categoryId));
      });
    } finally {
      await pool.end();
    }
  });

  test("preserves source evidence, timestamps, historical rows, and stock state", async () => {
    const sessionId = await startSession();
    const input = {
      ...payload,
      areaId,
      sessionId,
      candidateProductId: productId,
      identityConfidence: 0.9,
    };
    const result = await submit(input);
    assert.equal(result.status, 201);
    const original = result.json.data;
    assert.equal(result.location, `${path}/${original.id}`);
    assert.equal(original.observedAt, "2026-11-23T17:15:30.123Z");
    assert.ok(Number.isFinite(Date.parse(original.recordedAt)));
    assert.equal(original.actorId, actorId);
    assert.equal(original.source, "camera");
    assert.equal(original.areaId, areaId);
    assert.equal(original.sessionId, sessionId);
    assert.equal(original.productId, productId);
    assert.equal(original.matchStatus, "matched");
    assert.equal(original.identityConfidence, 0.9);
    assert.deepEqual(original.scannerResult, evidence);

    const later = await submit({
      ...input,
      observedAt: "2026-11-24T17:00:00Z",
      scannerResult: { ...evidence, quantity: 2 },
    });
    assert.equal(later.status, 201);
    assert.notEqual(later.json.data.id, original.id);
    assert.deepEqual(
      await (await lookup(result.location!, otherStaff.token)).json(),
      { data: original },
    );
    const filters = `areaId=${areaId}&sessionId=${sessionId}&productId=${productId}&limit=1`;
    const firstPage = await (await lookup(`${path}?${filters}`)).json();
    assert.deepEqual(firstPage, {
      data: [later.json.data],
      pagination: { page: 1, limit: 1, hasMore: true },
    });
    const nextPage = await (await lookup(`${path}?${filters}&page=2`)).json();
    assert.deepEqual(nextPage, {
      data: [original],
      pagination: { page: 2, limit: 1, hasMore: false },
    });
    assert.equal(
      (await lookup(`${path}?areaId=${areaId}&areaId=${otherAreaId}`)).status,
      400,
    );
    assert.equal((await lookup(`${path}/${randomUUID()}`)).status, 404);

    assert.equal(
      (
        await db
          .select()
          .from(inventory)
          .where(eq(inventory.productId, productId))
      )[0]?.quantity,
      11,
    );
    assert.equal(
      (
        await db
          .select()
          .from(inventoryAreaCounts)
          .where(eq(inventoryAreaCounts.productId, productId))
      )[0]?.quantity,
      4,
    );
    const transactions = await db
      .select()
      .from(inventoryTransactions)
      .where(eq(inventoryTransactions.productId, productId));
    assert.deepEqual(
      transactions.map((row) => row.reason),
      ["initial fixture"],
    );
    assert.deepEqual(
      await db
        .select({ id: inventoryScans.id })
        .from(inventoryScans)
        .where(eq(inventoryScans.actorId, actorId)),
      [{ id: legacyScanId }],
    );
  });

  test("records unidentified, low-confidence, missing-confidence, and unmatched results", async () => {
    const unknownProductId = (
      await db
        .select({ value: sql<number>`max(${products.id}) + 1` })
        .from(products)
    )[0]!.value;
    for (const [candidate, confidence, status] of [
      [undefined, undefined, "unidentified"],
      [undefined, 0.99, "unidentified"],
      [productId, 0.89, "uncertain"],
      [productId, undefined, "uncertain"],
      [unknownProductId, 0.99, "unmatched"],
    ] as const) {
      const result = await submit({
        ...payload,
        candidateProductId: candidate,
        identityConfidence: confidence,
      });
      assert.equal(result.status, 201);
      assert.equal(result.json.data.areaId, null);
      assert.equal(result.json.data.sessionId, null);
      assert.equal(result.json.data.productId, null);
      assert.equal(result.json.data.candidateProductId, candidate ?? null);
      assert.equal(result.json.data.identityConfidence, confidence ?? null);
      assert.equal(result.json.data.matchStatus, status);
      assert.deepEqual(result.json.data.scannerResult, evidence);
    }
  });

  test("validates representative scanner evidence and preserves repeat sightings across areas", async () => {
    const { session } = await createInventoryScanSession(db, {
      mode: "full",
      actorId,
      idempotencyKey: randomUUID(),
    });
    const { valid } = scannerContractFixtures(productId);
    const originalRows: { id: string; productId: number | null }[] = [];
    for (const fixture of valid) {
      const area = fixture.matchStatus === "uncertain" ? otherAreaId : areaId;
      const input = { ...fixture.input, areaId: area, sessionId: session.id };
      const key = randomUUID();
      const response = await submit(input, key);
      assert.equal(response.status, 201, fixture.name);
      const row = response.json.data;
      assert.equal(
        row.observedAt,
        new Date(input.observedAt).toISOString(),
        fixture.name,
      );
      assert.equal(row.source, "camera");
      assert.equal(row.areaId, area);
      assert.equal(row.sessionId, session.id);
      assert.equal(row.matchStatus, fixture.matchStatus);
      assert.equal(row.identityConfidence, input.identityConfidence ?? null);
      assert.equal(row.candidateProductId, input.candidateProductId ?? null);
      assert.equal(
        row.productId,
        fixture.matchStatus === "matched" ? productId : null,
      );
      assert.deepEqual(row.scannerResult, input.scannerResult);
      const replay = await submit(input, key);
      assert.equal(replay.status, 200);
      assert.deepEqual(replay.json, response.json);
      originalRows.push(row);
    }

    const firstInput = { ...valid[0]!.input, areaId, sessionId: session.id };
    const sameEvidenceWithNewKey = await submit(firstInput);
    assert.equal(sameEvidenceWithNewKey.status, 201);
    assert.notEqual(sameEvidenceWithNewKey.json.data.id, originalRows[0]!.id);

    const otherAreaMatch = await submit({
      ...firstInput,
      areaId: otherAreaId,
      observedAt: "2026-11-23T17:15:33Z",
    });
    assert.equal(otherAreaMatch.status, 201);
    assert.equal(otherAreaMatch.json.data.productId, productId);
    const sessionHistory = await (
      await lookup(`${path}?sessionId=${session.id}`)
    ).json();
    const expected = [
      ...originalRows,
      sameEvidenceWithNewKey.json.data,
      otherAreaMatch.json.data,
    ];
    assert.deepEqual(
      new Map(sessionHistory.data.map((row: { id: string }) => [row.id, row])),
      new Map(expected.map((row) => [row.id, row])),
    );
    const productHistory = await (
      await lookup(`${path}?sessionId=${session.id}&productId=${productId}`)
    ).json();
    assert.equal(productHistory.data[0].id, otherAreaMatch.json.data.id);
    assert.deepEqual(
      productHistory.data.map((row: { id: string }) => row.id).sort(),
      expected
        .filter((row) => row.productId === productId)
        .map((row) => row.id)
        .sort(),
    );
  });

  test("returns public validation errors for incomplete scanner fixtures and invalid transport", async () => {
    const { invalid } = scannerContractFixtures(productId);
    for (const { name, input } of invalid) {
      const response = await submit(input);
      assert.equal(response.status, 400, name);
      assert.equal(response.json.error.code, "VALIDATION_ERROR");
      assert.equal(typeof response.json.error.message, "string");
    }
    for (const [contentType, body, status, code] of [
      ["application/json", "{", 400, "VALIDATION_ERROR"],
      ["text/plain", "scan", 415, "UNSUPPORTED_MEDIA_TYPE"],
      [
        "application/json",
        JSON.stringify({ scannerResult: { text: "x".repeat(65536) } }),
        413,
        "BODY_TOO_LARGE",
      ],
    ] as const) {
      const response = await app.request(path, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${staff.token}`,
          "Content-Type": contentType,
          "Idempotency-Key": randomUUID(),
        },
        body,
      });
      assert.equal(response.status, status);
      assert.equal((await response.json()).error.code, code);
    }
  });

  test("rejects invalid payloads without creating observations", async () => {
    const history = () =>
      db.$count(
        inventoryObservations,
        eq(inventoryObservations.actorId, actorId),
      );
    const beforeCount = await history();
    for (const input of [
      null,
      { scannerResult: {} },
      { ...payload, observedAt: "2026-11-31T09:15:30Z" },
      { ...payload, observedAt: "2026-11-23T09:15:30" },
      { ...payload, observedAt: "2026-11-23T09:15:30.1234Z" },
      { ...payload, scannerResult: [] },
      { ...payload, scannerResult: { invalid: "\u0000" } },
      { ...payload, candidateProductId: 0 },
      { ...payload, identityConfidence: -0.1 },
      { ...payload, identityConfidence: 1.01 },
      { ...payload, areaId: "Shelf A" },
      { ...payload, source: "simulator" },
      { ...payload, quantityChange: 3 },
    ]) {
      const result = await submit(input);
      assert.equal(result.status, 400, JSON.stringify(input));
      assert.equal(result.json.error.code, "VALIDATION_ERROR");
    }
    assert.equal((await submit(payload, "not-a-uuid")).status, 400);
    assert.equal(await history(), beforeCount);
  });

  test("requires valid associations and enforces session ownership and closure", async () => {
    const sessionId = await startSession();
    for (const [association, status, code] of [
      [{ sessionId }, 400, "VALIDATION_ERROR"],
      [{ areaId: randomUUID() }, 404, "AREA_NOT_FOUND"],
      [{ areaId, sessionId: randomUUID() }, 404, "SESSION_NOT_FOUND"],
      [{ areaId: otherAreaId, sessionId }, 409, "AREA_NOT_IN_SESSION"],
      [{ areaId: areaIds[2] }, 409, "AREA_ARCHIVED"],
    ] as const) {
      const result = await submit({ ...payload, ...association });
      assert.equal(result.status, status);
      assert.equal(result.json.error.code, code);
    }
    const input = { ...payload, areaId, sessionId };
    assert.equal(
      (await submit(input, randomUUID(), otherStaff.token)).status,
      403,
    );
    assert.equal((await submit({ ...payload, areaId })).status, 201);
    // An already-open manifest keeps its area when the registry archives it.
    await db
      .update(inventoryAreas)
      .set({ archivedAt: new Date() })
      .where(eq(inventoryAreas.id, areaId));
    assert.equal((await submit({ ...payload, areaId })).status, 409);
    const key = randomUUID();
    const accepted = await submit(input, key);
    assert.equal(accepted.status, 201);
    await db
      .update(inventoryAreas)
      .set({ archivedAt: null })
      .where(eq(inventoryAreas.id, areaId));
    await db
      .update(inventoryScanSessions)
      .set({ closedAt: sql`now()` })
      .where(eq(inventoryScanSessions.id, sessionId));
    const closed = await submit(input);
    assert.equal(closed.status, 409);
    assert.equal(closed.json.error.code, "SESSION_CLOSED");
    const replay = await submit(input, key);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.json, accepted.json);
  });

  test("coalesces concurrent retries and rejects reuse of a key with changed content", async () => {
    const key = randomUUID();
    const responses = await Promise.all([
      submit(payload, key),
      submit(payload, key),
    ]);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 201]);
    assert.deepEqual(responses[0]!.json, responses[1]!.json);
    const equivalent = await submit(
      {
        ...payload,
        observedAt: "2026-11-23T17:15:30.123Z",
        areaId: null,
        scannerResult: {
          quantity: 4,
          details: evidence.details,
          unit: "cans",
          barcode: "00123",
        },
      },
      key.toUpperCase(),
    );
    assert.equal(equivalent.status, 200);
    assert.deepEqual(equivalent.json, responses[0]!.json);
    const changed = await submit(
      { ...payload, scannerResult: { ...evidence, quantity: 99 } },
      key,
    );
    assert.equal(changed.status, 409);
    assert.equal(changed.json.error.code, "IDEMPOTENCY_CONFLICT");
    assert.equal(
      await db.$count(
        inventoryObservations,
        eq(inventoryObservations.idempotencyKey, key),
      ),
      1,
    );
    assert.equal((await submit(payload, key, otherStaff.token)).status, 201);
  });

  test("persists simulator submissions through the same validation, history, and replay contract", async (t) => {
    const previousMode = process.env.NODE_ENV;
    const previousFlag = process.env.ENABLE_SCAN_SIMULATOR;
    t.after(() => {
      if (previousMode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousMode;
      if (previousFlag === undefined) delete process.env.ENABLE_SCAN_SIMULATOR;
      else process.env.ENABLE_SCAN_SIMULATOR = previousFlag;
    });
    process.env.NODE_ENV = "development";
    process.env.ENABLE_SCAN_SIMULATOR = "true";
    const devApp = createApp(db, options);
    const key = randomUUID();
    const result = await submit(
      payload,
      key,
      staff.token,
      simulatorPath,
      devApp,
    );
    assert.equal(result.status, 201);
    assert.equal(result.json.data.source, "simulator");
    assert.deepEqual(
      await (await lookup(result.location!)).json(),
      result.json,
    );
    const retry = await submit(
      payload,
      key,
      staff.token,
      simulatorPath,
      devApp,
    );
    assert.equal(retry.status, 200);
    assert.deepEqual(retry.json, result.json);
    const invalid = await submit(
      { ...payload, identityConfidence: 2 },
      randomUUID(),
      staff.token,
      simulatorPath,
      devApp,
    );
    assert.equal(invalid.status, 400);
    assert.equal(invalid.json.error.code, "VALIDATION_ERROR");
    const crossSource = await submit(payload, key);
    assert.equal(crossSource.status, 409);
    assert.equal(crossSource.json.error.code, "IDEMPOTENCY_CONFLICT");
  });
});

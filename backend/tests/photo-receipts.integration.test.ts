import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import sharp from "sharp";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import {
  categories,
  products,
  inventory,
  inventoryAreas,
  inventoryObservations,
  inventoryPhotoReceipts,
  inventoryReceiptPhotos,
  inventoryScans,
  inventoryScanSessions,
  inventorySessionAreas,
  inventoryTransactions,
} from "../src/db/schema.js";

const url = process.env.TEST_DATABASE_URL;
if (process.env.REQUIRE_TEST_DATABASE === "1" && !url)
  throw new Error("Set a local TEST_DATABASE_URL");

describe("durable photo receipts", { skip: !url }, () => {
  const parsed = new URL(url!);
  if (
    !["postgres:", "postgresql:"].includes(parsed.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
    parsed.pathname !== "/student_cupboard_test" ||
    parsed.search ||
    parsed.hash
  )
    throw new Error("Use a local student_cupboard_test database");
  const dbConfig = {
    connectionString: url,
    ssl: false,
    connectionTimeoutMillis: 2000,
  };
  let { db, pool } = createDatabase(dbConfig);
  const staff = {
    id: randomUUID(),
    token: randomUUID(),
    role: "staff" as const,
  };
  const reviewer = {
    id: randomUUID(),
    token: randomUUID(),
    role: "staff" as const,
  };
  const viewer = {
    id: randomUUID(),
    token: randomUUID(),
    role: "viewer" as const,
  };
  const path = "/api/inventory/photo-receipts";
  const makeApp = () =>
    createApp(db, {
      staff: [staff, reviewer, viewer],
      vision: {
        analyze: async () => assert.fail("Photo receipt must never call AI"),
      },
    });
  let app = makeApp();
  let areaId: string,
    sessionId: string,
    otherAreaId: string,
    categoryId: number,
    productId: number;
  let png: Buffer, jpeg: Buffer;
  let originalKey: string, originalReceiptId: string;
  let oldOpenAIKey: string | undefined;

  function upload({
    key = randomUUID(),
    token = staff.token,
    area = areaId,
    session = sessionId,
    files = [
      new File([new Uint8Array(png)], "phone.png", { type: "image/png" }),
    ],
  }: {
    key?: string;
    token?: string | null;
    area?: string;
    session?: string;
    files?: File[];
  } = {}) {
    const body = new FormData();
    body.append("areaId", area);
    body.append("sessionId", session);
    for (const file of files) body.append("images", file);
    return app.request(path, {
      method: "POST",
      headers: {
        "Idempotency-Key": key,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body,
    });
  }

  before(async () => {
    oldOpenAIKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    assert.equal(
      (await pool.query("select current_database() as name")).rows[0].name,
      "student_cupboard_test",
    );
    await migrate(db, { migrationsFolder: "./drizzle" });
    const areas = await db
      .insert(inventoryAreas)
      .values([
        { name: `${staff.id} shelf` },
        { name: `${staff.id} other shelf` },
      ])
      .returning();
    areaId = areas[0]!.id;
    otherAreaId = areas[1]!.id;
    const [session] = await db
      .insert(inventoryScanSessions)
      .values({
        actorId: staff.id,
        mode: "individual",
        idempotencyKey: randomUUID(),
      })
      .returning();
    sessionId = session!.id;
    await db.insert(inventorySessionAreas).values({ areaId, sessionId });
    const [category] = await db
      .insert(categories)
      .values({ name: staff.id })
      .returning();
    categoryId = category!.id;
    const [product] = await db
      .insert(products)
      .values({ name: "Photo test oats", categoryId })
      .returning();
    productId = product!.id;
    await db.insert(inventory).values({ productId, quantity: 4 });
    await db.insert(inventoryTransactions).values({
      productId,
      transactionType: "addition",
      quantityChange: 4,
      reason: "Photo test fixture",
      previousQuantity: 0,
      newQuantity: 4,
    });
    const sample = sharp({
      create: { width: 24, height: 24, channels: 3, background: "#5a7f20" },
    });
    png = await sample.clone().png().toBuffer();
    jpeg = await sample.jpeg().toBuffer();
  });

  after(async () => {
    try {
      if (sessionId) {
        await db
          .delete(inventoryPhotoReceipts)
          .where(eq(inventoryPhotoReceipts.sessionId, sessionId));
        await db
          .delete(inventorySessionAreas)
          .where(eq(inventorySessionAreas.sessionId, sessionId));
        await db
          .delete(inventoryScanSessions)
          .where(eq(inventoryScanSessions.id, sessionId));
      }
      if (areaId)
        await db.delete(inventoryAreas).where(eq(inventoryAreas.id, areaId));
      if (otherAreaId)
        await db
          .delete(inventoryAreas)
          .where(eq(inventoryAreas.id, otherAreaId));
      if (productId) {
        await db
          .delete(inventoryTransactions)
          .where(eq(inventoryTransactions.productId, productId));
        await db.delete(inventory).where(eq(inventory.productId, productId));
        await db.delete(products).where(eq(products.id, productId));
      }
      if (categoryId)
        await db.delete(categories).where(eq(categories.id, categoryId));
    } finally {
      if (oldOpenAIKey !== undefined) process.env.OPENAI_API_KEY = oldOpenAIKey;
      await pool.end();
    }
  });

  test("persists the original file and metadata without AI, stock, ledger, or observation writes", async () => {
    assert.equal(process.env.OPENAI_API_KEY, undefined);
    const stockBefore = await db
      .select()
      .from(inventory)
      .where(eq(inventory.productId, productId));
    const ledgerBefore = await db
      .select()
      .from(inventoryTransactions)
      .where(eq(inventoryTransactions.productId, productId));
    originalKey = randomUUID();
    const first = await upload({ key: originalKey });
    assert.equal(first.status, 201, await first.clone().text());
    const { data } = await first.json();
    originalReceiptId = data.id;
    assert.equal(first.headers.get("Location"), `${path}/${data.id}`);
    assert.equal(data.areaId, areaId);
    assert.equal(data.sessionId, sessionId);
    assert.deepEqual(data.photos, [
      {
        position: 1,
        size: png.length,
        contentType: "image/png",
        sha256: createHash("sha256").update(png).digest("hex"),
      },
    ]);
    const [receipt] = await db
      .select()
      .from(inventoryPhotoReceipts)
      .where(eq(inventoryPhotoReceipts.id, data.id));
    assert.equal(receipt!.actorId, staff.id);
    assert.equal(receipt!.idempotencyKey, originalKey);
    const [photo] = await db
      .select()
      .from(inventoryReceiptPhotos)
      .where(eq(inventoryReceiptPhotos.receiptId, data.id));
    assert.deepEqual(photo!.bytes, png);
    assert.deepEqual(
      await db
        .select()
        .from(inventory)
        .where(eq(inventory.productId, productId)),
      stockBefore,
    );
    assert.deepEqual(
      await db
        .select()
        .from(inventoryTransactions)
        .where(eq(inventoryTransactions.productId, productId)),
      ledgerBefore,
    );
    assert.deepEqual(
      await db
        .select()
        .from(inventoryObservations)
        .where(eq(inventoryObservations.sessionId, sessionId)),
      [],
    );
    assert.deepEqual(
      await db
        .select()
        .from(inventoryScans)
        .where(eq(inventoryScans.actorId, staff.id)),
      [],
    );
  });

  test("retrieves identical bytes and metadata after rebuilding the backend and connection pool", async () => {
    assert.ok(originalReceiptId);
    await pool.end();
    ({ db, pool } = createDatabase(dbConfig));
    app = makeApp();
    const headers = { Authorization: `Bearer ${reviewer.token}` };
    const metadata = await app.request(`${path}/${originalReceiptId}`, {
      headers,
    });
    assert.equal(metadata.status, 200);
    assert.equal((await metadata.json()).data.id, originalReceiptId);
    const media = await app.request(`${path}/${originalReceiptId}/photos/1`, {
      headers,
    });
    assert.equal(media.status, 200);
    assert.equal(media.headers.get("Cache-Control"), "no-store");
    assert.equal(media.headers.get("Content-Type"), "image/png");
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), png);
  });

  test("rejects unauthenticated and viewer access and enforces session owner and area membership", async () => {
    assert.equal((await upload({ token: null })).status, 401);
    assert.equal((await upload({ token: viewer.token })).status, 403);
    assert.equal((await upload({ token: reviewer.token })).status, 403);
    assert.equal(
      (await app.request(`${path}/${originalReceiptId}`)).status,
      401,
    );
    assert.equal(
      (await app.request(`${path}/${originalReceiptId}/photos/1`)).status,
      401,
    );
    const outside = await upload({ area: otherAreaId });
    assert.equal(outside.status, 409);
    assert.equal((await outside.json()).error.code, "AREA_NOT_IN_SESSION");
  });

  test("rejects unsupported, corrupt, mislabeled, and oversized uploads", async () => {
    const badFiles = [
      {
        file: new File(["image"], "test.gif", { type: "image/gif" }),
        status: 415,
      },
      {
        file: new File(["broken"], "test.png", { type: "image/png" }),
        status: 400,
      },
      {
        file: new File([new Uint8Array(png)], "test.jpg", {
          type: "image/jpeg",
        }),
        status: 400,
      },
      {
        file: new File([new Uint8Array(8 * 1024 * 1024 + 1)], "large.png", {
          type: "image/png",
        }),
        status: 413,
      },
    ];
    for (const { file, status } of badFiles) {
      const response = await upload({ files: [file] });
      assert.equal(response.status, status);
    }
    const overflow = await upload({
      files: Array.from(
        { length: 4 },
        () =>
          new File([new Uint8Array(7 * 1024 * 1024)], "too-large.png", {
            type: "image/png",
          }),
      ),
    });
    assert.equal(overflow.status, 413);
    assert.equal((await overflow.json()).error.code, "BODY_TOO_LARGE");
  });

  test("concurrent retries return one original receipt and reject changes to the submission", async () => {
    const key = randomUUID();
    const responses = await Promise.all([upload({ key }), upload({ key })]);
    assert.deepEqual(
      responses.map((response) => response.status).sort(),
      [200, 201],
    );
    const [a, b] = await Promise.all(
      responses.map((response) => response.json()),
    );
    assert.deepEqual(a, b);
    const changed = await upload({
      key,
      files: [
        new File([new Uint8Array(jpeg)], "next.jpg", { type: "image/jpeg" }),
      ],
    });
    assert.equal(changed.status, 409);
    assert.equal((await changed.json()).error.code, "IDEMPOTENCY_CONFLICT");
  });

  test("failure during the second photo write rolls back bytes and metadata and permits retry", async () => {
    const key = randomUUID();
    const files = [
      new File([new Uint8Array(png)], "first.png", { type: "image/png" }),
      new File([new Uint8Array(jpeg)], "second.jpg", { type: "image/jpeg" }),
    ];
    const beforeRows = await db.select().from(inventoryReceiptPhotos);
    await pool.query(`
      CREATE FUNCTION test_reject_second_receipt_photo() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'injected photo persistence failure' USING ERRCODE = '23514';
      END;
      $$;
      CREATE TRIGGER test_reject_second_receipt_photo
      BEFORE INSERT ON inventory_receipt_photos FOR EACH ROW
      WHEN (NEW.position = 2) EXECUTE FUNCTION test_reject_second_receipt_photo();
    `);
    try {
      const failed = await upload({ key, files });
      assert.ok(failed.status >= 400, await failed.clone().text());
      assert.equal((await failed.json()).data, undefined);
      assert.equal(failed.headers.get("Location"), null);
      assert.deepEqual(
        await db
          .select()
          .from(inventoryPhotoReceipts)
          .where(
            and(
              eq(inventoryPhotoReceipts.actorId, staff.id),
              eq(inventoryPhotoReceipts.idempotencyKey, key),
            ),
          ),
        [],
      );
      assert.deepEqual(
        await db.select().from(inventoryReceiptPhotos),
        beforeRows,
      );
    } finally {
      await pool.query(`
        DROP TRIGGER test_reject_second_receipt_photo ON inventory_receipt_photos;
        DROP FUNCTION test_reject_second_receipt_photo();
      `);
    }
    const retry = await upload({ key, files });
    assert.equal(retry.status, 201, await retry.clone().text());
    assert.equal((await retry.json()).data.photos.length, 2);
  });

  test("a committed receipt can be retried after session closure, but new uploads cannot", async () => {
    assert.ok(originalKey && originalReceiptId);
    const close = await app.request(
      `/api/inventory/scan-sessions/${sessionId}/close`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${staff.token}` },
      },
    );
    assert.equal(close.status, 200);
    const replay = await upload({ key: originalKey });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).data.id, originalReceiptId);
    const newUpload = await upload();
    assert.equal(newUpload.status, 409);
    assert.equal((await newUpload.json()).error.code, "SESSION_CLOSED");
  });
});

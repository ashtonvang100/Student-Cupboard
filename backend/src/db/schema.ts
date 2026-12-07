import type { Analysis, ScanItem } from "../validators/scans.js";
import type { ScannerResult } from "../validators/observations.js";
import { sql } from "drizzle-orm";
import {
  pgTable,
  integer,
  text,
  varchar,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  check,
  uuid,
  boolean,
  primaryKey,
  date,
  foreignKey,
  doublePrecision,
  customType,
} from "drizzle-orm/pg-core";

export type Nutrition = {
  servingSize?: string;
  calories?: number;
  totalFatGrams?: number;
  sodiumMilligrams?: number;
  totalCarbohydrateGrams?: number;
  proteinGrams?: number;
};

const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const categories = pgTable(
  "categories",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("categories_name_unique").on(sql`lower(${t.name})`),
    check("categories_name_nonempty", sql`length(trim(${t.name})) > 0`),
  ],
);

export const products = pgTable(
  "products",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    name: varchar("name", { length: 200 }).notNull(),
    brand: varchar("brand", { length: 200 }),
    packageSize: varchar("package_size", { length: 100 }),
    variation: varchar("variation", { length: 200 }),
    barcode: varchar("barcode", { length: 100 }).unique(),
    description: text("description"),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    nutrition: jsonb("nutrition").$type<Nutrition>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("products_category_id_idx").on(t.categoryId),
    check("products_name_nonempty", sql`length(trim(${t.name})) > 0`),
    check(
      "products_barcode_nonempty",
      sql`${t.barcode} IS NULL OR length(trim(${t.barcode})) > 0`,
    ),
  ],
);

export const inventory = pgTable(
  "inventory",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    productId: integer("product_id")
      .notNull()
      .unique()
      .references(() => products.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull().default(0),
    unit: varchar("unit", { length: 50 }).notNull().default("each"),
    lowStockThreshold: integer("low_stock_threshold").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("inventory_quantity_nonnegative", sql`${t.quantity} >= 0`),
    check("inventory_threshold_nonnegative", sql`${t.lowStockThreshold} >= 0`),
    check("inventory_unit_nonempty", sql`length(trim(${t.unit})) > 0`),
  ],
);

export const inventoryTransactions = pgTable(
  "inventory_transactions",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    transactionType: varchar("transaction_type", { length: 20 })
      .$type<"addition" | "removal" | "adjustment">()
      .notNull(),
    quantityChange: integer("quantity_change").notNull(),
    reason: text("reason").notNull(),
    scanId: uuid("scan_id").references(() => inventoryScans.id),
    actorId: varchar("actor_id", { length: 200 }),
    previousQuantity: integer("previous_quantity"),
    newQuantity: integer("new_quantity"),
    createdAt: createdAt(),
  },
  (t) => [
    index("inventory_transactions_product_id_id_idx").on(t.productId, t.id),
    check(
      "inventory_transactions_type_and_sign",
      sql`(${t.transactionType} = 'addition' AND ${t.quantityChange} > 0) OR (${t.transactionType} = 'removal' AND ${t.quantityChange} < 0) OR (${t.transactionType} = 'adjustment' AND ${t.quantityChange} <> 0)`,
    ),
    check(
      "inventory_transactions_reason_nonempty",
      sql`length(trim(${t.reason})) > 0`,
    ),
  ],
);

// Images are intentionally not persisted; hashes support duplicate-upload protection.
export const inventoryScans = pgTable(
  "inventory_scans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: varchar("actor_id", { length: 200 }).notNull(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    fingerprint: varchar("fingerprint", { length: 64 }).notNull().unique(),
    area: varchar("area", { length: 120 }).notNull(),
    status: varchar("status", { length: 30 })
      .$type<
        "processing" | "pending_review" | "approved" | "rejected" | "failed"
      >()
      .notNull(),
    analysis: jsonb("analysis").$type<Analysis>(),
    items: jsonb("items").$type<ScanItem[]>().notNull().default([]),
    errorCode: varchar("error_code", { length: 100 }),
    reviewedBy: varchar("reviewed_by", { length: 200 }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("scan_actor_key_unique").on(t.actorId, t.idempotencyKey),
    index("scans_created_idx").on(t.createdAt),
  ],
);

export const productNutrition = pgTable("product_nutrition", {
  productId: integer("product_id")
    .primaryKey()
    .references(() => products.id),
  data: jsonb("data").$type<NonNullable<ScanItem["nutrition"]>>().notNull(),
  verified: boolean("verified").notNull().default(false),
  scanId: uuid("scan_id")
    .notNull()
    .references(() => inventoryScans.id),
  updatedAt: updatedAt(),
});

// One baseline per product/area. Rescans apply only the difference from this baseline.
export const inventoryAreaCounts = pgTable(
  "inventory_area_counts",
  {
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    area: varchar("area", { length: 120 }).notNull(),
    expirationDate: date("expiration_date"),
    quantity: integer("quantity").notNull(),
    scanId: uuid("scan_id")
      .notNull()
      .references(() => inventoryScans.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.area] }),
    check("area_quantity_nonnegative", sql`${t.quantity} >= 0`),
  ],
);

export const inventoryAreas = pgTable(
  "inventory_areas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 120 }).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("inventory_areas_name_unique").on(sql`lower(btrim(${t.name}))`),
    check(
      "inventory_areas_name_valid",
      sql`${t.name} = btrim(${t.name}) AND length(${t.name}) > 0 AND ${t.name} !~ '[[:cntrl:]]'`,
    ),
  ],
);

export const inventoryScanSessions = pgTable(
  "inventory_scan_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mode: varchar("mode", { length: 16 })
      .$type<"full" | "individual">()
      .notNull(),
    actorId: varchar("actor_id", { length: 200 }).notNull(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    createdAt: createdAt(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("inventory_scan_sessions_actor_key_unique").on(
      t.actorId,
      t.idempotencyKey,
    ),
    check(
      "inventory_scan_sessions_mode_valid",
      sql`${t.mode} IN ('full', 'individual')`,
    ),
    check(
      "inventory_scan_sessions_closed_at_valid",
      sql`${t.closedAt} IS NULL OR ${t.closedAt} >= ${t.createdAt}`,
    ),
  ],
);

export const inventorySessionAreas = pgTable(
  "inventory_session_areas",
  {
    sessionId: uuid("session_id").notNull(),
    areaId: uuid("area_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.areaId] }),
    foreignKey({
      name: "inventory_session_areas_session_fk",
      columns: [t.sessionId],
      foreignColumns: [inventoryScanSessions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_session_areas_area_fk",
      columns: [t.areaId],
      foreignColumns: [inventoryAreas.id],
    }).onDelete("restrict"),
    index("inventory_session_areas_area_session_idx").on(t.areaId, t.sessionId),
  ],
);

export const inventoryPhotoReceipts = pgTable(
  "inventory_photo_receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: varchar("actor_id", { length: 200 }).notNull(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    sessionId: uuid("session_id").notNull(),
    areaId: uuid("area_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("inventory_photo_receipts_actor_key_unique").on(
      t.actorId,
      t.idempotencyKey,
    ),
    foreignKey({
      name: "inventory_photo_receipts_session_area_fk",
      columns: [t.sessionId, t.areaId],
      foreignColumns: [
        inventorySessionAreas.sessionId,
        inventorySessionAreas.areaId,
      ],
    }).onDelete("restrict"),
    index("inventory_photo_receipts_session_area_idx").on(
      t.sessionId,
      t.areaId,
    ),
  ],
);

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export const inventoryReceiptPhotos = pgTable(
  "inventory_receipt_photos",
  {
    receiptId: uuid("receipt_id")
      .notNull()
      .references(() => inventoryPhotoReceipts.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    contentType: varchar("content_type", { length: 16 }).notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    bytes: bytea("bytes").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.receiptId, t.position] }),
    check(
      "inventory_receipt_photos_position_valid",
      sql`${t.position} BETWEEN 1 AND 5`,
    ),
    check(
      "inventory_receipt_photos_media_valid",
      sql`${t.contentType} IN ('image/jpeg', 'image/png', 'image/webp')`,
    ),
    check(
      "inventory_receipt_photos_size_valid",
      sql`octet_length(${t.bytes}) BETWEEN 1 AND 8388608`,
    ),
  ],
);

export const inventoryObservations = pgTable(
  "inventory_observations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: varchar("actor_id", { length: 200 }).notNull(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    source: varchar("source", { length: 10 })
      .$type<"camera" | "simulator">()
      .notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    areaId: uuid("area_id").references(() => inventoryAreas.id, {
      onDelete: "restrict",
    }),
    sessionId: uuid("session_id"),
    candidateProductId: integer("candidate_product_id"),
    productId: integer("product_id").references(() => products.id, {
      onDelete: "restrict",
    }),
    matchStatus: varchar("match_status", { length: 16 })
      .$type<"matched" | "uncertain" | "unidentified" | "unmatched">()
      .notNull(),
    identityConfidence: doublePrecision("identity_confidence"),
    scannerResult: jsonb("scanner_result").$type<ScannerResult>().notNull(),
  },
  (t) => [
    uniqueIndex("inventory_observations_actor_key_unique").on(
      t.actorId,
      t.idempotencyKey,
    ),
    foreignKey({
      name: "inventory_observations_session_area_fk",
      columns: [t.sessionId, t.areaId],
      foreignColumns: [
        inventorySessionAreas.sessionId,
        inventorySessionAreas.areaId,
      ],
    }).onDelete("restrict"),
    check(
      "inventory_observations_source_valid",
      sql`${t.source} IN ('camera', 'simulator')`,
    ),
    check(
      "inventory_observations_session_requires_area",
      sql`${t.sessionId} IS NULL OR ${t.areaId} IS NOT NULL`,
    ),
    check(
      "inventory_observations_candidate_valid",
      sql`${t.candidateProductId} > 0`,
    ),
    check(
      "inventory_observations_confidence_valid",
      sql`${t.identityConfidence} BETWEEN 0 AND 1`,
    ),
    check(
      "inventory_observations_match_valid",
      sql`(${t.matchStatus} = 'matched' AND ${t.productId} IS NOT NULL
           AND ${t.candidateProductId} IS NOT NULL AND ${t.productId} = ${t.candidateProductId})
          OR (${t.matchStatus} = 'unidentified' AND ${t.productId} IS NULL AND ${t.candidateProductId} IS NULL)
          OR (${t.matchStatus} IN ('uncertain', 'unmatched') AND ${t.productId} IS NULL AND ${t.candidateProductId} IS NOT NULL)`,
    ),
    check(
      "inventory_observations_result_object",
      sql`jsonb_typeof(${t.scannerResult}) = 'object'`,
    ),
    index("inventory_observations_time_idx").on(t.observedAt, t.id),
    index("inventory_observations_area_time_idx").on(
      t.areaId,
      t.observedAt,
      t.id,
    ),
    index("inventory_observations_session_time_idx").on(
      t.sessionId,
      t.observedAt,
      t.id,
    ),
    index("inventory_observations_product_time_idx").on(
      t.productId,
      t.observedAt,
      t.id,
    ),
  ],
);

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/index.js";
import {
  inventory,
  inventoryTransactions,
  inventoryAreaCounts,
  products,
} from "../db/schema.js";
import { ApiError } from "../middleware/error-handler.js";
import { MAX_INTEGER, type Pagination } from "../validators/common.js";
import type {
  InventoryPatch,
  LocationMove,
  TransactionInput,
} from "../validators/inventory.js";

function validQuantity(quantity: number) {
  if (quantity < 0)
    throw new ApiError(
      409,
      "INSUFFICIENT_STOCK",
      "The change would make inventory negative",
    );
  if (quantity > MAX_INTEGER)
    throw new ApiError(
      409,
      "QUANTITY_LIMIT",
      "The change exceeds the maximum stock quantity",
    );
}

type InventoryDatabase = Database | Parameters<Parameters<Database['transaction']>[0]>[0];

// Serialize changes to shelf baselines with scan approvals.
export const lockStockLocations = sql`select pg_advisory_xact_lock(8241)`;

export class InventoryService {
  constructor(private db: InventoryDatabase) {}
  list(p: Pagination) {
    return this.db
      .select()
      .from(inventory)
      .where(inArray(inventory.productId, this.db.select({ id: products.id })
        .from(products).where(isNull(products.archivedAt))))
      .orderBy(inventory.id)
      .limit(p.limit + 1)
      .offset(p.offset);
  }
  async locations(p: Pagination) {
    const page = this.db.select({
      id: inventory.id,
      name: products.name,
      quantity: inventory.quantity,
      unit: inventory.unit,
      productId: inventory.productId,
    }).from(inventory)
      .innerJoin(products, eq(products.id, inventory.productId))
      .where(isNull(products.archivedAt))
      .orderBy(inventory.id)
      .limit(p.limit + 1)
      .offset(p.offset)
      .as("stock_page");

    const rows = await this.db.select({
      id: page.id,
      name: page.name,
      total: page.quantity,
      unit: page.unit,
      area: inventoryAreaCounts.area,
      quantity: inventoryAreaCounts.quantity,
    }).from(page)
      .leftJoin(inventoryAreaCounts, eq(inventoryAreaCounts.productId, page.productId))
      .orderBy(page.id, inventoryAreaCounts.area);

    const stocks = new Map<number, Omit<(typeof rows)[number], "area" | "quantity"> & {
      areas: { area: string; quantity: number }[];
    }>();
    for (const { area, quantity, ...row } of rows) {
      const stock = stocks.get(row.id) ?? { ...row, areas: [] };
      if (area !== null && quantity !== null) stock.areas.push({ area, quantity });
      stocks.set(stock.id, stock);
    }
    return [...stocks.values()];
  }

  async editLocation(from: string, to: string | null) {
    return this.db.transaction(async (tx) => {
      await tx.execute(lockStockLocations);
      const source = eq(inventoryAreaCounts.area, from);
      const rows = await tx.select({ productId: inventoryAreaCounts.productId })
        .from(inventoryAreaCounts).where(source);
      if (rows.length === 0)
        throw new ApiError(404, "NOT_FOUND", "Location not found");

      const affectedStock = inArray(inventory.productId, rows.map(row => row.productId));
      await tx.select({ id: inventory.id }).from(inventory)
        .where(affectedStock).orderBy(inventory.id).for("update");

      if (to === null) {
        await tx.delete(inventoryAreaCounts).where(source);
      } else {
        const [existing] = await tx.select({ area: inventoryAreaCounts.area })
          .from(inventoryAreaCounts).where(eq(inventoryAreaCounts.area, to)).limit(1);
        if (existing) throw new ApiError(409, "CONFLICT", "A location with that name already exists");
        await tx.update(inventoryAreaCounts).set({ area: to }).where(source);
      }
      await tx.update(inventory).set({ updatedAt: new Date() }).where(affectedStock);
      return { from, to };
    });
  }

  async moveLocation(id: number, { from, to, quantity }: LocationMove) {
    return this.db.transaction(async (tx) => {
      await tx.execute(lockStockLocations);
      // Scan approval, stock edits and archiving lock the same inventory row.
      const [stock] = await tx.select().from(inventory).where(eq(inventory.id, id)).for("update");
      if (!stock) throw new ApiError(404, "NOT_FOUND", "Inventory record not found");
      const [active] = await tx.select({ id: products.id }).from(products)
        .where(and(eq(products.id, stock.productId), isNull(products.archivedAt)));
      if (!active) throw new ApiError(404, "NOT_FOUND", "Product not found");

      const productAreas = eq(inventoryAreaCounts.productId, stock.productId);
      const areas = await tx.select().from(inventoryAreaCounts).where(productAreas);
      const unassigned = stock.quantity - areas.reduce((total, area) => total + area.quantity, 0);
      if (unassigned < 0)
        throw new ApiError(409, "LOCATION_COUNTS_MISMATCH",
          "Location counts exceed the inventory total. Reconcile the stock count before moving it.");

      const source = areas.find(area => area.area === from);
      const available = from === null ? unassigned : source?.quantity ?? 0;
      if (available !== quantity)
        throw new ApiError(409, "STOCK_CHANGED", "Stock changed at this location. Refresh the list and try again.");

      const destination = areas.find(area => area.area === to);
      const expirationDate = source?.expirationDate ?? null;
      if (destination && destination.quantity > 0 && destination.expirationDate !== expirationDate)
        throw new ApiError(409, "LOCATION_EXPIRATION_CONFLICT",
          "The destination has stock with different expiration information. Choose another location.");

      // Keep a zero baseline at the source so a later scan can count from zero.
      if (source)
        await tx.update(inventoryAreaCounts).set({ quantity: 0, expirationDate: null })
          .where(and(productAreas, eq(inventoryAreaCounts.area, source.area)));

      const updatedAt = new Date();
      const destinationValues = {
        quantity: quantity + (destination?.quantity ?? 0),
        expirationDate,
        scanId: source?.scanId ?? destination?.scanId ?? null,
        updatedAt,
      };
      await tx.insert(inventoryAreaCounts)
        .values({ productId: stock.productId, area: to, ...destinationValues })
        .onConflictDoUpdate({
          target: [inventoryAreaCounts.productId, inventoryAreaCounts.area],
          set: destinationValues,
        });
      // Invalidate pending scans of the old layout while keeping the total unchanged.
      await tx.update(inventory).set({ updatedAt }).where(eq(inventory.id, id));
      return { from, to, quantity };
    });
  }

  async get(id: number) {
    const [row] = await this.db
      .select()
      .from(inventory)
      .where(eq(inventory.id, id));
    if (!row)
      throw new ApiError(404, "NOT_FOUND", "Inventory record not found");
    const areas = await this.db
      .select()
      .from(inventoryAreaCounts)
      .where(eq(inventoryAreaCounts.productId, row.productId));
    return { ...row, areas };
  }
  async update(id: number, input: InventoryPatch, actorId?: string, expected?: { quantity: number; unit?: string }) {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(inventory)
        .where(eq(inventory.id, id))
        .for("update");
      if (!current)
        throw new ApiError(404, "NOT_FOUND", "Inventory record not found");
      const [activeProduct] = await tx.select({ id: products.id }).from(products)
        .where(and(eq(products.id, current.productId), isNull(products.archivedAt)));
      if (!activeProduct) throw new ApiError(404, "NOT_FOUND", "Product not found");

      if (expected && (current.quantity !== expected.quantity ||
        (expected.unit !== undefined && current.unit !== expected.unit)))
        throw new ApiError(409, "STOCK_CHANGED", "Stock changed while you were editing. Reopen the product to check its current quantity and unit.");
      const { reason, ...changes } = input;
      if (
        changes.unit !== undefined &&
        changes.unit !== current.unit &&
        current.quantity !== 0 &&
        expected?.unit === undefined
      ) {
        throw new ApiError(
          409,
          "UNIT_IN_USE",
          "Unit can only change when current stock is zero",
        );
      }
      const delta =
        input.quantity === undefined ? 0 : input.quantity - current.quantity;
      if (input.quantity !== undefined) validQuantity(input.quantity);
      const [row] = await tx
        .update(inventory)
        .set(changes)
        .where(eq(inventory.id, id))
        .returning();
      if (delta !== 0)
        await tx
          .insert(inventoryTransactions)
          .values({
            productId: current.productId,
            transactionType: "adjustment",
            quantityChange: delta,
            reason: reason!,
            actorId,
            previousQuantity: current.quantity,
            newQuantity: row!.quantity,
          });
      return row!;
    });
  }
  async transactions(id: number, p: Pagination) {
    const row = await this.get(id);
    return this.db
      .select()
      .from(inventoryTransactions)
      .where(eq(inventoryTransactions.productId, row.productId))
      .orderBy(desc(inventoryTransactions.id))
      .limit(p.limit + 1)
      .offset(p.offset);
  }
  async transact(id: number, input: TransactionInput, actorId?: string) {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(inventory)
        .where(eq(inventory.id, id))
        .for("update");
      if (!current)
        throw new ApiError(404, "NOT_FOUND", "Inventory record not found");
      const [activeProduct] = await tx.select({ id: products.id }).from(products)
        .where(and(eq(products.id, current.productId), isNull(products.archivedAt)));
      if (!activeProduct) throw new ApiError(404, "NOT_FOUND", "Product not found");

      const quantity = current.quantity + input.quantityChange;
      validQuantity(quantity);
      await tx.update(inventory).set({ quantity }).where(eq(inventory.id, id));
      const [transaction] = await tx
        .insert(inventoryTransactions)
        .values({
          productId: current.productId,
          ...input,
          actorId,
          previousQuantity: current.quantity,
          newQuantity: quantity,
        })
        .returning();
      return transaction!;
    });
  }
}

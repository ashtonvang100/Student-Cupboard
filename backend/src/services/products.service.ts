import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "../db/index.js";
import { products, inventory, productNutrition } from "../db/schema.js";
import { ApiError } from "../middleware/error-handler.js";
import type { Pagination } from "../validators/common.js";
import { InventoryService } from "./inventory.service.js";
import type { ProductInput, ProductStockEdit } from "../validators/products.js";

export class ProductsService {
  constructor(private db: Database) {}
  list(p: Pagination) {
    return this.db
      .select()
      .from(products)
      .where(isNull(products.archivedAt))
      .orderBy(products.id)
      .limit(p.limit + 1)
      .offset(p.offset);
  }
  async get(id: number) {
    const [row] = await this.db
      .select()
      .from(products)
      .where(and(eq(products.id, id), isNull(products.archivedAt)));
    if (!row) throw new ApiError(404, "NOT_FOUND", "Product not found");
    const [profile] = await this.db
      .select()
      .from(productNutrition)
      .where(eq(productNutrition.productId, id));
    return { ...row, aiNutrition: profile ?? null };
  }
  async create(input: ProductInput & { name: string; categoryId: number }) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(products).values(input).returning();
      await tx.insert(inventory).values({ productId: row!.id });
      return row!;
    });
  }
  async update(
    id: number,
    input?: ProductInput,
    stock?: ProductStockEdit,
    actorId?: string,
  ) {
    return this.db.transaction(async (tx) => {
      if (stock) {
        const [current] = await tx.select({ id: inventory.id }).from(inventory)
          .where(eq(inventory.productId, id));
        if (!current) throw new ApiError(404, "NOT_FOUND", "Inventory record not found");
        await new InventoryService(tx).update(
          current.id,
          { quantity: stock.quantity, ...(stock.unit === undefined ? {} : {unit: stock.unit}), reason: "Manual quantity adjustment" },
          actorId,
          { quantity: stock.expectedQuantity, unit: stock.expectedUnit },
        );
      }
      const active = and(eq(products.id, id), isNull(products.archivedAt));
      const [row] = input
        ? await tx.update(products).set(input).where(active).returning()
        : await tx.select().from(products).where(active);
      if (!row) throw new ApiError(404, "NOT_FOUND", "Product not found");
      return row;
    });
  }

  async archive(id: number) {
    return this.db.transaction(async (tx) => {
      await tx.select({ id: inventory.id }).from(inventory)
        .where(eq(inventory.productId, id)).for("update");
      const [row] = await tx.update(products)
        .set({ archivedAt: new Date() })
        .where(eq(products.id, id))
        .returning({ id: products.id });
      if (!row) throw new ApiError(404, "NOT_FOUND", "Product not found");
      return row;
    });
  }
}

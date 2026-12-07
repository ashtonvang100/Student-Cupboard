import { eq } from "drizzle-orm";
import type { Database } from "../db/index.js";
import { categories, products } from "../db/schema.js";
import { ApiError, postgresCode } from "../middleware/error-handler.js";
import type { Pagination } from "../validators/common.js";

export class CategoriesService {
  constructor(private db: Database) {}
  list(p: Pagination) {
    return this.db
      .select()
      .from(categories)
      .orderBy(categories.id)
      .limit(p.limit + 1)
      .offset(p.offset);
  }
  async get(id: number) {
    const [row] = await this.db
      .select()
      .from(categories)
      .where(eq(categories.id, id));
    if (!row) throw new ApiError(404, "NOT_FOUND", "Category not found");
    return row;
  }
  async create(input: { name: string; description?: string | null }) {
    const [row] = await this.db.insert(categories).values(input).returning();
    return row!;
  }
  async update(
    id: number,
    input: { name?: string; description?: string | null },
  ) {
    const [row] = await this.db
      .update(categories)
      .set(input)
      .where(eq(categories.id, id))
      .returning();
    if (!row) throw new ApiError(404, "NOT_FOUND", "Category not found");
    return row;
  }
  async remove(id: number, moveTo?: number) {
    if (moveTo === id)
      throw new ApiError(400, "VALIDATION_ERROR", "Choose a different category");
    try {
      return await this.db.transaction(async (tx) => {
        if (moveTo !== undefined) {
          const [destination] = await tx.select({ id: categories.id })
            .from(categories).where(eq(categories.id, moveTo)).for("key share");
          if (!destination)
            throw new ApiError(404, "NOT_FOUND", "Destination category not found");
          await tx.update(products).set({ categoryId: moveTo })
            .where(eq(products.categoryId, id));
        }
        const [deleted] = await tx.delete(categories).where(eq(categories.id, id))
          .returning({ id: categories.id });
        if (!deleted)
          throw new ApiError(404, "NOT_FOUND", "Category not found");
        return deleted;
      });
    } catch (error) {
      if (postgresCode(error) === "23503")
        throw new ApiError(409, "CATEGORY_IN_USE", "Choose another category to move its products before removing this category.");
      throw error;
    }
  }

}

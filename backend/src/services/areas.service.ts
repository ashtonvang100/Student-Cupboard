import { asc, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/index.js";
import { inventoryAreas } from "../db/schema.js";
import { ApiError } from "../middleware/error-handler.js";
import type { AreaUpdate } from "../validators/areas.js";
import type { Pagination } from "../validators/common.js";

export class AreasService {
  constructor(private db: Database) {}

  list(page: Pagination, includeArchived: boolean) {
    return this.db
      .select()
      .from(inventoryAreas)
      .where(includeArchived ? undefined : isNull(inventoryAreas.archivedAt))
      .orderBy(
        asc(sql`lower(btrim(${inventoryAreas.name}))`),
        asc(inventoryAreas.id),
      )
      .limit(page.limit + 1)
      .offset(page.offset);
  }

  async get(id: string) {
    const [area] = await this.db
      .select()
      .from(inventoryAreas)
      .where(eq(inventoryAreas.id, id));
    if (!area)
      throw new ApiError(404, "AREA_NOT_FOUND", "Inventory area not found");
    return area;
  }

  async create(name: string) {
    const [area] = await this.db
      .insert(inventoryAreas)
      .values({ name })
      .returning();
    return area!;
  }

  async update(id: string, { name, archived }: AreaUpdate) {
    const [area] = await this.db
      .update(inventoryAreas)
      .set({
        name,
        archivedAt:
          archived === undefined
            ? undefined
            : archived
              ? sql`coalesce(${inventoryAreas.archivedAt}, clock_timestamp())`
              : null,
      })
      .where(eq(inventoryAreas.id, id))
      .returning();
    if (!area)
      throw new ApiError(404, "AREA_NOT_FOUND", "Inventory area not found");
    return area;
  }
}

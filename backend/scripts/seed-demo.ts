import { eq, sql } from "drizzle-orm";
import { databaseConfig } from "../src/config.js";
import { createDatabase } from "../src/db/index.js";
import {
  categories,
  inventory,
  inventoryTransactions,
  products,
} from "../src/db/schema.js";
import { productInput } from "../src/validators/products.js";

const sampleMarker = "LOCAL SAMPLE DATA";
const categoryDescription = `${sampleMarker} — demonstration category.`;
const samples = [
  ["apples", "Fresh apples", "Fruit", 18, "1 medium apple", 95, 0.5, 25, 0.3],
  ["bananas", "Bananas", "Fruit", 14, "1 medium banana", 105, 1.3, 27, 0.4],
  ["corn", "Canned sweet corn", "Vegetables", 9, "½ cup drained", 70, 2, 15, 1],
  ["tomatoes", "Diced tomatoes", "Vegetables", 12, "½ cup", 25, 1, 5, 0],
  ["oats", "Rolled oats", "Grains", 10, "½ cup dry", 150, 5, 27, 3],
  ["rice", "Brown rice", "Grains", 8, "¼ cup dry", 160, 3, 33, 1.5],
  ["beans", "Black beans", "Pantry", 16, "½ cup drained", 110, 7, 20, 0.5],
  [
    "peanut-butter",
    "Peanut butter",
    "Pantry",
    5,
    "2 tablespoons",
    190,
    7,
    7,
    16,
  ],
] as const;

const config = databaseConfig();
const loopback = ["127.0.0.1", "localhost", "::1"];
if (!loopback.includes(config.host) || config.database !== "student_cupboard")
  throw new Error("Demo seeding requires the local student_cupboard database");

const { db, pool } = createDatabase(config);
try {
  const added = await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ address: string; replica: boolean }>(
      sql`select host(inet_server_addr()) as address, pg_is_in_recovery() as replica`,
    );
    if (!rows[0] || !loopback.includes(rows[0].address) || rows[0].replica)
      throw new Error(
        "Demo seeding requires a writable loopback PostgreSQL server",
      );

    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('student-cupboard-demo-seed', 0))`,
    );
    if (
      process.argv.includes("--if-empty") &&
      (await tx.select({ id: products.id }).from(products).limit(1)).length
    ) {
      console.log("Existing catalog found; automatic demo seeding skipped.");
      return 0;
    }

    const categoryIds = new Map<string, number>();
    let added = 0;
    for (const [
      key,
      name,
      category,
      quantity,
      servingSize,
      calories,
      proteinGrams,
      totalCarbohydrateGrams,
      totalFatGrams,
    ] of samples) {
      const barcode = `demo:${key}`;
      const [existing] = await tx
        .select({ description: products.description })
        .from(products)
        .where(eq(products.barcode, barcode));
      if (existing) {
        if (!existing.description?.startsWith(sampleMarker))
          throw new Error(`Seed ID ${barcode} is in use by a non-demo product`);
        continue;
      }

      let categoryId = categoryIds.get(category);
      if (categoryId === undefined) {
        const categoryName = `Demo · ${category}`;
        const [match] = await tx
          .select()
          .from(categories)
          .where(sql`lower(${categories.name}) = lower(${categoryName})`);
        if (match && match.description !== categoryDescription)
          throw new Error(`Category "${categoryName}" is already in use`);
        const row =
          match ??
          (
            await tx
              .insert(categories)
              .values({ name: categoryName, description: categoryDescription })
              .returning()
          )[0]!;
        categoryId = row.id;
        categoryIds.set(category, categoryId);
      }

      const input = productInput({
        barcode,
        name,
        categoryId,
        description: `${sampleMarker} — illustrative inventory and nutrition for the supervisor demo.`,
        nutrition: {
          servingSize,
          calories,
          proteinGrams,
          totalCarbohydrateGrams,
          totalFatGrams,
        },
      });
      const [product] = await tx
        .insert(products)
        .values({ ...input, name, categoryId })
        .returning();
      const productId = product!.id;
      await tx.insert(inventory).values({ productId, quantity });
      await tx.insert(inventoryTransactions).values({
        productId,
        transactionType: "addition",
        quantityChange: quantity,
        reason: "Initial local development sample stock",
        actorId: "local-demo-seed",
        previousQuantity: 0,
        newQuantity: quantity,
      });
      added++;
    }
    return added;
  });
  console.log(
    `Demo seed added ${added} sample product(s). Existing inventory was preserved.`,
  );
} finally {
  await pool.end();
}

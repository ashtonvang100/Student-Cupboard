ALTER TABLE "products" DROP CONSTRAINT "products_barcode_unique";--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "products_active_barcode_unique" ON "products" USING btree ("barcode") WHERE "products"."archived_at" IS NULL;
CREATE TABLE "inventory_photo_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" varchar(200) NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory_receipt_photos" (
	"receipt_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"content_type" varchar(16) NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"bytes" "bytea" NOT NULL,
	CONSTRAINT "inventory_receipt_photos_receipt_id_position_pk" PRIMARY KEY("receipt_id","position"),
	CONSTRAINT "inventory_receipt_photos_position_valid" CHECK ("inventory_receipt_photos"."position" BETWEEN 1 AND 5),
	CONSTRAINT "inventory_receipt_photos_media_valid" CHECK ("inventory_receipt_photos"."content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "inventory_receipt_photos_size_valid" CHECK (octet_length("inventory_receipt_photos"."bytes") BETWEEN 1 AND 8388608)
);
--> statement-breakpoint
ALTER TABLE "inventory_photo_receipts" ADD CONSTRAINT "inventory_photo_receipts_session_area_fk" FOREIGN KEY ("session_id","area_id") REFERENCES "public"."inventory_session_areas"("session_id","area_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_receipt_photos" ADD CONSTRAINT "inventory_receipt_photos_receipt_id_inventory_photo_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."inventory_photo_receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_photo_receipts_actor_key_unique" ON "inventory_photo_receipts" USING btree ("actor_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "inventory_photo_receipts_session_area_idx" ON "inventory_photo_receipts" USING btree ("session_id","area_id");
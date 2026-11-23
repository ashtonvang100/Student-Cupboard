CREATE TABLE "inventory_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" varchar(200) NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"source" varchar(10) NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"area_id" uuid,
	"session_id" uuid,
	"candidate_product_id" integer,
	"product_id" integer,
	"match_status" varchar(16) NOT NULL,
	"identity_confidence" double precision,
	"scanner_result" jsonb NOT NULL,
	CONSTRAINT "inventory_observations_source_valid" CHECK ("inventory_observations"."source" IN ('camera', 'simulator')),
	CONSTRAINT "inventory_observations_session_requires_area" CHECK ("inventory_observations"."session_id" IS NULL OR "inventory_observations"."area_id" IS NOT NULL),
	CONSTRAINT "inventory_observations_candidate_valid" CHECK ("inventory_observations"."candidate_product_id" > 0),
	CONSTRAINT "inventory_observations_confidence_valid" CHECK ("inventory_observations"."identity_confidence" BETWEEN 0 AND 1),
	CONSTRAINT "inventory_observations_match_valid" CHECK (("inventory_observations"."match_status" = 'matched' AND "inventory_observations"."product_id" IS NOT NULL
           AND "inventory_observations"."candidate_product_id" IS NOT NULL AND "inventory_observations"."product_id" = "inventory_observations"."candidate_product_id")
          OR ("inventory_observations"."match_status" = 'unidentified' AND "inventory_observations"."product_id" IS NULL AND "inventory_observations"."candidate_product_id" IS NULL)
          OR ("inventory_observations"."match_status" IN ('uncertain', 'unmatched') AND "inventory_observations"."product_id" IS NULL AND "inventory_observations"."candidate_product_id" IS NOT NULL)),
	CONSTRAINT "inventory_observations_result_object" CHECK (jsonb_typeof("inventory_observations"."scanner_result") = 'object')
);
--> statement-breakpoint
ALTER TABLE "inventory_observations" ADD CONSTRAINT "inventory_observations_area_id_inventory_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."inventory_areas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_observations" ADD CONSTRAINT "inventory_observations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_observations" ADD CONSTRAINT "inventory_observations_session_area_fk" FOREIGN KEY ("session_id","area_id") REFERENCES "public"."inventory_session_areas"("session_id","area_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_observations_actor_key_unique" ON "inventory_observations" USING btree ("actor_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "inventory_observations_time_idx" ON "inventory_observations" USING btree ("observed_at","id");--> statement-breakpoint
CREATE INDEX "inventory_observations_area_time_idx" ON "inventory_observations" USING btree ("area_id","observed_at","id");--> statement-breakpoint
CREATE INDEX "inventory_observations_session_time_idx" ON "inventory_observations" USING btree ("session_id","observed_at","id");--> statement-breakpoint
CREATE INDEX "inventory_observations_product_time_idx" ON "inventory_observations" USING btree ("product_id","observed_at","id");
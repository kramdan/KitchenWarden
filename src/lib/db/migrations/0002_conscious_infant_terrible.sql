CREATE TABLE "product_cache" (
	"barcode" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"quantity" text,
	"categories" text[] DEFAULT '{}'::text[] NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "food_items" DROP CONSTRAINT "food_items_name";--> statement-breakpoint
ALTER TABLE "food_items" ADD COLUMN "barcode" text;--> statement-breakpoint
CREATE INDEX "food_items_barcode_idx" ON "food_items" USING btree ("barcode");--> statement-breakpoint
ALTER TABLE "food_items" ADD CONSTRAINT "food_items_name" CHECK ("food_items"."name" ~ '^[A-Za-z0-9][A-Za-z0-9 ''&,.()%+/-]*$');
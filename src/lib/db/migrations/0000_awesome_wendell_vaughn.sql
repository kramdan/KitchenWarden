CREATE TYPE "public"."amount_unit" AS ENUM('count', 'g', 'kg', 'ml', 'l', 'oz', 'lb', 'cup', 'tbsp', 'tsp');--> statement-breakpoint
CREATE TYPE "public"."food_type" AS ENUM('fruit', 'vegetable', 'grain', 'legume', 'nut_seed', 'dairy', 'protein', 'other');--> statement-breakpoint
CREATE TYPE "public"."group_role" AS ENUM('manager', 'consumer', 'provider', 'general');--> statement-breakpoint
CREATE TABLE "food_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"food_type" "food_type" NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"unit" "amount_unit" NOT NULL,
	"expires_at" date NOT NULL,
	"allergens" text[] DEFAULT '{}'::text[] NOT NULL,
	"dietary_info" text[] DEFAULT '{}'::text[] NOT NULL,
	"notes" text,
	CONSTRAINT "food_items_amount_positive" CHECK ("food_items"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"name" text NOT NULL,
	"user_id" uuid NOT NULL,
	"access_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"is_primary" boolean DEFAULT true NOT NULL,
	CONSTRAINT "groups_name_format" CHECK ("groups"."name" ~ '^[A-Za-z0-9 ''"#&,]+$'),
	CONSTRAINT "groups_name_length" CHECK (char_length("groups"."name") <= 32)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"csrf_token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp NOT NULL,
	"expired" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" text NOT NULL,
	"phone_number" numeric,
	"password" text,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_phone_number_unique" UNIQUE("phone_number"),
	CONSTRAINT "users_full_name_key" UNIQUE("first_name","last_name"),
	CONSTRAINT "users_first_name_format" CHECK ("users"."first_name" ~ '^[a-z]+$'),
	CONSTRAINT "users_last_name_format" CHECK ("users"."last_name" ~ '^[a-z]+$'),
	CONSTRAINT "users_email_lowercase" CHECK ("users"."email" IS NULL OR "users"."email" = lower("users"."email"))
);
--> statement-breakpoint
ALTER TABLE "food_items" ADD CONSTRAINT "food_items_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "food_items_expires_at_idx" ON "food_items" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "food_items_allergens_idx" ON "food_items" USING gin ("allergens");--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");
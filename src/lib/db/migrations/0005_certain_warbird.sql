ALTER TABLE "user_groups" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "user_groups" CASCADE;--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_primary_group_id_unique";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_primary_group_id_groups_id_fk";
--> statement-breakpoint
DROP INDEX "food_items_group_id_idx";--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "user_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "food_id" uuid[] DEFAULT '{}'::uuid[];--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "access_ids" uuid[] DEFAULT '{}'::uuid[];--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_food_id_food_items_id_fk" FOREIGN KEY ("food_id") REFERENCES "public"."food_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_access_ids_users_id_fk" FOREIGN KEY ("access_ids") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "primary_group_id";
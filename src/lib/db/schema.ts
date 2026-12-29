import { sql } from "drizzle-orm";
import { 
    AnyPgColumn,
  boolean,
  check,
  date,
  ForeignKey,
  index,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const foodTypeEnum = pgEnum("food_type", [
    "fruit",
    "vegetable",
    "grain",
    "legume",
    "nut_seed",
    "dairy",
    "protein",
    "snack",
    "beverage",
    "sweet",
    "condiment",
    "herb_spice",
    "other",
]);

export const amountUnitEnum = pgEnum("amount_unit", [
  "count",
  "g",
  "kg",
  "ml",
  "l",
  "oz",
  "lb",
  "cup",
  "tbsp",
  "tsp",
]);

// Roles within a group. The owner is not a role: it is the user whose primary group this is.
export const groupRoleEnum = pgEnum("group_role", ["manager", "consumer", "provider", "general"]);

// A group owns food items. Users share a group's items through the access_ids list on the group.
export const groups = pgTable("groups", {
  id: uuid("id").primaryKey().defaultRandom().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
  name: text("name").notNull(),
  userId: uuid("user_id").notNull().references(():AnyPgColumn => users.id, {onDelete: "cascade"}),
  accessIds: uuid("access_ids").array().notNull().default(sql`'{}'::uuid[]`),
  // True for a user's initial group, created with the account. It cannot be deleted; groups
  // created later are false and can be. Existing rows are all initial groups, hence the default.
  isPrimary: boolean("is_primary").notNull().default(true),
}, (table) => [
  check("groups_name_format", sql`${table.name} ~ '^[A-Za-z0-9 ''"#&,]+$'`),
  check("groups_name_length", sql`char_length(${table.name}) <= 32`),
]);

export type Group = typeof groups.$inferSelect;

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email").notNull().unique(),
  phoneNumber: numeric("phone_number").unique(),
  password: text("password"),
  // Each user has exactly one primary group, which they own and cannot leave.
}, (table) => [
  unique("users_full_name_key").on(table.firstName, table.lastName),
  check("users_first_name_format", sql`${table.firstName} ~ '^[a-z]+$'`),
  check("users_last_name_format", sql`${table.lastName} ~ '^[a-z]+$'`),
  check("users_email_lowercase", sql`${table.email} IS NULL OR ${table.email} = lower(${table.email})`),
]);

export type User = typeof users.$inferSelect;

// expires_at is the time after which a session is invalid; src/lib/auth/session.ts sets it on
// create and refresh. The expired flag is set when a request finds the session past that time.
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    csrfToken: text("csrf_token").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    expiresAt: timestamp("expires_at").notNull(),
    expired: boolean("expired").notNull().default(false),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const foodItems = pgTable(
  "food_items",
  {
    id: uuid("id").primaryKey().defaultRandom().notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    groupId: uuid("group_id").notNull().references((): AnyPgColumn => groups.id, {onDelete: "cascade"}),
    name: text("name").notNull(), // not unique: same food can exist in multiple batches
    foodType: foodTypeEnum("food_type").notNull(),
    amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
    unit: amountUnitEnum("unit").notNull(),
    expiresAt: date("expires_at").notNull(),
    allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
    dietaryInfo: text("dietary_info").array().notNull().default(sql`'{}'::text[]`),
    notes: text("notes"),
    // The GTIN digits from a scan or typed entry, when the batch was stocked with one.
    barcode: text("barcode"),
  },
  (table) => [
    check("food_items_amount_positive", sql`${table.amount} > 0`),
    check("food_items_name", sql`${table.name} ~ '^[A-Za-z0-9][A-Za-z0-9 ''&,.()%+/-]*$'`),
    index("food_items_expires_at_idx").on(table.expiresAt),
    index("food_items_allergens_idx").using("gin", table.allergens),
    index("food_items_barcode_idx").on(table.barcode),
  ],
);

// Product details from Open Food Facts, cached so a barcode is looked up at most once.
// Only products that were found are stored, so a miss is retried on the next scan.
export const productCache = pgTable("product_cache", {
  barcode: text("barcode").primaryKey(),
  name: text("name").notNull(),
  quantity: text("quantity"),
  categories: text("categories").array().notNull().default(sql`'{}'::text[]`),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
});

export type ProductCache = typeof productCache.$inferSelect;

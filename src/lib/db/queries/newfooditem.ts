import { db } from "../index.js";
import { foodItems } from "../schema.js";

// Adds a new batch of food to a group. The same food can appear in several batches.
export async function newFoodItem(values: typeof foodItems.$inferInsert) {
    return await db
    .insert(foodItems)
    .values(values)
    .returning();
}

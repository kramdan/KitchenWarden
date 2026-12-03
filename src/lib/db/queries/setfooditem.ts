import { and, eq } from "drizzle-orm";
import { db } from "../index.js";
import { foodItems } from "../schema.js";

// Replaces the details of one food item, only when it belongs to the group.
export async function setFoodItem(groupId: string, itemId: string, values: Partial<typeof foodItems.$inferInsert>) {
    return await db
    .update(foodItems)
    .set(values)
    .where(and(
        eq(foodItems.id, itemId),
        eq(foodItems.groupId, groupId)
    ))
    .returning();
}

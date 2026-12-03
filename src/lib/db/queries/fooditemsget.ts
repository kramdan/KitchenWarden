import { asc, eq } from "drizzle-orm";
import { db } from "../index.js";
import { foodItems } from "../schema.js";

// Food items in one group, soonest expiry first.
export async function foodItemsGet(groupId: string) {
    return await db
    .select()
    .from(foodItems)
    .where(eq(foodItems.groupId, groupId))
    .orderBy(asc(foodItems.expiresAt), asc(foodItems.name));
}

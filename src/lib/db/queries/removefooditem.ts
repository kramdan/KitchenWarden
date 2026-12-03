import { and, eq, inArray } from "drizzle-orm";
import { db } from "../index.js";
import { foodItems } from "../schema.js";

class MissingBatchError extends Error {}

// Removes food items entirely (spoiled or wasted), only when all of them belong to the group.
// All or nothing: if any row is missing, nothing is removed and the function returns false.
export async function removeFoodItems(groupId: string, itemIds: string[]): Promise<boolean> {
    try {
        await db.transaction(async (tx) => {
            const removed = await tx
            .delete(foodItems)
            .where(and(
                eq(foodItems.groupId, groupId),
                inArray(foodItems.id, itemIds)
            ))
            .returning({ id: foodItems.id });
            if (removed.length !== itemIds.length) {
                throw new MissingBatchError();
            }
        });
        return true;
    } catch (error) {
        if (error instanceof MissingBatchError) {
            return false;
        }
        throw error;
    }
}

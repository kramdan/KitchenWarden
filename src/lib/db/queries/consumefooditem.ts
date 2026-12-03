import { and, eq } from "drizzle-orm";
import { db } from "../index.js";
import { foodItems } from "../schema.js";

// One batch touched by a consume. `was` is the amount read when the plan was made; `left` is what
// remains afterwards. "0.00" means the batch is used up and its row is deleted.
export type ConsumeStep = { id: string; was: string; left: string };

class StaleBatchError extends Error {}

// Applies every step in one transaction, so either all batches change or none do. Each step only
// applies while its batch still holds the amount it was planned against. Returns false when a
// batch changed in the meantime.
export async function applyConsumption(groupId: string, steps: ConsumeStep[]): Promise<boolean> {
    try {
        await db.transaction(async (tx) => {
            for (const step of steps) {
                const match = and(
                    eq(foodItems.id, step.id),
                    eq(foodItems.groupId, groupId),
                    eq(foodItems.amount, step.was)
                );
                const changed = step.left === "0.00"
                    ? await tx.delete(foodItems).where(match).returning({ id: foodItems.id })
                    : await tx.update(foodItems).set({ amount: step.left }).where(match).returning({ id: foodItems.id });
                if (changed.length === 0) {
                    throw new StaleBatchError();
                }
            }
        });
        return true;
    } catch (error) {
        if (error instanceof StaleBatchError) {
            return false;
        }
        throw error;
    }
}

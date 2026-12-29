import { eq } from "drizzle-orm";
import { db } from "../index.js";
import { productCache } from "../schema.js";

// The cached product for a barcode, if a lookup found one before.
export async function productCacheGet(barcode: string) {
    const [row] = await db
    .select()
    .from(productCache)
    .where(eq(productCache.barcode, barcode));
    return row;
}

// Stores a product that was found. A barcode already cached is left as it is.
export async function productCacheSet(values: typeof productCache.$inferInsert) {
    return await db
    .insert(productCache)
    .values(values)
    .onConflictDoNothing();
}

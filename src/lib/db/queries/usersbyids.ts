import { inArray } from "drizzle-orm";
import { db } from "../index.js";
import { users } from "../schema.js";

export async function usersGetByIds(ids: string[]) {
    if (ids.length === 0) {
        return [];
    }
    return await db
    .select()
    .from(users)
    .where(inArray(users.id, ids));
}

import { eq, or, sql } from "drizzle-orm";
import { db } from "../index.js";
import { groups, User } from "../schema.js";



export async function groupsGet(user: User) {
    return await db
    .select()
    .from(groups)
    .where(or(
        eq(groups.userId, user.id),
        sql`${user.id}::uuid = ANY(${groups.accessIds})`
    ));
}
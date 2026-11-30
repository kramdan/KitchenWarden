import { and, eq, sql } from "drizzle-orm";
import { db } from "../index.js";
import { Group, groups, User } from "../schema.js";
import { getUser } from "./userget.js";



export async function giveGroupAccess(user: User, group: Group) {
    const userCheck = await getUser(user.firstName, user.lastName);
    if (!userCheck) {
        return undefined;
    }
    return await db
    .update(groups)
    .set({ accessIds: sql`array_append(${groups.accessIds}, ${user.id}::uuid)`})
    .where(and(
        eq(groups.id, group.id),
        sql`NOT (${user.id}::uuid = ANY(${groups.accessIds}))`,
    ))
    .returning();
}
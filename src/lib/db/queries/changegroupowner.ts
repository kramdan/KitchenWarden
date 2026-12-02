import { and, eq, sql } from "drizzle-orm";
import { db } from "../index.js";
import { Group, groups, User } from "../schema.js";
import { getUser } from "./userget.js";



export async function changeGroupOwner(original: User, newOwner: User, group: Group) {
    const checkNew = await getUser(newOwner.firstName, newOwner.lastName);
    if (!checkNew) {
        return undefined;
    }
    return await db
    .update(groups)
    .set({
        userId: newOwner.id,
        accessIds: sql`array_append(array_remove(array_remove(${groups.accessIds}, ${newOwner.id}::uuid), ${original.id}::uuid), ${original.id}::uuid)`,
    })
    .where(and(
        eq(groups.userId, original.id),
        eq(groups.id, group.id),
        eq(groups.isPrimary, false)
    ))
    .returning();
}

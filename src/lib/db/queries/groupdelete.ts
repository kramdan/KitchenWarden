import { and, eq } from "drizzle-orm";
import { db } from "../index.js";
import { Group, groups, User } from "../schema.js";

// Deletes the group only when the user owns it and it is not the user's initial group.
// The group's food items cascade.
export async function deleteGroup(owner: User, group: Group) {
    return await db
    .delete(groups)
    .where(and(
        eq(groups.id, group.id),
        eq(groups.userId, owner.id),
        eq(groups.isPrimary, false)
    ))
    .returning();
}

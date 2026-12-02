import { eq, sql } from "drizzle-orm";
import { User } from "../schema.js";
import { db } from "../index.js";
import { groups, users } from "../schema.js";

// Removes the user from the member lists of every group it belongs to, then deletes the user in
// the same transaction. A foreign key cannot cover array elements, so the member lists are cleaned
// here. Groups the user owns cascade with it.
export async function deleteUsers(user: User) {
  await db.transaction(async (tx) => {
    await tx
      .update(groups)
      .set({ accessIds: sql`array_remove(${groups.accessIds}, ${user.id}::uuid)` })
      .where(sql`${user.id}::uuid = ANY(${groups.accessIds})`);
    await tx.delete(users).where(eq(users.id, user.id));
  });
}

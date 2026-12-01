import { eq } from "drizzle-orm";
import { db } from "../index.js";
import { Group, groups } from "../schema.js";



export async function setGroupName(group: Group, name: string) {
    return await db
    .update(groups)
    .set({ name: name })
    .where(eq(groups.id, group.id))
    .returning();
}
import { db } from "../index.js";
import { type User , groups} from "../schema.js";


export async function newGroup(user: User, name: string) {
    return await db
    .insert(groups)
    .values({
        name: name,
        userId: user.id,
        isPrimary: false
    })
    .returning();
}

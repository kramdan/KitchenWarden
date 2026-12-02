import { db } from "../index.js";
import { groups, users } from "../schema.js";


// Creates the user and initial group in one transaction. If the user
// insert conflicts, the transaction rolls back, so no orphan group is left behind.
export async function createUser(firstName: string, lastName: string, email: string, password?: string) {
    return db.transaction(async (tx) => {
        const [user] = await tx
        .insert(users)
        .values({
            firstName: firstName,
            lastName: lastName,
            email: email,
            password: password
        })
        .onConflictDoNothing()
        .returning();
        if (!user) {
            return undefined;
        }
        await tx
        .insert(groups)
        .values({
            name: `Pantry`,
            userId: user.id,
            isPrimary: true
        });
        return user;
    });
}

import type { Group, User } from "../db/schema.js";
import { listGroups } from "./groupServices.js";

export type RecipeQuery = {
    groupId?: string;
};

export type RecipePage = {
    owned: Group[];
    joined: Group[];
    group?: Group;
    isOwner: boolean;
};

export async function loadRecipePage(user: User, query: RecipeQuery): Promise<RecipePage> {
    const lists = await listGroups(user);
    const group =
    [...lists.owned, ...lists.joined].find((g) => g.id === query.groupId) ??
    lists.owned[0] ??
    lists.joined[0];
    if (!group) {
        return {
            ...lists,
            isOwner: false,
        }
    }
    return {
        ...lists,
        isOwner: true,
    };
}
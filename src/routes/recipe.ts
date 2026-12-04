import express, { type Request, type Response } from "express";
import type { Dependencies } from "../dependencies.js";
import { requireSession } from "../lib/auth/middleware.js";
import type { User } from "../lib/db/schema.js";
import { loadRecipePage, type RecipeQuery } from "../lib/services/recipeServices.js";
import { type RecipePageInput, renderRecipePage } from "../views/recipe.js";

const NOTICES = new Map<string, string>([
    ["added", "Recipe added"],
    ["removed", "Recipe removed"],
]);

function queryText(value: unknown): string{
    return typeof value === "string" ? value : "";
}

function recipeQuery(query: Request["query"]): RecipeQuery {
    return {
        groupId: queryText(query.group),
    }
}

async function listPage(
    user: User,
    locals: { csrfToken: string; cspNonce: string },
    query: RecipeQuery,
    extra: { error?: string; notice?: string } = {},
): Promise<string> {
    const page = await loadRecipePage(user, query);
    const input: RecipePageInput = {
        csrfToken: locals.csrfToken,
        cspNonce: locals.cspNonce,
        ...extra,
    };
    return renderRecipePage(input);
}

export function createRecipeRouter(deps: Dependencies): express.Router {
    const router = express.Router();

    router.get("/recipe", requireSession, async (req: Request, res: Response) => {
        const notice = NOTICES.get(queryText(req.query.notice) ?? "");
        const locals = { csrfToken: res.locals.csrfToken, cspNonce: res.locals.cspNonce };
        res.type("html").send(await listPage(res.locals.user, locals, recipeQuery(req.query), { notice }));
    });

    return router;
}
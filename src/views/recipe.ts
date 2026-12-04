import { renderPage } from "./layout.js";

export type RecipePageInput = {
    csrfToken: string;
    cspNonce: string;
    notice?: string;
    error?: string;
}

const RECIPE_SCRIPT = ``;

export function renderRecipePage(input: RecipePageInput): string {
    return renderPage(
        "Recipe",
        `<div class="recipe-page">
        This is currently a stub, implementation is being worked on.
        </div>`,
        { csrfToken: input.csrfToken },
        { nonce: input.cspNonce, code: RECIPE_SCRIPT },
    );
}
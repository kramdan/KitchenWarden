import { Dependencies } from "../dependencies.js";
import express, { type Request, type Response } from "express";
import { logEvent } from "../logger.js";
import { requireCsrf, requireSession } from "../lib/auth/middleware.js";
import type { User } from "../lib/db/schema.js";
import { attemptChange, PantryError } from "../errors.js";
import { formText } from "../lib/requestFields.js";
import {
  AMOUNT_UNITS,
  changeItemDetails,
  consumeFood,
  FOOD_TYPES,
  type FoodFormInput,
  loadPantryPage,
  loadRemovals,
  lookupForStock,
  MAX_SELECTED_ITEMS,
  NEAR_EXPIRY_DAYS,
  type PantryQuery,
  prefillFromProduct,
  removeItems,
  stockItem,
} from "../lib/services/pantryServices.js";
import type { ProductInfo } from "../lib/services/productServices.js";
import {
  type FoodFormValues,
  type PantryPageInput,
  renderConsumePage,
  renderDeletePage,
  renderEditPage,
  renderPantryPage,
  renderRemoveConfirmPage,
  renderStockPage,
} from "../views/pantry.js";

// Success notices are looked up by key, so the query string never supplies page text.
const NOTICES = new Map<string, string>([
  ["stocked", "Food added."],
  ["changed", "Food details saved."],
  ["consumed", "Amount consumed."],
  ["removed", "Food removed."],
]);

function queryText(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

// A repeated field (for example several checked boxes) arrives as an array; one value as a string.
function formList(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value];
  return values
    .filter((entry): entry is string => typeof entry === "string" && entry !== "")
    .slice(0, MAX_SELECTED_ITEMS);
}

function pantryQuery(query: Request["query"]): PantryQuery {
  return {
    groupId: queryText(query.group),
    types: formList(query.type),
    allergens: formList(query.allergen),
    food: formList(query.food),
    itemIds: formList(query.item),
  };
}

// The stock and change-details forms share these field names.
function foodFormFrom(body: Record<string, unknown> | undefined): FoodFormInput {
  return {
    name: formText(body?.name),
    foodType: formText(body?.food_type),
    amount: formText(body?.amount),
    unit: formText(body?.unit),
    expiresAt: formText(body?.expires_at),
    allergens: formText(body?.allergens),
    dietaryInfo: formText(body?.dietary_info),
    notes: formText(body?.notes),
    barcode: formText(body?.barcode),
  };
}

function pantryUrl(groupId: string, notice?: string): string {
  const params = new URLSearchParams({ group: groupId });
  if (notice) {
    params.set("notice", notice);
  }
  return `/pantry?${params.toString()}`;
}

// Builds the list page for the requested group and checked foods.
async function listPage(
  user: User,
  locals: { csrfToken: string; cspNonce: string },
  query: PantryQuery,
  extra: { error?: string; notice?: string } = {},
): Promise<string> {
  const page = await loadPantryPage(user, query);
  const input: PantryPageInput = {
    csrfToken: locals.csrfToken,
    cspNonce: locals.cspNonce,
    owned: page.owned,
    joined: page.joined,
    selected: page.group,
    isOwner: page.isOwner,
    foodTypes: [...FOOD_TYPES],
    nearExpiryDays: NEAR_EXPIRY_DAYS,
    filter: { types: page.filter.types, allergens: page.filter.allergens },
    allergens: page.allergens,
    totalCount: page.totalCount,
    foods: page.foods,
    selectedFoods: page.selectedFoods,
    ...extra,
  };
  return renderPantryPage(input);
}

// The stock page needs no food, only the group. Its values are kept when a rule is violated.
function stockPage(
  csrfToken: string,
  groupId: string,
  values?: Partial<FoodFormValues>,
  error?: string,
  suggestedFrom?: string,
  product?: ProductInfo,
): string {
  return renderStockPage({
    csrfToken,
    groupId,
    foodTypes: [...FOOD_TYPES],
    units: [...AMOUNT_UNITS],
    values,
    suggestedFrom,
    error,
    product: product ? { name: product.name, quantity: product.quantity, categories: product.categories } : undefined,
  });
}

// The loaded page plus the group and the one checked food that the forms need.
async function selectionFor(user: User, query: PantryQuery) {
  const page = await loadPantryPage(user, query);
  return {
    page,
    groupId: page.group?.id ?? "",
    food: page.selectedFoods.length === 1 ? page.selectedFoods[0] : undefined,
  };
}

// The change-details page for one batch (item) or for a food's batch list.
async function editPage(
  user: User,
  csrfToken: string,
  query: PantryQuery,
  extra: { values?: Partial<FoodFormValues>; error?: string } = {},
): Promise<string> {
  const { page, groupId, food } = await selectionFor(user, query);
  return renderEditPage({
    csrfToken,
    groupId,
    isOwner: page.isOwner,
    foodTypes: [...FOOD_TYPES],
    units: [...AMOUNT_UNITS],
    food,
    item: page.selectedItems.length === 1 ? page.selectedItems[0] : undefined,
    ...extra,
  });
}

async function consumePage(
  user: User,
  csrfToken: string,
  query: PantryQuery,
  extra: { amount?: string; unit?: string; error?: string } = {},
): Promise<string> {
  const { groupId, food } = await selectionFor(user, query);
  // The default unit is the one the food's most recent batch is kept in, as on the stock page.
  // A unit the user already chose (or submitted with an error) is kept.
  return renderConsumePage({
    csrfToken,
    groupId,
    units: [...AMOUNT_UNITS],
    food,
    ...extra,
    unit: extra.unit ?? food?.batches[food.batches.length - 1]?.unit,
  });
}

async function deletePage(user: User, csrfToken: string, query: PantryQuery, error?: string): Promise<string> {
  const { page, groupId, food } = await selectionFor(user, query);
  return renderDeletePage({
    csrfToken,
    groupId,
    isOwner: page.isOwner,
    food,
    error,
  });
}

export function createPantryRouter(deps: Dependencies): express.Router {
  const router = express.Router();

  router.get("/pantry", requireSession, async (req: Request, res: Response) => {
    const notice = NOTICES.get(queryText(req.query.notice) ?? "");
    const locals = { csrfToken: res.locals.csrfToken, cspNonce: res.locals.cspNonce };
    res.type("html").send(await listPage(res.locals.user, locals, pantryQuery(req.query), { notice }));
  });

  // Stock: a page for adding a batch of any food.
  // With one food checked, the name, unit, and expiry are filled in from that food's batches.
  router.get("/pantry/stock", requireSession, async (req: Request, res: Response) => {
    const page = await loadPantryPage(res.locals.user, pantryQuery(req.query));
    const suggestion = page.stockSuggestion;
    res.type("html").send(
      stockPage(
        res.locals.csrfToken,
        page.group?.id ?? "",
        suggestion
          ? {
              name: suggestion.name,
              foodType: suggestion.foodType,
              unit: suggestion.unit,
              expiresAt: suggestion.expiresAt,
            }
          : undefined,
        undefined,
        suggestion?.name,
      ),
    );
  });

  router.post("/pantry/stock", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const groupId = formText(req.body?.group_id);
    const values = foodFormFrom(req.body);
    await attemptChange(
      res,
      PantryError,
      async () => {
        await stockItem(user, groupId, values);
        logEvent("food_item_stocked", { userId: user.id, groupId });
      },
      pantryUrl(groupId, "stocked"),
      async (message) => stockPage(res.locals.csrfToken, groupId, values, message),
    );
  });

  // Looks up a barcode and fills the blank stock fields from it. Nothing is saved.
  router.post("/pantry/stock/lookup", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const groupId = formText(req.body?.group_id);
    const input = foodFormFrom(req.body);
    let product: ProductInfo | undefined;
    let message: string | undefined;
    try {
      product = await lookupForStock(user, groupId, input.barcode ?? "", deps.productLookupEnabled);
    } catch (error) {
      if (!(error instanceof PantryError)) {
        throw error;
      }
      message = error.message;
    }
    logEvent("product_lookup", { userId: user.id, groupId, found: product !== undefined });
    const values = product ? prefillFromProduct(product, input) : input;
    res.type("html").send(stockPage(res.locals.csrfToken, groupId, values, message, undefined, product));
  });

  // Change details: lists the food's batches, or edits one batch. Owner only.
  router.get("/pantry/edit", requireSession, async (req: Request, res: Response) => {
    res.type("html").send(await editPage(res.locals.user, res.locals.csrfToken, pantryQuery(req.query)));
  });

  router.post("/pantry/details", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const groupId = formText(req.body?.group_id);
    const itemId = formText(req.body?.item_id);
    const values = foodFormFrom(req.body);
    await attemptChange(
      res,
      PantryError,
      async () => {
        await changeItemDetails(user, groupId, itemId, values);
        logEvent("food_item_changed", { userId: user.id, groupId });
      },
      pantryUrl(groupId, "changed"),
      async (message) => editPage(user, res.locals.csrfToken, { groupId, itemIds: [itemId] }, { values, error: message }),
    );
  });

  // Consume: one amount, in a unit of the user's choice, across every batch of the food.
  router.get("/pantry/consume", requireSession, async (req: Request, res: Response) => {
    res.type("html").send(await consumePage(res.locals.user, res.locals.csrfToken, pantryQuery(req.query)));
  });

  router.post("/pantry/consume", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const groupId = formText(req.body?.group_id);
    const food = formText(req.body?.food);
    const amount = formText(req.body?.amount);
    const unit = formText(req.body?.unit);
    await attemptChange(
      res,
      PantryError,
      async () => {
        await consumeFood(user, groupId, food, amount, unit);
        logEvent("food_item_consumed", { userId: user.id, groupId });
      },
      pantryUrl(groupId, "consumed"),
      async (message) => consumePage(user, res.locals.csrfToken, { groupId, food: [food] }, { amount, unit, error: message }),
    );
  });

  // Delete: pick the batches of a food. Owner only.
  router.get("/pantry/delete", requireSession, async (req: Request, res: Response) => {
    res.type("html").send(await deletePage(res.locals.user, res.locals.csrfToken, pantryQuery(req.query)));
  });

  // Step one of deleting: show the chosen batches. Nothing is removed until the confirm step.
  router.post("/pantry/delete", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const groupId = formText(req.body?.group_id);
    const itemIds = formList(req.body?.item_id);
    const food = formText(req.body?.food);
    try {
      const items = await loadRemovals(user, groupId, itemIds);
      res.type("html").send(renderRemoveConfirmPage({ csrfToken: res.locals.csrfToken, groupId, items }));
    } catch (error) {
      if (error instanceof PantryError) {
        res
          .status(400)
          .type("html")
          .send(await deletePage(user, res.locals.csrfToken, { groupId, food: [food] }, error.message));
        return;
      }
      throw error;
    }
  });

  // Step two of deleting: the confirmation page posts here.
  router.post("/pantry/delete/confirm", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const groupId = formText(req.body?.group_id);
    const itemIds = formList(req.body?.item_id);
    await attemptChange(
      res,
      PantryError,
      async () => {
        await removeItems(user, groupId, itemIds);
        logEvent("food_item_removed", { userId: user.id, groupId });
      },
      pantryUrl(groupId, "removed"),
      async (message) =>
        listPage(user, { csrfToken: res.locals.csrfToken, cspNonce: res.locals.cspNonce }, { groupId, itemIds }, { error: message }),
    );
  });

  return router;
}

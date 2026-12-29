import { applyConsumption, type ConsumeStep } from "../db/queries/consumefooditem.js";
import { foodItemsGet } from "../db/queries/fooditemsget.js";
import { newFoodItem } from "../db/queries/newfooditem.js";
import { removeFoodItems } from "../db/queries/removefooditem.js";
import { setFoodItem } from "../db/queries/setfooditem.js";
import { amountUnitEnum, foodItems, foodTypeEnum, type Group, type User } from "../db/schema.js";
import { canConvert, fromBase, toBase, type AmountUnit } from "../units.js";
import {
  BARCODE_INVALID,
  cannotConsumeAs,
  CHOOSE_CONSUME_UNIT,
  CHOOSE_FOOD_TYPE,
  CHOOSE_UNIT,
  ENTER_AMOUNT,
  ENTER_EXPIRY_DATE,
  ENTER_FOOD_NAME,
  FOOD_CHANGED,
  FOOD_ITEM_GONE,
  FOOD_NAME_FORMAT,
  FOOD_NOT_IN_PANTRY,
  foodNameTooLong,
  GROUP_NOT_FOUND,
  listEntryInvalid,
  notEnoughFood,
  notesTooLong,
  OWNER_ONLY_FOOD,
  PantryError,
  PRODUCT_LOOKUP_OFF,
  SELECT_AT_LEAST_ONE_FOOD_ITEM,
  SELECTED_ITEMS_GONE,
  tooManyFoodItems,
} from "../../errors.js";
import { MAX_FOOD_NAME_LENGTH, MAX_NOTES_LENGTH } from "../limits.js";
import { listGroups, selectGroup } from "./groupServices.js";
import { lookupProduct, parseBarcode, productAmount, productFoodType, type ProductInfo } from "./productServices.js";

export const FOOD_TYPES = foodTypeEnum.enumValues;
export const AMOUNT_UNITS = amountUnitEnum.enumValues;
export type FoodType = (typeof FOOD_TYPES)[number];

// Items expiring within this many days are flagged as soon to expire.
export const NEAR_EXPIRY_DAYS = 3;

// The same rule the food_items_name check enforces: letters, digits, single spaces, and common punctuation.
const FOOD_NAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9 '&,.()%+/-]*$/;
// Allergen and dietary entries: lowercase words separated by single spaces.
const WORD_ENTRY_REGEX = /^[a-z]+( [a-z]+)*$/;
// Up to eight whole digits and two decimals, matching numeric(10, 2).
const AMOUNT_REGEX = /^\d{1,8}(\.\d{1,2})?$/;

// The raw form fields, as the user submitted them.
export type FoodFormInput = {
  name: string;
  foodType: string;
  amount: string;
  unit: string;
  expiresAt: string;
  allergens: string;
  dietaryInfo: string;
  notes: string;
  // Optional. Stock only: the GTIN digits from the barcode field.
  barcode?: string;
};

export type FoodValues = {
  name: string;
  foodType: FoodType;
  amount: string;
  unit: (typeof AMOUNT_UNITS)[number];
  expiresAt: string;
  allergens: string[];
  dietaryInfo: string[];
  notes: string | null;
};

export type ExpiryStatus = { status: "expired" | "soon" | "fresh"; label: string };

export type PantryItem = typeof foodItems.$inferSelect & { expiry: ExpiryStatus };

// An amount in one unit, already rounded to the two decimals the amount column stores.
export type FoodTotal = { unit: AmountUnit; amount: string };

// One food on the list: every batch of it, consolidated. Batches are listed oldest first.
export type FoodGroup = {
  key: string;
  name: string;
  foodType: FoodType;
  allergens: string[];
  dietaryInfo: string[];
  // One total per unit kind (mass, volume, count). Each total uses the unit of its oldest batch.
  totals: FoodTotal[];
  // The soonest expiry, and the amounts of every batch expiring on that date, one per unit.
  expiry: ExpiryStatus;
  expiringNow: FoodTotal[];
  batches: PantryItem[];
};

export type PantryQuery = {
  groupId?: string;
  types?: string[];
  allergens?: string[];
  food?: string[];
  itemIds?: string[];
};

// Values for a new batch of a food that is already in the pantry.
export type StockSuggestion = { name: string; foodType: FoodType; unit: AmountUnit; expiresAt: string };

export type PantryPage = {
  owned: Group[];
  joined: Group[];
  group?: Group;
  isOwner: boolean;
  filter: { types: FoodType[]; allergens: string[] };
  allergens: string[];
  totalCount: number;
  foods: FoodGroup[];
  selectedFoods: FoodGroup[];
  selectedItems: PantryItem[];
  // Set only when exactly one food is checked: its name and unit, and an expiry from its batches.
  stockSuggestion?: StockSuggestion;
};

// Selections are capped so a request cannot make the page or the queries unbounded.
export const MAX_SELECTED_ITEMS = 200;

// Remaining amounts below this are treated as used up. Base units are grams or millilitres.
const EPSILON = 1e-6;

// Whole days since the Unix epoch for an ISO date. UTC avoids daylight-saving shifts.
function dayNumber(isoDate: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

// Today's date as an ISO YYYY-MM-DD string in the server's local time zone.
export function localToday(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function expiryStatus(expiresAt: string, today: string): ExpiryStatus {
  const days = dayNumber(expiresAt) - dayNumber(today);
  if (days < 0) {
    return { status: "expired", label: days === -1 ? "Expired yesterday" : `Expired ${-days} days ago` };
  }
  if (days === 0) {
    return { status: "soon", label: "Expires today" };
  }
  if (days <= NEAR_EXPIRY_DAYS) {
    return { status: "soon", label: days === 1 ? "Expires tomorrow" : `Expires in ${days} days` };
  }
  return { status: "fresh", label: `Expires in ${days} days` };
}

// Average days from each batch's creation to its expiry, as a whole number of days from today. A
// half rounds down, so an average of 14.5 days gives 14. The batches must not be empty.
export function suggestedExpiry(batches: PantryItem[], today: string): string {
  const days = batches.map((batch) => dayNumber(batch.expiresAt) - dayNumber(localToday(batch.createdAt)));
  const average = days.reduce((sum, value) => sum + value, 0) / days.length;
  const wholeDays = Math.ceil(average - 0.5);
  return new Date((dayNumber(today) + wholeDays) * 86_400_000).toISOString().slice(0, 10);
}

// Rounds to the two decimals the amount column stores.
function formatAmount(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

// Names are compared case-insensitively with single spaces, so "Baby  Carrots" and "baby carrots"
// are the same food.
function foodKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function byAge(a: { createdAt: Date; id: string }, b: { createdAt: Date; id: string }): number {
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

function sumBase(batches: { amount: string; unit: AmountUnit }[]): number {
  return batches.reduce((sum, batch) => sum + toBase(Number(batch.amount), batch.unit), 0);
}

// One total per unit kind. Batches of a kind are summed in the unit of their oldest batch.
function kindTotals(batches: PantryItem[]): FoodTotal[] {
  const kinds: PantryItem[][] = [];
  for (const batch of batches) {
    const kind = kinds.find((members) => canConvert(members[0].unit, batch.unit));
    if (kind) {
      kind.push(batch);
    } else {
      kinds.push([batch]);
    }
  }
  return kinds.map((members) => ({
    unit: members[0].unit,
    amount: formatAmount(fromBase(sumBase(members), members[0].unit)),
  }));
}

// Sums batches in their own units, one total per unit. Cents avoid floating-point drift.
function unitTotals(batches: PantryItem[]): FoodTotal[] {
  const cents = new Map<AmountUnit, number>();
  for (const batch of batches) {
    cents.set(batch.unit, (cents.get(batch.unit) ?? 0) + Math.round(Number(batch.amount) * 100));
  }
  return [...cents].map(([unit, total]) => ({ unit, amount: (total / 100).toFixed(2) }));
}

// Builds one food from its batches, which must be sorted oldest first.
function consolidate(key: string, batches: PantryItem[]): FoodGroup {
  const oldest = batches[0];
  const soonest = batches.reduce((best, batch) => (batch.expiresAt < best.expiresAt ? batch : best));
  return {
    key,
    name: oldest.name,
    foodType: oldest.foodType,
    allergens: [...new Set(batches.flatMap((batch) => batch.allergens))].sort(),
    dietaryInfo: [...new Set(batches.flatMap((batch) => batch.dietaryInfo))].sort(),
    totals: kindTotals(batches),
    expiry: soonest.expiry,
    expiringNow: unitTotals(batches.filter((batch) => batch.expiresAt === soonest.expiresAt)),
    batches,
  };
}

// Batches of the same food become one entry. Foods are listed soonest expiry first, then by name.
export function groupFoods(items: PantryItem[]): FoodGroup[] {
  const byName = new Map<string, PantryItem[]>();
  for (const item of [...items].sort(byAge)) {
    const key = foodKey(item.name);
    byName.set(key, [...(byName.get(key) ?? []), item]);
  }
  const earliest = (food: FoodGroup) => food.batches.reduce((min, batch) => (batch.expiresAt < min ? batch.expiresAt : min), food.batches[0].expiresAt);
  return [...byName].map(([key, batches]) => consolidate(key, batches)).sort(
    (a, b) => earliest(a).localeCompare(earliest(b)) || a.name.localeCompare(b.name),
  );
}

// Groups the user owns, then groups they only belong to. Falls back to the first group when the
// requested one is not visible to the user. Items are filtered here before they are grouped.
export async function loadPantryPage(user: User, query: PantryQuery): Promise<PantryPage> {
  const lists = await listGroups(user);
  const group = selectGroup(lists, query.groupId);
  if (!group) {
    return {
      ...lists,
      isOwner: false,
      filter: { types: [], allergens: [] },
      allergens: [],
      totalCount: 0,
      foods: [],
      selectedFoods: [],
      selectedItems: [],
    };
  }
  const selectedIds = new Set(query.itemIds ?? []);
  const selectedKeys = new Set(query.food ?? []);

  const today = localToday();
  const allItems: PantryItem[] = (await foodItemsGet(group.id)).map((row) => ({
    ...row,
    expiry: expiryStatus(row.expiresAt, today),
  }));
  // Allergens are listed only when a food in this group has them.
  const allergens = [...new Set(allItems.flatMap((item) => item.allergens))].sort();
  // Only types and allergens that exist in the query count. Any ticked type may match, and any
  // ticked allergen may match. A food must match the types and the allergens that are ticked.
  const types = FOOD_TYPES.filter((type) => (query.types ?? []).includes(type));
  const chosenAllergens = allergens.filter((name) => (query.allergens ?? []).includes(name));
  const items = allItems.filter(
    (item) =>
      (types.length === 0 || types.includes(item.foodType)) &&
      (chosenAllergens.length === 0 || chosenAllergens.some((name) => item.allergens.includes(name))),
  );
  const allFoods = groupFoods(allItems);
  const selectedFoods = allFoods.filter((food) => selectedKeys.has(food.key));
  const [only] = selectedFoods;

  return {
    owned: lists.owned,
    joined: lists.joined,
    group,
    isOwner: lists.owned.some((g) => g.id === group.id),
    filter: { types, allergens: chosenAllergens },
    allergens,
    totalCount: allItems.length,
    foods: groupFoods(items),
    selectedFoods,
    selectedItems: allItems.filter((item) => selectedIds.has(item.id)),
    stockSuggestion:
      selectedFoods.length === 1
        ? {
            name: only.name,
            // Batches are sorted oldest first, so the last one is the most recent.
            foodType: only.batches[only.batches.length - 1].foodType,
            unit: only.batches[only.batches.length - 1].unit,
            expiresAt: suggestedExpiry(only.batches, today),
          }
        : undefined,
  };
}

// Entries are split on commas, trimmed, lowercased, and de-duplicated.
function parseWordList(text: string, label: string): string[] {
  const entries = text
    .split(",")
    .map((entry) => entry.trim().toLowerCase().replace(/\s+/g, " "))
    .filter((entry) => entry !== "");
  for (const entry of entries) {
    if (!WORD_ENTRY_REGEX.test(entry)) {
      throw new PantryError(listEntryInvalid(label));
    }
  }
  return [...new Set(entries)];
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseAmount(input: string): string {
  const amount = input.trim();
  if (!AMOUNT_REGEX.test(amount) || Number(amount) <= 0) {
    throw new PantryError(ENTER_AMOUNT);
  }
  return amount;
}

export function parseFoodForm(input: FoodFormInput): FoodValues {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name) {
    throw new PantryError(ENTER_FOOD_NAME);
  }
  if (name.length > MAX_FOOD_NAME_LENGTH) {
    throw new PantryError(foodNameTooLong(MAX_FOOD_NAME_LENGTH));
  }
  if (!FOOD_NAME_REGEX.test(name)) {
    throw new PantryError(FOOD_NAME_FORMAT);
  }
  const foodType = FOOD_TYPES.find((type) => type === input.foodType);
  if (!foodType) {
    throw new PantryError(CHOOSE_FOOD_TYPE);
  }
  const unit = AMOUNT_UNITS.find((value) => value === input.unit);
  if (!unit) {
    throw new PantryError(CHOOSE_UNIT);
  }
  const expiresAt = input.expiresAt.trim();
  if (!isIsoDate(expiresAt)) {
    throw new PantryError(ENTER_EXPIRY_DATE);
  }
  const notes = input.notes.trim();
  if (notes.length > MAX_NOTES_LENGTH) {
    throw new PantryError(notesTooLong(MAX_NOTES_LENGTH));
  }
  return {
    name,
    foodType,
    amount: parseAmount(input.amount),
    unit,
    expiresAt,
    allergens: parseWordList(input.allergens, "Allergens"),
    dietaryInfo: parseWordList(input.dietaryInfo, "Dietary info"),
    notes: notes === "" ? null : notes,
  };
}

// Any owner or member of a group may stock and consume its food.
async function requireMember(user: User, groupId: string): Promise<void> {
  const { owned, joined } = await listGroups(user);
  if (![...owned, ...joined].some((group) => group.id === groupId)) {
    throw new PantryError(GROUP_NOT_FOUND);
  }
}

// Only the group owner may edit or remove food items.
async function requireOwner(user: User, groupId: string): Promise<void> {
  const { owned, joined } = await listGroups(user);
  if (owned.some((group) => group.id === groupId)) {
    return;
  }
  if (joined.some((group) => group.id === groupId)) {
    throw new PantryError(OWNER_ONLY_FOOD);
  }
  throw new PantryError(GROUP_NOT_FOUND);
}

// Looks the item up inside the group, so an item id from another group is never acted on.
async function itemIn(groupId: string, itemId: string): Promise<PantryItem> {
  const item = (await foodItemsGet(groupId)).find((row) => row.id === itemId);
  if (!item) {
    throw new PantryError(FOOD_ITEM_GONE);
  }
  return { ...item, expiry: expiryStatus(item.expiresAt, localToday()) };
}

// Looks up a barcode for the stock form. Only group members may use it. Nothing is saved.
export async function lookupForStock(user: User, groupId: string, barcode: string, enabled: boolean): Promise<ProductInfo> {
  await requireMember(user, groupId);
  const code = parseBarcode(barcode);
  if (!code) {
    throw new PantryError(BARCODE_INVALID);
  }
  if (!enabled) {
    throw new PantryError(PRODUCT_LOOKUP_OFF);
  }
  return await lookupProduct(code);
}

// Fills the blank stock fields from a product. Anything the user already typed is kept.
export function prefillFromProduct(product: ProductInfo, input: FoodFormInput): FoodFormInput {
  const amount = productAmount(product.quantity);
  return {
    ...input,
    name: input.name || product.name,
    foodType: input.foodType || productFoodType(product.categories) || "",
    amount: input.amount || amount.amount,
    unit: input.unit || amount.unit,
    allergens: input.allergens || product.allergens.join(", "),
    barcode: product.barcode,
  };
}

export async function stockItem(user: User, groupId: string, input: FoodFormInput): Promise<void> {
  await requireMember(user, groupId);
  const values = parseFoodForm(input);
  await newFoodItem({ groupId, ...values, barcode: parseBarcode(input.barcode) });
}

export async function changeItemDetails(
  user: User,
  groupId: string,
  itemId: string,
  input: FoodFormInput,
): Promise<void> {
  await requireOwner(user, groupId);
  const values = parseFoodForm(input);
  await itemIn(groupId, itemId);
  const updated = await setFoodItem(groupId, itemId, values);
  if (updated.length === 0) {
    throw new PantryError(FOOD_ITEM_GONE);
  }
}

// What a batch keeps after a take, in the batch's own unit. Anything that rounds to nothing is
// used up, so the batch is removed.
function leftoverText(leftBase: number, unit: AmountUnit): string {
  if (leftBase <= EPSILON) {
    return "0.00";
  }
  const text = formatAmount(fromBase(leftBase, unit));
  return Number(text) <= 0 ? "0.00" : text;
}

// The batch fields the consume plan needs.
type PantryBatch = { id: string; amount: string; unit: AmountUnit; createdAt: Date };

// Takes wantedBase from the batches in order, oldest first. Batches that run out are emptied and
// the rest comes from the next batch. The caller has already checked that the batches hold enough.
function planConsumption(batches: PantryBatch[], wantedBase: number): ConsumeStep[] {
  let remaining = wantedBase;
  const steps: ConsumeStep[] = [];
  for (const batch of batches) {
    if (remaining <= EPSILON) {
      break;
    }
    const haveBase = toBase(Number(batch.amount), batch.unit);
    const takeBase = Math.min(haveBase, remaining);
    steps.push({ id: batch.id, was: batch.amount, left: leftoverText(haveBase - takeBase, batch.unit) });
    remaining -= takeBase;
  }
  return steps;
}

// Removes duplicates and rejects selections that are empty or too large.
function uniqueIds(itemIds: string[]): string[] {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) {
    throw new PantryError(SELECT_AT_LEAST_ONE_FOOD_ITEM);
  }
  if (ids.length > MAX_SELECTED_ITEMS) {
    throw new PantryError(tooManyFoodItems(MAX_SELECTED_ITEMS));
  }
  return ids;
}

// The rows for the given ids, in selection order. A missing id means the list is stale.
function pickRows<T extends { id: string }>(rows: T[], itemIds: string[]): T[] {
  return uniqueIds(itemIds).map((id) => {
    const row = rows.find((candidate) => candidate.id === id);
    if (!row) {
      throw new PantryError(SELECTED_ITEMS_GONE);
    }
    return row;
  });
}

// Consumes an amount, in the unit the user chose, of one food. Every batch of that food in a unit
// of the same kind counts, oldest first, so one request can span several batches and units. If the
// group does not hold enough, nothing is consumed.
export async function consumeFood(
  user: User,
  groupId: string,
  foodKeyInput: string,
  amountInput: string,
  unitInput: string,
): Promise<void> {
  await requireMember(user, groupId);
  const wanted = parseAmount(amountInput);
  const unit = AMOUNT_UNITS.find((value) => value === unitInput);
  if (!unit) {
    throw new PantryError(CHOOSE_CONSUME_UNIT);
  }

  const batches = (await foodItemsGet(groupId))
    .filter((row) => foodKey(row.name) === foodKeyInput)
    .sort(byAge);
  if (batches.length === 0) {
    throw new PantryError(FOOD_NOT_IN_PANTRY);
  }
  const name = batches[0].name;
  const pool = batches.filter((batch) => canConvert(batch.unit, unit));
  if (pool.length === 0) {
    const stored = [...new Set(batches.map((batch) => batch.unit))].join(", ");
    throw new PantryError(cannotConsumeAs(name, stored, unit));
  }

  const totalBase = sumBase(pool);
  const wantedBase = toBase(Number(wanted), unit);
  if (wantedBase > totalBase + EPSILON) {
    throw new PantryError(notEnoughFood(name, formatAmount(fromBase(totalBase, unit)), unit, wanted));
  }

  const steps = planConsumption(pool, wantedBase);
  const applied = await applyConsumption(groupId, steps);
  if (!applied) {
    throw new PantryError(FOOD_CHANGED);
  }
}

// Loads the items for the removal confirmation. Nothing is changed here.
export async function loadRemovals(user: User, groupId: string, itemIds: string[]): Promise<PantryItem[]> {
  await requireOwner(user, groupId);
  const rows = pickRows(await foodItemsGet(groupId), itemIds);
  const today = localToday();
  return rows.map((row) => ({ ...row, expiry: expiryStatus(row.expiresAt, today) }));
}

// Removes the selected batches entirely. Used for food that spoiled or was wasted. All or nothing.
export async function removeItems(user: User, groupId: string, itemIds: string[]): Promise<void> {
  await requireOwner(user, groupId);
  const ids = uniqueIds(itemIds);
  pickRows(await foodItemsGet(groupId), ids);
  const removed = await removeFoodItems(groupId, ids);
  if (!removed) {
    throw new PantryError(SELECTED_ITEMS_GONE);
  }
}

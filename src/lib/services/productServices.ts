import { BARCODE_INVALID, PantryError, PRODUCT_LOOKUP_FAILED, PRODUCT_NOT_FOUND } from "../../errors.js";
import { productCacheGet, productCacheSet } from "../db/queries/productcache.js";
import { MAX_FOOD_NAME_LENGTH } from "../limits.js";

// Open Food Facts product lookup. The server makes the request; browsers never contact it.
const LOOKUP_URL = "https://world.openfoodfacts.org/api/v2/product/";
const LOOKUP_FIELDS = "product_name,quantity,categories_tags,allergens_tags";
const LOOKUP_TIMEOUT_MS = 5_000;
const USER_AGENT = "KitchenWarden/1.0 (local kitchen inventory; https://github.com/kramdan/KitchenWarden)";

// EAN-8, UPC-A, EAN-13, and GTIN-14.
const BARCODE_LENGTHS = [8, 12, 13, 14];
// Characters outside the food name rule (see FOOD_NAME_REGEX in pantryServices.ts).
const DISALLOWED_NAME_CHARACTERS = /[^A-Za-z0-9 '&,.()%+\/-]/g;
const MAX_QUANTITY_LENGTH = 40;
const MAX_CATEGORIES = 20;
const MAX_ALLERGENS = 20;
const ALLERGEN_WORD = /^[a-z]+( [a-z]+)*$/;

export type ProductInfo = {
  barcode: string;
  name: string;
  quantity: string | null;
  categories: string[];
  allergens: string[];
};

type LookupBody = {
  status?: number;
  product?: {
    product_name?: unknown;
    quantity?: unknown;
    categories_tags?: unknown;
    allergens_tags?: unknown;
  };
};

// Checks the digits and the GS1 check digit (weights 3 and 1, counted from the right).
// Returns null for an empty entry, so the barcode stays optional on the stock form.
export function parseBarcode(input: string | undefined): string | null {
  const barcode = (input ?? "").trim();
  if (barcode === "") {
    return null;
  }
  if (!/^\d+$/.test(barcode) || !BARCODE_LENGTHS.includes(barcode.length)) {
    throw new PantryError(BARCODE_INVALID);
  }
  const body = barcode.slice(0, -1);
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const digit = Number(body[body.length - 1 - i]);
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  const check = (10 - (sum % 10)) % 10;
  if (check !== Number(barcode[barcode.length - 1])) {
    throw new PantryError(BARCODE_INVALID);
  }
  return barcode;
}

// Makes a product name fit the food name rule: accents are dropped and other characters become spaces.
export function productFoodName(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(DISALLOWED_NAME_CHARACTERS, " ")
    .replace(/\s+/g, " ")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, MAX_FOOD_NAME_LENGTH)
    .trim();
}

// Unit names a product quantity can use, with the factor to the stored unit.
// Fluid ounces are converted to millilitres; centilitres to millilitres.
const UNITS: Array<{ names: string[]; unit: string; factor: number }> = [
  { names: ["g", "gr", "gram", "grams"], unit: "g", factor: 1 },
  { names: ["kg", "kilo", "kilos", "kilogram", "kilograms"], unit: "kg", factor: 1 },
  { names: ["ml", "milliliter", "milliliters", "millilitre", "millilitres"], unit: "ml", factor: 1 },
  { names: ["cl", "centiliter", "centiliters", "centilitre", "centilitres"], unit: "ml", factor: 10 },
  { names: ["l", "liter", "liters", "litre", "litres"], unit: "l", factor: 1 },
  { names: ["fl oz", "floz"], unit: "ml", factor: 29.5735 },
  { names: ["oz", "ounce", "ounces"], unit: "oz", factor: 1 },
  { names: ["lb", "lbs", "pound", "pounds"], unit: "lb", factor: 1 },
  { names: ["cup", "cups"], unit: "cup", factor: 1 },
  { names: ["tbsp", "tablespoon", "tablespoons"], unit: "tbsp", factor: 1 },
  { names: ["tsp", "teaspoon", "teaspoons"], unit: "tsp", factor: 1 },
];

// Reads a quantity such as "325 g", "340g", "3 x 45g", or "12". Anything without a known unit
// is counted, and so is a missing quantity (one item).
export function productAmount(quantity: string | null): { amount: string; unit: string } {
  const text = (quantity ?? "").trim().toLowerCase();
  let packs = 1;
  let body = text;
  const pack = text.match(/^(\d+)\s*x\s*(.+)$/);
  if (pack) {
    packs = Number(pack[1]);
    body = pack[2];
  }
  const single = body.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
  if (!single) {
    return { amount: "1", unit: "count" };
  }
  const size = Number(single[1].replace(",", "."));
  const word = single[2].match(/^(fl\.?\s*oz|[a-z]+)/);
  const name = word ? word[1].replace(/\./g, "").replace(/\s+/g, " ").trim() : "";
  const entry = UNITS.find((candidate) => candidate.names.includes(name));
  const total = entry ? Math.round(size * packs * entry.factor * 100) / 100 : Math.round(size * packs * 100) / 100;
  if (!(total > 0)) {
    return { amount: "1", unit: "count" };
  }
  return entry ? { amount: String(total), unit: entry.unit } : { amount: String(total), unit: "count" };
}

// Each food type with the category words that mean it. A category is checked against every type in this order.
const TYPE_WORDS: Array<{ type: string; words: string[] }> = [
  { type: "nut_seed", words: ["nut", "nuts", "peanut", "peanuts", "almond", "cashew", "pecan", "walnut", "pistachio", "hazelnut", "seed", "seeds"] },
  { type: "legume", words: ["legume", "bean", "lentil", "pulse", "chickpea", "pea"] },
  { type: "grain", words: ["cereal", "bread", "pasta", "rice", "flour", "oat", "grain", "noodle"] },
  { type: "fruit", words: ["fruit", "berry", "apple", "banana", "orange", "grape", "lemon", "lime", "mango", "peach", "pear"] },
  { type: "vegetable", words: ["vegetable", "veggie"] },
  { type: "protein", words: ["meat", "fish", "seafood", "egg", "poultry", "chicken", "beef", "pork", "tofu"] },
  // Snack comes before sweet, so a category such as "sweet-snacks" is a snack.
  { type: "snack", words: ["snack", "chip", "crisp", "cracker", "popcorn", "pretzel", "bar"] },
  { type: "beverage", words: ["beverage", "drink", "juice", "soda", "tea", "coffee"] },
  { type: "sweet", words: ["sweet", "candy", "chocolate", "sugar", "syrup", "honey", "dessert", "confectionery"] },
  { type: "condiment", words: ["condiment", "sauce", "ketchup", "mustard", "dressing", "mayonnaise", "jam", "jelly", "vinegar"] },
  { type: "herb_spice", words: ["herb", "spice", "seasoning"] },
  { type: "dairy", words: ["dairy", "milk", "cheese", "yogurt", "yoghurt", "butter", "cream", "kefir"] },
];

// Matches a category word by its singular or plural form, so "eggs" and "egg" both count.
function wordMatches(word: string, words: string[]): boolean {
  return words.includes(word) || words.includes(word.replace(/es$/, "")) || words.includes(word.replace(/s$/, ""));
}

// The food type a single category names, or null when none of the words match.
function categoryType(category: string): string | null {
  const words = category.toLowerCase().split(/[-\s]+/);
  for (const { type, words: typeWords } of TYPE_WORDS) {
    if (words.some((word) => wordMatches(word, typeWords))) {
      return type;
    }
  }
  return null;
}

// Broad parent categories that carry a food-type word (such as "beverages" in
// plant-based-foods-and-beverages). They do not vote.
const BROAD_CATEGORIES = new Set([
  "plant-based-foods-and-beverages",
  "legumes-and-their-products",
  "nuts-and-their-products",
  "sweet-spreads",
]);

// Every category votes for the food type it names. The type with the most votes wins. A tie goes to
// the type whose last vote comes later in the list, since Open Food Facts lists broad categories first.
// Nothing matching leaves the choice to the user.
export function productFoodType(categories: string[]): string | null {
  const votes = new Map<string, { count: number; last: number }>();
  categories.forEach((category, index) => {
    if (BROAD_CATEGORIES.has(category.toLowerCase())) {
      return;
    }
    const type = categoryType(category);
    if (type) {
      const vote = votes.get(type) ?? { count: 0, last: -1 };
      votes.set(type, { count: vote.count + 1, last: index });
    }
  });
  let best: string | null = null;
  let bestVote = { count: 0, last: -1 };
  for (const [type, vote] of votes) {
    if (vote.count > bestVote.count || (vote.count === bestVote.count && vote.last > bestVote.last)) {
      best = type;
      bestVote = vote;
    }
  }
  return best;
}

// Allergen tags such as "en:peanuts" become plain words, such as "peanuts". Entries that do not fit the form are dropped.
export function productAllergens(tags: string[]): string[] {
  const words = tags
    .map((tag) => tag.replace(/^[a-z]{2}:/, "").replace(/-/g, " ").trim().toLowerCase())
    .filter((word) => ALLERGEN_WORD.test(word));
  return [...new Set(words)].slice(0, MAX_ALLERGENS);
}

// Returns the product for a validated barcode. A cached product is used without a network call.
// Only products that were found are cached, so a miss is retried on the next lookup.
export async function lookupProduct(barcode: string): Promise<ProductInfo> {
  const cached = await productCacheGet(barcode);
  if (cached) {
    return { barcode, name: cached.name, quantity: cached.quantity, categories: cached.categories, allergens: cached.allergens };
  }

  let response: Response;
  try {
    response = await fetch(`${LOOKUP_URL}${barcode}.json?fields=${LOOKUP_FIELDS}`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
  } catch {
    throw new PantryError(PRODUCT_LOOKUP_FAILED);
  }
  if (response.status === 404) {
    throw new PantryError(PRODUCT_NOT_FOUND);
  }
  if (!response.ok) {
    throw new PantryError(PRODUCT_LOOKUP_FAILED);
  }

  const body = (await response.json().catch(() => null)) as LookupBody | null;
  if (!body || body.status !== 1 || !body.product) {
    throw new PantryError(PRODUCT_NOT_FOUND);
  }
  const name = typeof body.product.product_name === "string" ? productFoodName(body.product.product_name) : "";
  if (name === "") {
    throw new PantryError(PRODUCT_NOT_FOUND);
  }
  const quantity =
    typeof body.product.quantity === "string" && body.product.quantity.trim() !== ""
      ? body.product.quantity.trim().slice(0, MAX_QUANTITY_LENGTH)
      : null;
  const categories = Array.isArray(body.product.categories_tags)
    ? body.product.categories_tags
        .filter((tag): tag is string => typeof tag === "string")
        .map((tag) => tag.replace(/^[a-z]{2}:/, ""))
        .slice(0, MAX_CATEGORIES)
    : [];
  const allergens = Array.isArray(body.product.allergens_tags)
    ? productAllergens(body.product.allergens_tags.filter((tag): tag is string => typeof tag === "string"))
    : [];

  await productCacheSet({ barcode, name, quantity, categories, allergens });
  return { barcode, name, quantity, categories, allergens };
}

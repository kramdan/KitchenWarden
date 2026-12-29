import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Group, User } from "../src/lib/db/schema.js";
import type { FoodFormInput } from "../src/lib/services/pantryServices.js";
import type { ProductInfo } from "../src/lib/services/productServices.js";

type CachedProduct = {
  barcode: string;
  name: string;
  quantity: string | null;
  categories: string[];
  allergens: string[];
};

// The pantry service loads the database query modules, so each one is stubbed. No test reaches a database.
const productCacheGet = mock.fn(async (_barcode: string): Promise<CachedProduct | undefined> => undefined);
const productCacheSet = mock.fn(async (_values: CachedProduct) => undefined);
const applyConsumption = mock.fn(async (_groupId: string, _steps: unknown[]) => true);
const foodItemsGet = mock.fn(async (_groupId: string) => [] as unknown[]);
const newFoodItem = mock.fn(async (_values: unknown) => {});
const removeFoodItems = mock.fn(async (_groupId: string, _ids: string[]) => true);
const setFoodItem = mock.fn(async (_groupId: string, _itemId: string, _values: unknown) => [] as unknown[]);

mock.module("../src/lib/db/queries/productcache.js", { exports: { productCacheGet, productCacheSet } });
mock.module("../src/lib/db/queries/consumefooditem.js", { exports: { applyConsumption } });
mock.module("../src/lib/db/queries/fooditemsget.js", { exports: { foodItemsGet } });
mock.module("../src/lib/db/queries/newfooditem.js", { exports: { newFoodItem } });
mock.module("../src/lib/db/queries/removefooditem.js", { exports: { removeFoodItems } });
mock.module("../src/lib/db/queries/setfooditem.js", { exports: { setFoodItem } });

// requireMember reads the user's groups through listGroups. The state below sets who belongs to what.
const state: { owned: Group[]; joined: Group[] } = { owned: [], joined: [] };
const listGroups = mock.fn(async (_user: User) => ({ owned: state.owned, joined: state.joined }));
const selectGroup = mock.fn((_lists: unknown, _groupId: string | undefined) => undefined as Group | undefined);

mock.module("../src/lib/services/groupServices.js", { exports: { listGroups, selectGroup } });

const { lookupForStock, parseFoodForm, prefillFromProduct } = await import("../src/lib/services/pantryServices.js");
const { BARCODE_INVALID, FOOD_NAME_FORMAT, GROUP_NOT_FOUND, PantryError, PRODUCT_LOOKUP_OFF } = await import(
  "../src/errors.js"
);

const USER_ID = "11111111-1111-4111-8111-111111111111";
const GROUP_ID = "66666666-6666-4666-8666-666666666666";
const BARCODE = "3327272107259";
const USER = { id: USER_ID } as unknown as User;
const GROUP = { id: GROUP_ID, name: "Kitchen", userId: USER_ID, isPrimary: true } as unknown as Group;

// Matches a PantryError with the given user-facing message.
function pantryError(message: string) {
  return (err: unknown) => err instanceof PantryError && err.message === message;
}

// The global fetch is replaced for every test, so a network call is counted and can be asserted against.
const realFetch = globalThis.fetch;
const fetchMock = mock.fn(async (_input: unknown, _init?: unknown): Promise<Response> => {
  throw new Error("fetch was called unexpectedly");
});

beforeEach(() => {
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mock.resetCalls();
  productCacheGet.mock.resetCalls();
  listGroups.mock.resetCalls();
  state.owned = [GROUP];
  state.joined = [];
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const VALID_FORM: FoodFormInput = {
  name: "Apple",
  foodType: "fruit",
  amount: "2",
  unit: "count",
  expiresAt: "2027-01-15",
  allergens: "",
  dietaryInfo: "",
  notes: "",
};

describe("parseFoodForm name rule", () => {
  it("accepts letters, digits, spaces, and the allowed punctuation", () => {
    const name = "Chef's Mac & Cheese (Box), 50% + 1/2-cup.";
    assert.equal(parseFoodForm({ ...VALID_FORM, name }).name, name);
  });

  it("rejects a name that starts with punctuation", () => {
    assert.throws(() => parseFoodForm({ ...VALID_FORM, name: "(Organic) Oats" }), pantryError(FOOD_NAME_FORMAT));
  });

  it("rejects a character outside the allowed set", () => {
    assert.throws(() => parseFoodForm({ ...VALID_FORM, name: "Jam#1" }), pantryError(FOOD_NAME_FORMAT));
  });
});

describe("prefillFromProduct", () => {
  const PRODUCT: ProductInfo = {
    barcode: BARCODE,
    name: "Apple Crisps",
    quantity: "340 g",
    categories: ["fruits", "apples"],
    allergens: ["peanuts", "milk"],
  };
  const BLANK_FORM: FoodFormInput = {
    name: "",
    foodType: "",
    amount: "",
    unit: "",
    expiresAt: "",
    allergens: "",
    dietaryInfo: "",
    notes: "",
    barcode: "",
  };

  it("fills the blank fields from the product", () => {
    assert.deepEqual(prefillFromProduct(PRODUCT, BLANK_FORM), {
      ...BLANK_FORM,
      name: "Apple Crisps",
      foodType: "fruit",
      amount: "340",
      unit: "g",
      allergens: "peanuts, milk",
      barcode: BARCODE,
    });
  });

  it("keeps the fields the user already typed", () => {
    const typed: FoodFormInput = { ...BLANK_FORM, name: "My apples", foodType: "snack", amount: "2", unit: "kg", allergens: "dairy" };
    const filled = prefillFromProduct(PRODUCT, typed);

    assert.equal(filled.name, "My apples");
    assert.equal(filled.foodType, "snack");
    assert.equal(filled.amount, "2");
    assert.equal(filled.unit, "kg");
    assert.equal(filled.allergens, "dairy");
  });

  it("counts one item when the product has no quantity", () => {
    const filled = prefillFromProduct({ ...PRODUCT, quantity: null }, BLANK_FORM);

    assert.equal(filled.amount, "1");
    assert.equal(filled.unit, "count");
  });
});

describe("lookupForStock", () => {
  it("rejects a user who is not a member of the group", async () => {
    state.owned = [];
    state.joined = [];
    await assert.rejects(lookupForStock(USER, GROUP_ID, BARCODE, true), pantryError(GROUP_NOT_FOUND));
  });

  it("rejects a barcode that is not valid", async () => {
    await assert.rejects(lookupForStock(USER, GROUP_ID, "123", true), pantryError(BARCODE_INVALID));
  });

  it("rejects an empty barcode", async () => {
    await assert.rejects(lookupForStock(USER, GROUP_ID, "", true), pantryError(BARCODE_INVALID));
  });

  it("throws PRODUCT_LOOKUP_OFF before any fetch when lookup is disabled", async () => {
    await assert.rejects(lookupForStock(USER, GROUP_ID, BARCODE, false), pantryError(PRODUCT_LOOKUP_OFF));
    assert.equal(fetchMock.mock.callCount(), 0);
    assert.equal(productCacheGet.mock.callCount(), 0);
  });

  it("looks up the product when lookup is enabled", async () => {
    productCacheGet.mock.mockImplementationOnce(async () => ({
      barcode: BARCODE,
      name: "Apple Crisps",
      quantity: "340 g",
      categories: ["fruits"],
      allergens: ["peanuts"],
    }));

    const product = await lookupForStock(USER, GROUP_ID, BARCODE, true);

    assert.deepEqual(product, {
      barcode: BARCODE,
      name: "Apple Crisps",
      quantity: "340 g",
      categories: ["fruits"],
      allergens: ["peanuts"],
    });
    assert.deepEqual(productCacheGet.mock.calls[0].arguments, [BARCODE]);
  });
});

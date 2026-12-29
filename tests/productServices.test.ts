import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";

type CachedProduct = {
  barcode: string;
  name: string;
  quantity: string | null;
  categories: string[];
  allergens: string[];
};

// Stand-ins for the product cache table. A test queues a cached row with mockImplementationOnce.
const productCacheGet = mock.fn(async (_barcode: string): Promise<CachedProduct | undefined> => undefined);
const productCacheSet = mock.fn(async (_values: CachedProduct) => undefined);

mock.module("../src/lib/db/queries/productcache.js", { exports: { productCacheGet, productCacheSet } });

const { lookupProduct, parseBarcode, productAllergens, productAmount, productFoodName, productFoodType } = await import(
  "../src/lib/services/productServices.js"
);
const { BARCODE_INVALID, PantryError, PRODUCT_LOOKUP_FAILED, PRODUCT_NOT_FOUND } = await import("../src/errors.js");
const { MAX_FOOD_NAME_LENGTH } = await import("../src/lib/limits.js");

const BARCODE = "3327272107259";

// Matches a PantryError with the given user-facing message.
function pantryError(message: string) {
  return (err: unknown) => err instanceof PantryError && err.message === message;
}

// The global fetch is replaced for every test, so a stray network call is counted and fails the test.
const realFetch = globalThis.fetch;
const fetchMock = mock.fn(async (_input: unknown, _init?: unknown): Promise<Response> => {
  throw new Error("fetch was called unexpectedly");
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mock.resetCalls();
  productCacheGet.mock.resetCalls();
  productCacheSet.mock.resetCalls();
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("parseBarcode", () => {
  it("returns null for an empty or missing entry", () => {
    assert.equal(parseBarcode(""), null);
    assert.equal(parseBarcode(undefined), null);
  });

  it("accepts 8, 12, 13, and 14 digit codes with a correct check digit", () => {
    // EAN-8, UPC-A, the four EAN-13 samples, and GTIN-14.
    for (const code of [
      "96385074",
      "036000291452",
      "3327272107259",
      "5202535177010",
      "3608580124047",
      "5060088700099",
      "10012345678902",
    ]) {
      assert.equal(parseBarcode(code), code);
    }
  });

  it("rejects a code with a wrong check digit", () => {
    assert.throws(() => parseBarcode("3327272107250"), pantryError(BARCODE_INVALID));
  });

  it("rejects a code whose length is not 8, 12, 13, or 14", () => {
    assert.throws(() => parseBarcode("1234567890"), pantryError(BARCODE_INVALID));
  });

  it("rejects a code with non-digit characters", () => {
    assert.throws(() => parseBarcode("33272721072A9"), pantryError(BARCODE_INVALID));
  });
});

describe("productFoodName", () => {
  it("removes accents", () => {
    assert.equal(productFoodName("Cacahuète"), "Cacahuete");
  });

  it("turns disallowed characters into spaces", () => {
    assert.equal(productFoodName("Jam#1*Spread"), "Jam 1 Spread");
  });

  it("collapses runs of spaces", () => {
    assert.equal(productFoodName("Baby    Carrots"), "Baby Carrots");
  });

  it("strips leading characters that are not letters or digits", () => {
    assert.equal(productFoodName("%% Organic Oats"), "Organic Oats");
  });

  it("keeps at most MAX_FOOD_NAME_LENGTH characters", () => {
    assert.equal(productFoodName("a".repeat(80)), "a".repeat(MAX_FOOD_NAME_LENGTH));
  });
});

describe("productAmount", () => {
  it("reads the amount and gram unit, with or without a space", () => {
    assert.deepEqual(productAmount("325 g"), { amount: "325", unit: "g" });
    assert.deepEqual(productAmount("340g"), { amount: "340", unit: "g" });
    assert.deepEqual(productAmount("454 g"), { amount: "454", unit: "g" });
  });

  it("multiplies the pack count by the size of each pack", () => {
    assert.deepEqual(productAmount("3 x 45g"), { amount: "135", unit: "g" });
  });

  it("counts a quantity that has no unit", () => {
    assert.deepEqual(productAmount("12"), { amount: "12", unit: "count" });
  });

  it("counts one item when the quantity is missing", () => {
    assert.deepEqual(productAmount(""), { amount: "1", unit: "count" });
    assert.deepEqual(productAmount(null), { amount: "1", unit: "count" });
  });

  it("lower-cases the unit", () => {
    assert.deepEqual(productAmount("1 L"), { amount: "1", unit: "l" });
  });

  it("converts fluid ounces to millilitres", () => {
    assert.deepEqual(productAmount("12 fl oz"), { amount: "354.88", unit: "ml" });
  });

  it("converts centilitres to millilitres", () => {
    assert.deepEqual(productAmount("10 cl"), { amount: "100", unit: "ml" });
  });

  it("counts a quantity whose unit is not known", () => {
    assert.deepEqual(productAmount("3 pieces"), { amount: "3", unit: "count" });
  });
});

describe("productFoodType", () => {
  it("chooses the type with the most votes for a protein bar", () => {
    const categories = [
      "plant-based-foods-and-beverages",
      "plant-based-foods",
      "snacks",
      "sweet-snacks",
      "nuts-and-their-products",
      "bars",
      "nut-bars",
      "protein-bars",
      "peanut-bars",
      "date bars",
    ];
    assert.equal(productFoodType(categories), "snack");
  });

  it("chooses nut_seed for a peanut butter with many nut categories", () => {
    const categories = [
      "plant-based-foods-and-beverages",
      "plant-based-foods",
      "legumes-and-their-products",
      "spreads",
      "nuts-and-their-products",
      "plant-based-spreads",
      "nuts",
      "oilseed-purees",
      "legume-butters",
      "peanut-butters",
      "nut-butters",
      "creamy-peanut-butters",
    ];
    assert.equal(productFoodType(categories), "nut_seed");
  });

  it("gives a tie to the type whose vote comes later in the list", () => {
    assert.equal(productFoodType(["fruit", "dairy"]), "dairy");
  });

  it("returns null for an empty list", () => {
    assert.equal(productFoodType([]), null);
  });

  it("returns null when no category names a food type", () => {
    assert.equal(productFoodType(["plant-based-foods", "spreads"]), null);
  });
});

describe("productAllergens", () => {
  it("turns an allergen tag into a plain word", () => {
    assert.deepEqual(productAllergens(["en:peanuts"]), ["peanuts"]);
  });

  it("turns hyphens into spaces", () => {
    assert.deepEqual(productAllergens(["en:milk-products"]), ["milk products"]);
  });

  it("removes duplicates", () => {
    assert.deepEqual(productAllergens(["en:peanuts", "en:milk", "en:peanuts"]), ["peanuts", "milk"]);
  });

  it("drops entries that are not lowercase letters and single spaces", () => {
    assert.deepEqual(productAllergens(["en:peanuts", "en:e410", "en:milk2"]), ["peanuts"]);
  });

  it("keeps at most 20 entries", () => {
    const tags = Array.from({ length: 25 }, (_, i) => `en:allergen${String.fromCharCode(97 + i)}`);
    assert.deepEqual(productAllergens(tags), tags.slice(0, 20).map((tag) => tag.slice(3)));
  });
});

describe("lookupProduct", () => {
  const FOUND_BODY = {
    status: 1,
    product: {
      product_name: "Cacahuète Crunch",
      quantity: "340 g",
      categories_tags: ["en:snacks", "en:nut-bars"],
      allergens_tags: ["en:peanuts"],
    },
  };

  it("returns the cached product without calling the network", async () => {
    productCacheGet.mock.mockImplementationOnce(async () => ({
      barcode: BARCODE,
      name: "Oat Milk",
      quantity: "1 l",
      categories: ["beverages"],
      allergens: [],
    }));

    const product = await lookupProduct(BARCODE);

    assert.deepEqual(product, {
      barcode: BARCODE,
      name: "Oat Milk",
      quantity: "1 l",
      categories: ["beverages"],
      allergens: [],
    });
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  it("throws PRODUCT_NOT_FOUND when the server answers 404", async () => {
    fetchMock.mock.mockImplementationOnce(async () => new Response("", { status: 404 }));
    await assert.rejects(lookupProduct(BARCODE), pantryError(PRODUCT_NOT_FOUND));
  });

  it("throws PRODUCT_LOOKUP_FAILED for another error status", async () => {
    fetchMock.mock.mockImplementationOnce(async () => new Response("", { status: 500 }));
    await assert.rejects(lookupProduct(BARCODE), pantryError(PRODUCT_LOOKUP_FAILED));
  });

  it("throws PRODUCT_LOOKUP_FAILED when the request itself fails", async () => {
    fetchMock.mock.mockImplementationOnce(async () => {
      throw new TypeError("fetch failed");
    });
    await assert.rejects(lookupProduct(BARCODE), pantryError(PRODUCT_LOOKUP_FAILED));
  });

  it("throws PRODUCT_NOT_FOUND when the body status is not 1", async () => {
    fetchMock.mock.mockImplementationOnce(async () => jsonResponse({ status: 0, status_verbose: "product not found" }));
    await assert.rejects(lookupProduct(BARCODE), pantryError(PRODUCT_NOT_FOUND));
  });

  it("throws PRODUCT_NOT_FOUND when the product has an empty name", async () => {
    fetchMock.mock.mockImplementationOnce(async () => jsonResponse({ status: 1, product: { product_name: "" } }));
    await assert.rejects(lookupProduct(BARCODE), pantryError(PRODUCT_NOT_FOUND));
  });

  it("maps a found product and caches it", async () => {
    fetchMock.mock.mockImplementationOnce(async () => jsonResponse(FOUND_BODY));

    const product = await lookupProduct(BARCODE);

    const expected = {
      barcode: BARCODE,
      name: "Cacahuete Crunch",
      quantity: "340 g",
      categories: ["snacks", "nut-bars"],
      allergens: ["peanuts"],
    };
    assert.deepEqual(product, expected);
    assert.equal(productCacheSet.mock.callCount(), 1);
    assert.deepEqual(productCacheSet.mock.calls[0].arguments[0], expected);
  });

  it("asks the Open Food Facts v2 host with a User-Agent header", async () => {
    fetchMock.mock.mockImplementationOnce(async () => jsonResponse(FOUND_BODY));

    await lookupProduct(BARCODE);

    const [url, init] = fetchMock.mock.calls[0].arguments as unknown as [string, RequestInit];
    assert.match(url, /^https:\/\/world\.openfoodfacts\.org\/api\/v2\/product\/3327272107259\.json\?/);
    assert.match((init.headers as Record<string, string>)["User-Agent"], /^KitchenWarden\//);
  });
});

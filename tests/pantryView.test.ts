import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderStockPage, type StockPageInput } from "../src/views/pantry.js";

const GROUP_ID = "66666666-6666-4666-8666-666666666666";

const INPUT: StockPageInput = {
  csrfToken: "csrf-test",
  groupId: GROUP_ID,
  foodTypes: ["fruit"],
  units: ["g", "count"],
};

describe("stock page barcode row", () => {
  it("shows the camera scan button, the manual entry button, and the barcode input", () => {
    const html = renderStockPage(INPUT);
    assert.ok(html.includes("Scan with camera"));
    assert.ok(html.includes("Enter manually"));
    assert.ok(html.includes('id="barcode-input"'));
  });

  it("adds a hidden barcode lookup button that posts to /pantry/stock/lookup", () => {
    const html = renderStockPage(INPUT);
    const button = html.match(/<button[^>]*id="barcode-lookup"[^>]*>/)?.[0] ?? "";
    assert.ok(button.includes('formaction="/pantry/stock/lookup"'));
    assert.match(button, /\shidden[\s>]/);
  });

  it("places the barcode lookup button after Add food", () => {
    const html = renderStockPage(INPUT);
    assert.ok(html.indexOf(">Add food</button>") !== -1);
    assert.ok(html.indexOf(">Add food</button>") < html.indexOf('id="barcode-lookup"'));
  });

  it("limits the barcode input to 8, 12, 13, or 14 digits", () => {
    const html = renderStockPage(INPUT);
    const input = html.match(/<input[^>]*id="barcode-input"[^>]*>/)?.[0] ?? "";
    assert.ok(input.includes('pattern="[0-9]{8}|[0-9]{12,14}"'));
  });
});

describe("stock page scripts", () => {
  it("loads the scanner library and a versioned barcode-scan.js", () => {
    const html = renderStockPage(INPUT);
    assert.ok(html.includes('<script src="/assets/vendor/quagga2/quagga.min.js" defer></script>'));
    assert.match(html, /<script src="\/assets\/scripts\/barcode-scan\.js\?v=[0-9a-f]{12}" defer><\/script>/);
  });
});

describe("stock page product panel", () => {
  const PRODUCT = { name: "Apple Crisps", quantity: "340 g", categories: ["fruits", "nut-bars"] };

  it("shows the product name and quantity", () => {
    const html = renderStockPage({ ...INPUT, product: PRODUCT });
    assert.ok(html.includes("<h2>Apple Crisps</h2>"));
    assert.ok(html.includes("Quantity: 340 g"));
  });

  it("shows categories with hyphens replaced by spaces", () => {
    const html = renderStockPage({ ...INPUT, product: PRODUCT });
    assert.ok(html.includes("Categories: fruits, nut bars"));
  });

  it("notes that the product data comes from Open Food Facts", () => {
    const html = renderStockPage({ ...INPUT, product: PRODUCT });
    assert.ok(html.includes("Product data from Open Food Facts"));
  });

  it("escapes HTML in the product name", () => {
    const html = renderStockPage({ ...INPUT, product: { ...PRODUCT, name: "<b>Jam</b>" } });
    assert.ok(html.includes("&lt;b&gt;Jam&lt;/b&gt;"));
    assert.ok(!html.includes("<b>Jam</b>"));
  });
});

import { csrfField, errorLine, escapeHtml, noticeLine, renderPage, versionedAssetUrl } from "./layout.js";
import type { GroupLink } from "./group.js";
import { MAX_BARCODE_LENGTH, MAX_FOOD_NAME_LENGTH, MAX_NOTES_LENGTH } from "../lib/limits.js";

// The vendored scanner library is served at a fixed URL in dev and from dist/ in the build.
const SCANNER_JS = "/assets/vendor/quagga2/quagga.min.js";
const SCAN_JS = versionedAssetUrl("scripts/barcode-scan.js");

export type ExpiryView = { status: "expired" | "soon" | "fresh"; label: string };

export type FoodFormValues = {
  name: string;
  foodType: string;
  amount: string;
  unit: string;
  expiresAt: string;
  allergens: string;
  dietaryInfo: string;
  notes: string;
  barcode?: string;
};

export type PantryItemView = {
  id: string;
  name: string;
  foodType: string;
  amount: string;
  unit: string;
  expiresAt: string;
  allergens: string[];
  dietaryInfo: string[];
  notes: string | null;
  expiry: ExpiryView;
};

export type FoodTotalView = { unit: string; amount: string };

// One food on the list: its batches consolidated. The key identifies the food in links and forms.
export type PantryFoodView = {
  key: string;
  name: string;
  foodType: string;
  allergens: string[];
  dietaryInfo: string[];
  totals: FoodTotalView[];
  expiry: ExpiryView;
  expiringNow: FoodTotalView[];
  batches: PantryItemView[];
};

export type PantryFilter = { types: string[]; allergens: string[] };

// The fields the list page needs. Views never read the request, the database, or the session.
export type PantryPageInput = {
  csrfToken: string;
  cspNonce: string;
  owned: GroupLink[];
  joined: GroupLink[];
  selected?: GroupLink;
  isOwner: boolean;
  foodTypes: string[];
  nearExpiryDays: number;
  filter: PantryFilter;
  allergens: string[];
  totalCount: number;
  foods: PantryFoodView[];
  selectedFoods: PantryFoodView[];
  notice?: string;
  error?: string;
};

// The product found by a barcode lookup, as the stock page shows it.
export type StockProductView = {
  name: string;
  quantity: string | null;
  categories: string[];
};

// Each action has its own page. Every page links back to the list for the same group.
export type StockPageInput = {
  csrfToken: string;
  groupId: string;
  foodTypes: string[];
  units: string[];
  values?: Partial<FoodFormValues>;
  // Set when the values were filled in from the batches of this food.
  suggestedFrom?: string;
  error?: string;
  product?: StockProductView;
};

export type EditPageInput = {
  csrfToken: string;
  groupId: string;
  isOwner: boolean;
  foodTypes: string[];
  units: string[];
  food?: PantryFoodView;
  item?: PantryItemView;
  values?: Partial<FoodFormValues>;
  error?: string;
};

export type ConsumePageInput = {
  csrfToken: string;
  groupId: string;
  units: string[];
  food?: PantryFoodView;
  amount?: string;
  unit?: string;
  error?: string;
};

export type DeletePageInput = {
  csrfToken: string;
  groupId: string;
  isOwner: boolean;
  food?: PantryFoodView;
  error?: string;
};

export type RemoveConfirmInput = {
  csrfToken: string;
  groupId: string;
  items: PantryItemView[];
};

// Food types are stored with underscores, shown with spaces.
function readable(value: string): string {
  return value.replace(/_/g, " ");
}

// "2 kg", "3 count". Shown by the unit each total is kept in.
function amountText(total: FoodTotalView): string {
  return `${total.amount} ${total.unit}`;
}

// The expiry label reads as a clause after the amounts: "2 kg expires in 3 days".
function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

// A link to the list page for a group, optionally keeping the food selection.
function pantryPath(groupId: string, foods: string[] = []): string {
  const params = new URLSearchParams({ group: groupId });
  for (const key of foods) {
    params.append("food", key);
  }
  return `/pantry?${params.toString()}`;
}

function backLink(groupId: string): string {
  return `<p class="page-action"><a class="button-link" href="${escapeHtml(pantryPath(groupId))}">Back</a></p>`;
}

// Two small behaviours. Choosing a group loads it straight away. The selection buttons are greyed
// out until a food is checked. The server renders the same state on load, so the page is correct
// without this script (the group button is in a noscript fallback).
const PANTRY_SCRIPT = `(function () {
  var groupForm = document.getElementById("pantry-group-form");
  if (groupForm) {
    groupForm.querySelector('select[name="group"]').addEventListener("change", function () {
      groupForm.submit();
    });
  }
  var filterForm = document.getElementById("pantry-filter-form");
  if (filterForm) {
    var boxesOf = function (section) {
      return Array.prototype.slice.call(filterForm.querySelectorAll('input[name="' + section + '"]'));
    };
    // The All box is ticked when every option is ticked, and partly ticked when some are.
    ["type", "allergen"].forEach(function (section) {
      var all = filterForm.querySelector('input[data-all="' + section + '"]');
      if (!all) { return; }
      var boxes = boxesOf(section);
      var ticked = boxes.filter(function (box) { return box.checked; }).length;
      all.checked = boxes.length > 0 && ticked === boxes.length;
      all.indeterminate = ticked > 0 && ticked < boxes.length;
    });
    filterForm.addEventListener("change", function (event) {
      var section = event.target.getAttribute("data-all");
      if (section) {
        // First press clears every option if any is ticked. Otherwise it ticks them all.
        var boxes = boxesOf(section);
        var anyTicked = boxes.some(function (box) { return box.checked; });
        boxes.forEach(function (box) { box.checked = !anyTicked; });
      }
      filterForm.submit();
    });
  }
  var form = document.getElementById("pantry-selection");
  if (form) {
    var buttons = document.querySelectorAll("[data-needs-selection]");
    var sync = function () {
      var any = form.querySelector('input[name="food"]:checked') !== null;
      buttons.forEach(function (button) {
        button.disabled = !any || button.hasAttribute("data-locked");
      });
    };
    form.addEventListener("change", sync);
    sync();
  }
})();`;

export function renderPantryPage(input: PantryPageInput): string {
  return renderPage(
    "Pantry",
    `<div class="pantry-page">
    ${groupsPanel(input)}
    ${centrePanel(input)}
    ${actionsPanel(input)}
  </div>`,
    { csrfToken: input.csrfToken },
    { nonce: input.cspNonce, code: PANTRY_SCRIPT },
  );
}

// Left column: the group dropdown, then the food type and allergen filters.
function groupsPanel(input: PantryPageInput): string {
  const current = input.selected?.id;
  const options = (groups: GroupLink[]) =>
    groups
      .map(
        (group) =>
          `<option value="${escapeHtml(group.id)}"${group.id === current ? " selected" : ""}>${escapeHtml(group.name)}</option>`,
      )
      .join("");
  const groupOptions = [
    input.owned.length > 0 ? `<optgroup label="Owned by you">${options(input.owned)}</optgroup>` : "",
    input.joined.length > 0 ? `<optgroup label="Member of">${options(input.joined)}</optgroup>` : "",
  ].join("");

  // One checkbox per food type and allergen, in the same style as the food checkboxes. Ticked boxes
  // are sent with the filter form, which reloads the list as they change.
  const checkbox = (name: string, value: string, label: string, checked: boolean): string =>
    `<li><label class="pantry-select"><input type="checkbox" name="${name}" value="${escapeHtml(value)}"${checked ? " checked" : ""}> <span class="capitalize">${escapeHtml(label)}</span></label></li>`;
  // The All box has no name, so it is never sent: it only sets the boxes of its section.
  const allBox = (section: string, ticked: boolean): string =>
    `<li><label class="pantry-select"><input type="checkbox" data-all="${section}"${ticked ? " checked" : ""}> <span>All</span></label></li>`;
  const allTypesTicked = input.filter.types.length === input.foodTypes.length;
  const allAllergensTicked = input.allergens.length > 0 && input.filter.allergens.length === input.allergens.length;
  const typeBoxes =
    allBox("type", allTypesTicked) +
    input.foodTypes
      .map((type) => checkbox("type", type, readable(type), input.filter.types.includes(type)))
      .join("");
  const allergenBlock =
    input.allergens.length === 0
      ? `<p class="subtitle">No allergens in food.</p>`
      : `<ul class="pantry-filters">${allBox("allergen", allAllergensTicked)}${input.allergens
          .map((allergen) => checkbox("allergen", allergen, allergen, input.filter.allergens.includes(allergen)))
          .join("")}</ul>`;

  return `<section class="card pantry-side" aria-labelledby="pantry-group-heading">
      <h2 id="pantry-group-heading">Group</h2>
      <form id="pantry-group-form" method="get" action="/pantry">
        <label class="field">
          Group
          <select name="group">${groupOptions}</select>
        </label>
        <noscript><button class="button" type="submit">Show pantry</button></noscript>
      </form>
      <form id="pantry-filter-form" method="get" action="/pantry">
        <input type="hidden" name="group" value="${escapeHtml(input.selected?.id ?? "")}">
        <h3>Food type</h3>
        <ul class="pantry-filters">${typeBoxes}</ul>
        <h3>Allergens</h3>
        ${allergenBlock}
        <noscript><button class="button" type="submit">Apply filters</button></noscript>
      </form>
    </section>`;
}

// Centre column: the group title, then its foods. The checkboxes and the right-hand buttons share
// one GET form, so the checked foods travel with whichever action is pressed.
function centrePanel(input: PantryPageInput): string {
  if (!input.selected) {
    return `<section class="pantry-center">
      <p class="eyebrow">Pantry</p>
      <h1>No group yet</h1>
      <p class="subtitle">You are not in any group.</p>
    </section>`;
  }

  const notice = noticeLine(input.notice);
  const error = errorLine(input.error);
  const summary =
    input.totalCount === 0
      ? "Empty"
      : `Showing ${input.foods.length} ${input.foods.length === 1 ? "food" : "foods"}`;

  return `<section class="pantry-center">
      <p class="eyebrow">Pantry</p>
      <h1 class="pantry-title">${escapeHtml(input.selected.name)}</h1>
      ${notice}
      ${error}
      <p class="subtitle">${escapeHtml(summary)}</p>
      <form id="pantry-selection" method="get" action="/pantry">
        <input type="hidden" name="group" value="${escapeHtml(input.selected.id)}">
        ${foodList(input)}
      </form>
    </section>`;
}

function foodList(input: PantryPageInput): string {
  if (input.totalCount === 0) {
    return "";
  }
  if (input.foods.length === 0) {
    return `<p class="subtitle">No food items match these filters.</p>`;
  }
  return `<ul class="pantry-items">${input.foods.map((food) => foodRow(input, food)).join("")}</ul>`;
}

function foodRow(input: PantryPageInput, food: PantryFoodView): string {
  const checked = input.selectedFoods.some((selected) => selected.key === food.key);
  const badge =
    food.expiry.status === "expired"
      ? `<span class="expiry-badge expired">Expired</span>`
      : food.expiry.status === "soon"
        ? `<span class="expiry-badge soon">Expiring soon</span>`
        : "";
  // Only foods with a batch that is soon or expired get the expiry line.
  const expiryLine =
    food.expiry.status === "fresh"
      ? ""
      : `<p class="expiry-line"><strong>${escapeHtml(food.expiringNow.map(amountText).join(", "))}</strong> ${escapeHtml(lowerFirst(food.expiry.label))}</p>`;
  const allergens =
    food.allergens.length > 0
      ? `<p class="note">Allergens: <span class="capitalize">${escapeHtml(food.allergens.join(", "))}</span></p>`
      : "";
  const dietary =
    food.dietaryInfo.length > 0
      ? `<p class="note">Dietary: <span class="capitalize">${escapeHtml(food.dietaryInfo.join(", "))}</span></p>`
      : "";
  const count = food.batches.length;
  return `<li class="pantry-item expiry-${food.expiry.status}${checked ? " current" : ""}">
          <div class="pantry-item-head">
            <label class="pantry-select">
              <input type="checkbox" name="food" value="${escapeHtml(food.key)}"${checked ? " checked" : ""}>
              Select
            </label>
            <h2>${escapeHtml(food.name)}</h2>
            ${badge}
          </div>
          <p><span class="capitalize">${escapeHtml(readable(food.foodType))}</span> · ${escapeHtml(food.totals.map(amountText).join(" · "))}</p>
          ${expiryLine}
          ${allergens}
          ${dietary}
          <details class="pantry-batches">
            <summary>${count} ${count === 1 ? "batch" : "batches"}</summary>
            <ul>${food.batches.map(batchRow).join("")}</ul>
          </details>
        </li>`;
}

function batchRow(batch: PantryItemView): string {
  const notes = batch.notes ? `<p class="note">${escapeHtml(batch.notes)}</p>` : "";
  return `<li class="pantry-batch">
              ${escapeHtml(batch.amount)} ${escapeHtml(batch.unit)} · ${escapeHtml(batch.expiry.label)} (${escapeHtml(batch.expiresAt)})
              ${notes}
            </li>`;
}

// The values of one batch, for the change-details form.
function valuesOf(item: PantryItemView): FoodFormValues {
  return {
    name: item.name,
    foodType: item.foodType,
    amount: item.amount,
    unit: item.unit,
    expiresAt: item.expiresAt,
    allergens: item.allergens.join(", "),
    dietaryInfo: item.dietaryInfo.join(", "),
    notes: item.notes ?? "",
  };
}

// Right column: one button per action. Stock is a plain link. Change details, Consume, and Delete
// submit the checked foods to their own pages. Change details and Delete are owner-only.
function actionsPanel(input: PantryPageInput): string {
  if (!input.selected) {
    return `<section class="pantry-actions"><p class="subtitle">No group selected.</p></section>`;
  }

  const names = input.selectedFoods.map((food) => food.name);
  const selectedNote =
    names.length === 0
      ? `<p class="note">Check one or more foods in the list.</p>`
      : `<p class="note">Selected: <strong>${escapeHtml(names.join(", "))}</strong></p>`;
  // Every selection button is greyed out until a food is checked. Change details and Delete are
  // also owner-only, so members get a permanently disabled button with data-locked.
  const noneLock = input.selectedFoods.length === 0 ? " disabled" : "";
  const ownerLock = input.isOwner ? noneLock : " data-locked disabled";
  const ownerNote = input.isOwner
    ? ""
    : `<p class="note">Only the group owner can change or remove food. Members can stock and consume.</p>`;

  return `<section class="pantry-actions">
      ${selectedNote}
      <article class="card">
        <h2>Stock</h2>
        <button class="button" type="submit" form="pantry-selection" formaction="/pantry/stock">Stock</button>
      </article>
      <article class="card">
        <h2>Change details</h2>
        ${ownerNote}
        <button class="button" type="submit" form="pantry-selection" formaction="/pantry/edit" data-needs-selection${ownerLock}>Change details</button>
      </article>
      <article class="card">
        <h2>Consume</h2>
        <button class="button" type="submit" form="pantry-selection" formaction="/pantry/consume" data-needs-selection${noneLock}>Consume</button>
      </article>
      <article class="card">
        <h2>Delete</h2>
        ${ownerNote}
        <button class="button danger" type="submit" form="pantry-selection" formaction="/pantry/delete" data-needs-selection${ownerLock}>Delete</button>
      </article>
    </section>`;
}

// The shared food fields for the stock and change-details forms.
function foodFields(foodTypes: string[], units: string[], values: Partial<FoodFormValues> = {}): string {
  const v: FoodFormValues = {
    name: "",
    foodType: "",
    amount: "",
    unit: "",
    expiresAt: "",
    allergens: "",
    dietaryInfo: "",
    notes: "",
    ...values,
  };
  const typeOptions = [
    `<option value=""${v.foodType ? "" : " selected"}>Choose a type</option>`,
    ...foodTypes.map(
      (type) => `<option value="${escapeHtml(type)}"${type === v.foodType ? " selected" : ""}>${escapeHtml(readable(type))}</option>`,
    ),
  ].join("");
  const unitOptions = [
    `<option value=""${v.unit ? "" : " selected"}>Choose a unit</option>`,
    ...units.map(
      (unit) => `<option value="${escapeHtml(unit)}"${unit === v.unit ? " selected" : ""}>${escapeHtml(unit)}</option>`,
    ),
  ].join("");

  return `<label class="field">
              Food name
              <input type="text" name="name" value="${escapeHtml(v.name)}" maxlength="${MAX_FOOD_NAME_LENGTH}" pattern="[A-Za-z0-9][A-Za-z0-9 '&amp;,.\(\)%+\/\-]*" required>
            </label>
            <label class="field">
              Food type
              <select name="food_type" required>${typeOptions}</select>
            </label>
            <label class="field">
              Amount
              <input type="number" name="amount" value="${escapeHtml(v.amount)}" min="0.01" max="99999999.99" step="0.01" required>
            </label>
            <label class="field">
              Unit
              <select name="unit" required>${unitOptions}</select>
            </label>
            <label class="field">
              Expires on
              <input type="date" name="expires_at" value="${escapeHtml(v.expiresAt)}" required>
            </label>
            <label class="field">
              Allergens (comma separated)
              <input type="text" name="allergens" value="${escapeHtml(v.allergens)}" placeholder="e.g. peanuts, dairy" maxlength="200">
            </label>
            <label class="field">
              Dietary info (comma separated)
              <input type="text" name="dietary_info" value="${escapeHtml(v.dietaryInfo)}" maxlength="200">
            </label>
            <label class="field">
              Notes
              <textarea name="notes" rows="3" maxlength="${MAX_NOTES_LENGTH}">${escapeHtml(v.notes)}</textarea>
            </label>`;
}

// The barcode entry. The lookup button fills the food fields; the scan button uses the camera.
// The camera button and the manual entry. "Enter manually" opens the field with the stock page script;
// without the script the field stays visible. Enter in the field runs the lookup (see renderStockPage).
function barcodeFields(barcode: string | undefined): string {
  return `<div class="barcode-row">
              <button class="button" type="button" id="scan-barcode">Scan with camera</button>
              <button class="button" type="button" id="enter-barcode" hidden>Enter manually</button>
              <label class="field" id="barcode-field">
                Barcode (optional)
                <input type="text" id="barcode-input" name="barcode" value="${escapeHtml(barcode ?? "")}" inputmode="numeric" maxlength="${MAX_BARCODE_LENGTH}" pattern="[0-9]{8}|[0-9]{12,14}" placeholder="8, 12, 13, or 14 digits">
              </label>
            </div>
            <div id="scan-panel" hidden></div>`;
}

// The product a lookup found. Its details are filled into the form below.
function productPanel(product: StockProductView | undefined): string {
  if (!product) {
    return "";
  }
  const categories = product.categories.map((tag) => tag.replace(/-/g, " ")).join(", ");
  return `<div class="card product-info">
              <h2>${escapeHtml(product.name)}</h2>
              ${product.quantity ? `<p>Quantity: ${escapeHtml(product.quantity)}</p>` : ""}
              ${categories ? `<p>Categories: ${escapeHtml(categories)}</p>` : ""}
              <p class="note">Product data from Open Food Facts. Check the details before adding.</p>
            </div>`;
}

// Stock page: add a new batch of food.
export function renderStockPage(input: StockPageInput): string {
  return renderPage(
    "Stock",
    `<p class="eyebrow">Pantry</p>
  <h1>Stock</h1>
  <p class="subtitle">Add food to the pantry</p>
  ${input.suggestedFrom ? `<p class="note">Filled in from the batches of ${escapeHtml(input.suggestedFrom)}. Check the details before adding.</p>` : ""}
  ${errorLine(input.error)}
  <article class="card">
    <form method="post" action="/pantry/stock">
      ${csrfField(input.csrfToken)}
      <input type="hidden" name="group_id" value="${escapeHtml(input.groupId)}">
      <fieldset>
        ${productPanel(input.product)}
        ${barcodeFields(input.values?.barcode)}
        ${foodFields(input.foodTypes, input.units, input.values)}
        <button class="button" type="submit">Add food</button>
        <button type="submit" id="barcode-lookup" formaction="/pantry/stock/lookup" formnovalidate hidden>Look up barcode</button>
      </fieldset>
    </form>
  </article>
  <script src="${SCANNER_JS}" defer></script>
  <script src="${SCAN_JS}" defer></script>
  ${backLink(input.groupId)}`,
    { csrfToken: input.csrfToken },
  );
}

// Change-details page. Lists the food's batches; choosing one opens its edit form. Owner only.
export function renderEditPage(input: EditPageInput): string {
  const body = (() => {
    if (!input.isOwner) {
      return `<p class="note">Only the group owner can change food details.</p>`;
    }
    if (input.item) {
      return `<h2>${escapeHtml(input.item.name)}</h2>
      <form method="post" action="/pantry/details">
        ${csrfField(input.csrfToken)}
        <input type="hidden" name="group_id" value="${escapeHtml(input.groupId)}">
        <input type="hidden" name="item_id" value="${escapeHtml(input.item.id)}">
        <fieldset>
          ${foodFields(input.foodTypes, input.units, input.values ?? valuesOf(input.item))}
          <button class="button" type="submit">Save changes</button>
        </fieldset>
      </form>`;
    }
    if (!input.food) {
      return `<p class="subtitle">Check one food on the pantry page first.</p>`;
    }
    {
      const rows = input.food.batches
        .map(
          (batch) => `<li>
                ${escapeHtml(batch.amount)} ${escapeHtml(batch.unit)} · ${escapeHtml(batch.expiry.label)} (${escapeHtml(batch.expiresAt)})
                <a class="button-link" href="/pantry/edit?${escapeHtml(new URLSearchParams({ group: input.groupId, item: batch.id }).toString())}">Change this batch</a>
              </li>`,
        )
        .join("");
      return `<h2>${escapeHtml(input.food.name)}</h2>
      <p class="subtitle">Choose the batch to change.</p>
      <ul class="confirm-list">${rows}</ul>`;
    }
  })();

  return renderPage(
    "Change details",
    `<p class="eyebrow">Pantry</p>
  <h1>Change details</h1>
  ${errorLine(input.error)}
  <article class="card">
    ${body}
  </article>
  ${backLink(input.groupId)}`,
    { csrfToken: input.csrfToken },
  );
}

// Consume page: an amount, in a unit of the user's choice, taken from every batch of the food.
export function renderConsumePage(input: ConsumePageInput): string {
  const food = input.food;
  const body = !food
    ? `<p class="subtitle">Check one food on the pantry page first.</p>`
    : `<p class="subtitle">Takes from every batch of this food, oldest first. Weight and volume convert to each other. Count only converts to count.</p>
      <p>Stored: <strong>${escapeHtml(food.totals.map(amountText).join(" · "))}</strong></p>
      <form method="post" action="/pantry/consume">
        ${csrfField(input.csrfToken)}
        <input type="hidden" name="group_id" value="${escapeHtml(input.groupId)}">
        <input type="hidden" name="food" value="${escapeHtml(food.key)}">
        <fieldset>
          <label class="field">
            Amount
            <input type="number" name="amount" min="0.01" max="99999999.99" step="0.01" value="${escapeHtml(input.amount ?? "")}" required>
          </label>
          <label class="field">
            Consume as
            <select name="unit" required>${[
              `<option value=""${input.unit ? "" : " selected"}>Choose a unit</option>`,
              ...input.units.map(
                (unit) => `<option value="${escapeHtml(unit)}"${unit === input.unit ? " selected" : ""}>${escapeHtml(unit)}</option>`,
              ),
            ].join("")}</select>
          </label>
          <button class="button" type="submit">Consume</button>
        </fieldset>
      </form>`;
  const title = food ? `Consume ${food.name}` : "Consume";

  return renderPage(
    "Consume",
    `<p class="eyebrow">Pantry</p>
  <h1>${escapeHtml(title)}</h1>
  ${errorLine(input.error)}
  <article class="card">
    ${body}
  </article>
  ${backLink(input.groupId)}`,
    { csrfToken: input.csrfToken },
  );
}

// Delete page: pick the batches to delete, then review them on the confirmation page. Owner only.
export function renderDeletePage(input: DeletePageInput): string {
  const food = input.food;
  const body = !input.isOwner
    ? `<p class="note">Only the group owner can remove food.</p>`
    : !food
      ? `<p class="subtitle">Check one food on the pantry page first.</p>`
      : `<p class="subtitle">Completely remove selected item(s).</p>
      <form method="post" action="/pantry/delete">
        ${csrfField(input.csrfToken)}
        <input type="hidden" name="group_id" value="${escapeHtml(input.groupId)}">
        <input type="hidden" name="food" value="${escapeHtml(food.key)}">
        <ul class="confirm-list">${food.batches
          .map(
            (batch) => `<li>
              <label class="pantry-select">
                <input type="checkbox" name="item_id" value="${escapeHtml(batch.id)}">
                ${escapeHtml(batch.amount)} ${escapeHtml(batch.unit)} · ${escapeHtml(batch.expiry.label)} (${escapeHtml(batch.expiresAt)})
              </label>
            </li>`,
          )
          .join("")}</ul>
        <button class="button danger" type="submit">Confirm</button>
      </form>`;

  return renderPage(
    "Delete food",
    `<p class="eyebrow">Pantry</p>
  <h1>${food ? `Delete ${escapeHtml(food.name)}` : "Delete food"}</h1>
  ${errorLine(input.error)}
  <article class="card">
    ${body}
  </article>
  ${backLink(input.groupId)}`,
    { csrfToken: input.csrfToken },
  );
}

// The confirmation step for Delete. It names every selected batch and changes nothing by itself.
export function renderRemoveConfirmPage(input: RemoveConfirmInput): string {
  const items = input.items;
  const heading = items.length === 1 ? `Delete ${escapeHtml(items[0].name)}?` : `Delete ${items.length} food items?`;
  const list = items
    .map(
      (item) => `<li>
        <strong>${escapeHtml(item.name)}</strong>, ${escapeHtml(item.amount)} ${escapeHtml(item.unit)},
        ${escapeHtml(item.expiry.label)} (${escapeHtml(item.expiresAt)})
        <input type="hidden" name="item_id" value="${escapeHtml(item.id)}">
      </li>`,
    )
    .join("");
  return renderPage(
    "Delete food",
    `<p class="eyebrow">Pantry</p>
  <h1>${heading}</h1>
  <article class="card">
    <p>This deletes the food from the pantry.</p>
    <form method="post" action="/pantry/delete/confirm">
      ${csrfField(input.csrfToken)}
      <input type="hidden" name="group_id" value="${escapeHtml(input.groupId)}">
      <ul class="confirm-list">${list}</ul>
      <button class="button danger" type="submit">Delete</button>
      <a class="button-link" href="${escapeHtml(pantryPath(input.groupId))}">Cancel</a>
    </form>
  </article>`,
    { csrfToken: input.csrfToken },
  );
}

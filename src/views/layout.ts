import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");
const AESTHETICS_DIR = join(dirname(fileURLToPath(import.meta.url)), "aesthetics");

// The URL carries a hash of the file contents, so a changed stylesheet gets a new URL
// and browsers do not keep serving the old one. Read once at startup; a missing file
// stops the app at startup rather than failing on the first page.
export function versionedAssetUrl(file: string, mount: "assets" | "aesthetics" = "assets"): string {
  const dir = mount === "assets" ? ASSETS_DIR : AESTHETICS_DIR;
  const hash = createHash("sha256")
    .update(readFileSync(join(dir, file)))
    .digest("hex")
    .slice(0, 12);
  return `/${mount === "assets" ? "assets" : "assets/aesthetics"}/${file}?v=${hash}`;
}

const RESET_CSS_URL = versionedAssetUrl("styles/reset.css");
const STYLES_CSS_URL = versionedAssetUrl("styles/styles.css");

// Menu data for a signed-in user. Pages rendered without it show only the brand.
export type SignedInNav = { csrfToken: string };

// Login and register share this script. Its id attributes on the password fields are required.
export const CONFIRM_PASSWORD_JS = versionedAssetUrl("confirm-password.js", "aesthetics");

// Hidden CSRF field. Every POST form carries one.
export function csrfField(token: string): string {
  return `<input type="hidden" name="csrf_token" value="${escapeHtml(token)}">`;
}

// Error and status lines above a form or page. Empty when there is nothing to show.
export function errorLine(error: string | undefined): string {
  return error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : "";
}

export function noticeLine(notice: string | undefined): string {
  return notice ? `<p class="note" role="status">${escapeHtml(notice)}</p>` : "";
}

function renderHeader(nav?: SignedInNav): string {
  const brand = '<a class="brand-link" href="/">KitchenWarden</a>';
  if (!nav) {
    return `<nav class="page-nav" aria-label="Primary">${brand}</nav>`;
  }
  return `<nav class="page-nav" aria-label="Primary">${brand}
      <details class="menu">
        <summary class="menu-toggle" aria-label="Menu">&#9776;</summary>
        <div class="menu-panel">
          <a href="/account">Account</a>
          <a href="/pantry">Pantry</a>
          <a href="/recipe">Recipes</a>
          <a href="/group">Group</a>
          <form method="post" action="/auth/logout">
            ${csrfField(nav.csrfToken)}
            <button class="menu-item" type="submit">Sign out</button>
          </form>
        </div>
      </details>
    </nav>`;
}

// An inline script for one page. The nonce must match the one the CSP header carries (app.ts).
export type PageScript = { nonce: string; code: string };

export function renderPage(title: string, body: string, nav?: SignedInNav, script?: PageScript): string {
  const documentTitle =
    title === "Kitchen Warden" ? title : `${title} - Kitchen Warden`;
  const scriptTag = script ? `<script nonce="${escapeHtml(script.nonce)}">${script.code}</script>` : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(documentTitle)}</title>
    <link rel="stylesheet" href="${RESET_CSS_URL}">
    <link rel="stylesheet" href="${STYLES_CSS_URL}">
  </head>
  <body>
    ${renderHeader(nav)}
    <main>
      ${body}
    </main>
    ${scriptTag}
  </body>
</html>`;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function renderAccountLink(displayName: string): string {
  return `<a href="/account">Hello, ${escapeHtml(displayName)}</a>`;
}

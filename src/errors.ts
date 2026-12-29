import type { ErrorRequestHandler, RequestHandler, Response } from "express";
import multer from "multer";
import { escapeHtml, renderPage } from "./views/layout.js";
import { logEvent } from "./logger.js";
import { siteNav } from "./lib/auth/nav.js";

// Rule violations. A message is written to be shown to the user as-is.
export class PantryError extends Error {}
export class GroupError extends Error {}
export class AccountError extends Error {}

// Runs one change. Success redirects, so a browser refresh does not repeat it. A rule violation
// (an error of ErrorClass) re-renders the page with a 400 and the message. Anything else is rethrown.
export async function attemptChange(
  res: Response,
  ErrorClass: new (message?: string) => Error,
  change: () => Promise<void>,
  redirectTo: string,
  rerender: (message: string) => string | Promise<string>,
): Promise<void> {
  try {
    await change();
    res.redirect(redirectTo);
  } catch (error) {
    if (error instanceof ErrorClass) {
      res.status(400).type("html").send(await rerender(error.message));
      return;
    }
    throw error;
  }
}

// Messages shared by more than one service or route.
export const NAME_LETTERS_ONLY = "Names may only contain letters (a-z).";
export const GROUP_NOT_FOUND = "Group not found.";
export const PASSWORDS_DO_NOT_MATCH = "Passwords do not match.";
export const NEW_PASSWORDS_DO_NOT_MATCH = "New passwords do not match.";
// The same message for an unknown email and a wrong password, so neither can be told apart.
export const LOGIN_FAILED = "Email or password incorrect";
// Blocked messages say "later", not how long, so they do not reveal when the block ends.
export const LOGIN_BLOCKED = "Too many failed attempts. Try again later.";
export const REGISTER_BLOCKED = "Too many sign-up attempts. Try again later.";

// Pantry messages.
export const ENTER_AMOUNT = "Enter an amount greater than zero, with at most two decimal places.";
export const ENTER_FOOD_NAME = "Enter a food name.";
export const FOOD_NAME_FORMAT = "Food names may use letters, digits, spaces, and the punctuation ' & , . ( ) % + / -.";
export const BARCODE_INVALID = "Enter a valid barcode: 8, 12, 13, or 14 digits with a correct check digit.";
export const PRODUCT_LOOKUP_OFF = "Barcode lookup is turned off on this server.";
export const PRODUCT_NOT_FOUND = "No product was found for that barcode. Enter the details by hand.";
export const PRODUCT_LOOKUP_FAILED = "The product lookup failed. Try again, or enter the details by hand.";
export const CHOOSE_FOOD_TYPE = "Choose a food type.";
export const CHOOSE_UNIT = "Choose a unit.";
export const ENTER_EXPIRY_DATE = "Enter a valid expiry date.";
export const OWNER_ONLY_FOOD = "Only the group owner can change or remove food items.";
export const FOOD_ITEM_GONE = "That food item no longer exists. Reload the page and try again.";
export const SELECT_AT_LEAST_ONE_FOOD_ITEM = "Select at least one food item first.";
export const SELECTED_ITEMS_GONE = "Some of the selected food items no longer exist. Reload the page and try again.";
export const CHOOSE_CONSUME_UNIT = "Choose the unit to consume in.";
export const FOOD_NOT_IN_PANTRY = "That food is no longer in the pantry. Reload the page and try again.";
export const FOOD_CHANGED = "This food changed while you were editing it. Reload the page and try again.";
export function listEntryInvalid(label: string): string {
  return `${label} may only use letters and spaces. Separate entries with commas.`;
}
export function foodNameTooLong(max: number): string {
  return `Food names can be at most ${max} characters.`;
}
export function notesTooLong(max: number): string {
  return `Notes can be at most ${max} characters.`;
}
export function tooManyFoodItems(max: number): string {
  return `Select at most ${max} food items at a time.`;
}
export function cannotConsumeAs(name: string, stored: string, unit: string): string {
  return `${name} is stored in ${stored}, so it cannot be consumed as ${unit}.`;
}
export function notEnoughFood(name: string, have: string, unit: string, wanted: string): string {
  return `Not enough ${name}: Have ${have} ${unit}, need: ${wanted} ${unit}`;
}

// Group messages.
export const GROUP_OWNER_ONLY = "Only the group owner can change this group.";
export const ENTER_GROUP_NAME = "Enter a group name.";
export const GROUP_NAME_CHARACTERS = "Group names may use letters, numbers, spaces, and these characters: ' \" # & ,";
export const GROUP_NAME_UNCHANGED = "Name matches the current name.";
export const ENTER_FIRST_AND_LAST_NAME = "Enter a first name and a last name.";
export const NOT_A_GROUP_MEMBER = "That user is not a member of this group.";
export const USER_NO_LONGER_EXISTS = "That user no longer exists.";
export const INITIAL_GROUP_NO_OWNER_CHANGE = "The initial group cannot change owner.";
export const CHOOSE_NEW_OWNER = "Choose a member of this group as the new owner.";
export const OWNER_NOT_CHANGED = "The owner could not be changed. Reload the page and try again.";
export const INITIAL_GROUP_NO_DELETE = "A user's initial group cannot be deleted.";
export const PRIMARY_GROUP_NO_MEMBERS = "The initial group belongs to its owner alone. It cannot have other members.";
export const CONFIRM_GROUP_NAME = "Type the group name exactly to confirm deletion.";
export function groupNameTooLong(max: number): string {
  return `Group names can be at most ${max} characters.`;
}
// One message for an unknown name and a name already in the group, so the lookup cannot tell
// which people are registered.
export const ADD_MEMBER_GENERIC = "Could not add that member. Check the name and try again.";
export const ADD_MEMBER_BLOCKED = "Too many attempts to add members. Try again later.";

// Account messages.
export const ENTER_FULL_NAME_SPACED = "Enter a first name and a last name, separated by a space.";
export const ENTER_YOUR_NAME = "Enter your first and last name.";
export const ENTER_VALID_EMAIL = "Enter a valid email address.";
export const EMAIL_IN_USE = "Email is already in use.";
export const PASSWORD_INCORRECT = "Current password is incorrect";
export const PASSWORD_BLOCKED = "Too many password attempts. Try again later.";
export const SET_PASSWORD_FIRST = "Set a password first";
export const NOT_A_VALID_EMAIL = "Not a valid email";
export const EMAIL_UNCHANGED = "Email already matches";
export const PHONE_UNCHANGED = "Phone number matches";
export const NOT_A_VALID_PHONE = "Not a valid phone number";
export const PHONE_IN_USE = "Phone number is already in use.";
export const SET_PASSWORD_BEFORE_DELETE = "Set a password before deleting this account.";
export function passwordLengthRule(min: number, max: number): string {
  return `Password does not meet the length requirements: ${min}-${max} char length`;
}
// Shown for a taken email or name, so a sign-up cannot reveal which one is registered.
export const REGISTRATION_FAILED = "Could not create an account with these details. Sign in if you already have one.";
export function emailTooLong(max: number): string {
  return `Email addresses can be at most ${max} characters.`;
}

export function chooseNewOwner(groupName: string): string {
  return `Choose a new owner for "${groupName}".`;
}

// The status page for an expected error: an HttpError, or a request body over the size limit.
function clientErrorOf(error: unknown): { status: number; title: string; message: string } | undefined {
  if (error instanceof HttpError) {
    return { status: error.status, title: error.title, message: error.message };
  }
  if (isContentTooLarge(error)) {
    return { status: 413, title: "Content Too Large", message: "The submitted request exceeds the allowed size." };
  }
  return undefined;
}

export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  const details = error instanceof Error ? error : new Error(String(error));

  const path = typeof req.path === "string" ? req.path : "unmatched route";
  const clientError = clientErrorOf(error);

  // Every error is logged: client errors as http_error, everything else as unhandled_error.
  if (clientError) {
    logEvent("http_error", { method: req.method, path, status: clientError.status, message: details.message });
  } else {
    logEvent("unhandled_error", { method: req.method, path, message: details.message, stack: details.stack });
    console.error(details);
  }

  if (res.headersSent) {
    next(error);
    return;
  }

  if (clientError) {
    sendErrorPage(res, clientError.status, clientError.title, clientError.message);
    return;
  }

  res
    .status(500)
    .type("html")
    .send(
      renderPage(
        "Application Error",
        `<p class="eyebrow">Error 500</p>
        <h1>Something went wrong</h1>
        <p class="subtitle">The request failed, please try again later</p>
        <article class="card">
        </article>`,
        siteNav(res.locals),
      ),
    );
};

function isContentTooLarge(error: unknown): boolean {
  if (error instanceof multer.MulterError) {
    return error.code === "LIMIT_FILE_SIZE";
  }
  if (!error || typeof error !== "object") {
    return false;
  }

  const candidate = error as { status?: unknown; statusCode?: unknown };
  return candidate.status === 413 || candidate.statusCode === 413;
}

export function sendErrorPage(
  response: Response,
  statusCode: number,
  title: string,
  message: string,
): void {
  response
    .status(statusCode)
    .type("html")
    .send(
      renderPage(
        title,
        `<p class="eyebrow">Error ${statusCode}</p>
        <h1>${escapeHtml(title)}</h1>
        <p class="subtitle">${escapeHtml(message)}</p>
        <p class="page-action"><a class="button-link" href="/">Return home</a></p>`,
        siteNav(response.locals),
      ),
    );
}

// Basic pages for client errors. Each status has a title and the message shown to the user.
const CLIENT_ERROR_PAGES = {
  400: { title: "Bad Request", message: "The request could not be understood. Check the form and try again." },
  401: { title: "Sign In Required", message: "Sign in to view this page." },
  403: { title: "Forbidden", message: "You do not have access to this page." },
  404: { title: "Page Not Found", message: "We couldn't find the page you requested" },
} as const;

export type ClientStatus = keyof typeof CLIENT_ERROR_PAGES;

// An error that renders one of the status pages. The title and message default to that page's.
export class HttpError extends Error {
  readonly status: ClientStatus;
  readonly title: string;

  constructor(status: ClientStatus, options: { title?: string; message?: string } = {}) {
    const page = CLIENT_ERROR_PAGES[status];
    super(options.message ?? page.message);
    this.status = status;
    this.title = options.title ?? page.title;
  }
}

// A form whose CSRF token no longer matches, usually because the page was open too long.
export function formExpired(): HttpError {
  return new HttpError(403, {
    title: "Request Not Accepted",
    message: "The form has expired. Reload the page and try again.",
  });
}

// The last handlers in createApp. An unmatched request becomes a 404, and every error ends in
// errorHandler: HttpError and oversized bodies get their status page, anything else the 500 page.
// They are mounted on the app, not inside a router: Express skips a router for errors (a router is
// not an error handler), so an error from an earlier route would never reach it.
export function createErrorHandlers(): Array<RequestHandler | ErrorRequestHandler> {
  const notFound: RequestHandler = (_req, _res, next) => {
    next(new HttpError(404));
  };
  return [notFound, errorHandler];
}

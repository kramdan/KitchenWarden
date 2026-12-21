import { beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { ErrorRequestHandler, Request, RequestHandler, Response } from "express";

// logger.ts appends to a file under data/. Stub it so no log file is written.
const logEvent = mock.fn((_eventName: string, _fields?: Record<string, unknown>) => {});
mock.module("../src/logger.js", { exports: { logEvent } });

const {
  ADD_MEMBER_BLOCKED,
  ADD_MEMBER_GENERIC,
  attemptChange,
  cannotConsumeAs,
  chooseNewOwner,
  createErrorHandlers,
  emailTooLong,
  ENTER_FOOD_NAME,
  errorHandler,
  foodNameTooLong,
  formExpired,
  GROUP_OWNER_ONLY,
  GroupError,
  groupNameTooLong,
  HttpError,
  listEntryInvalid,
  LOGIN_BLOCKED,
  notEnoughFood,
  notesTooLong,
  PASSWORD_BLOCKED,
  passwordLengthRule,
  PantryError,
  REGISTER_BLOCKED,
  REGISTRATION_FAILED,
  sendErrorPage,
  tooManyFoodItems,
} = await import("../src/errors.js");

type FakeResponse = {
  locals: Record<string, unknown>;
  headersSent: boolean;
  status(code: number): FakeResponse;
  type(contentType: string): FakeResponse;
  send(body: string): FakeResponse;
  redirect(location: string): FakeResponse;
};

type Sent = { status?: number; type?: string; body?: string; redirect?: string };

function fakeResponse(headersSent = false): { res: Response; sent: Sent } {
  const sent: Sent = {};
  const res: FakeResponse = {
    locals: {},
    headersSent,
    status(code) {
      sent.status = code;
      return res;
    },
    type(contentType) {
      sent.type = contentType;
      return res;
    },
    send(body) {
      sent.body = body;
      return res;
    },
    redirect(location) {
      sent.redirect = location;
      return res;
    },
  };
  return { res: res as unknown as Response, sent };
}

const request = { method: "GET", path: "/missing" } as unknown as Request;

beforeEach(() => {
  logEvent.mock.resetCalls();
});

describe("attemptChange", () => {
  it("runs the change and redirects when it succeeds", async () => {
    const { res, sent } = fakeResponse();
    const change = mock.fn(async () => {});
    const rerender = mock.fn((message: string) => `page: ${message}`);

    await attemptChange(res, PantryError, change, "/pantry", rerender);

    assert.equal(change.mock.callCount(), 1);
    assert.equal(sent.redirect, "/pantry");
    assert.equal(rerender.mock.callCount(), 0);
  });

  it("re-renders the page with a 400 when the change breaks a rule", async () => {
    const { res, sent } = fakeResponse();

    await attemptChange(
      res,
      PantryError,
      async () => {
        throw new PantryError(ENTER_FOOD_NAME);
      },
      "/pantry",
      (message) => `page: ${message}`,
    );

    assert.equal(sent.status, 400);
    assert.equal(sent.type, "html");
    assert.equal(sent.body, `page: ${ENTER_FOOD_NAME}`);
    assert.equal(sent.redirect, undefined);
  });

  it("rethrows a rule violation of a different class", async () => {
    const { res, sent } = fakeResponse();
    const failure = new GroupError(GROUP_OWNER_ONLY);

    await assert.rejects(
      attemptChange(
        res,
        PantryError,
        async () => {
          throw failure;
        },
        "/pantry",
        () => "page",
      ),
      failure,
    );

    assert.equal(sent.status, undefined);
    assert.equal(sent.redirect, undefined);
  });
});

describe("HttpError", () => {
  it("uses the status page's title and message when none are given", () => {
    const error = new HttpError(404);

    assert.equal(error.status, 404);
    assert.equal(error.title, "Page Not Found");
    assert.equal(error.message, "We couldn't find the page you requested");
  });

  it("uses the given title and message when they are provided", () => {
    const error = new HttpError(400, { title: "Custom Title", message: "Custom message." });

    assert.equal(error.status, 400);
    assert.equal(error.title, "Custom Title");
    assert.equal(error.message, "Custom message.");
  });
});

describe("formExpired", () => {
  it("returns a 403 HttpError telling the user to reload the form", () => {
    const error = formExpired();

    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 403);
    assert.equal(error.title, "Request Not Accepted");
    assert.equal(error.message, "The form has expired. Reload the page and try again.");
  });
});

describe("createErrorHandlers", () => {
  it("ends with the error handler", () => {
    const handlers = createErrorHandlers();

    assert.equal(handlers.length, 2);
    assert.equal(handlers[1], errorHandler);
  });

  it("passes a 404 HttpError to next for an unmatched request", () => {
    const [notFound] = createErrorHandlers() as [RequestHandler, ErrorRequestHandler];
    const next = mock.fn();

    notFound(request, {} as Response, next);

    const [error] = next.mock.calls[0].arguments as [unknown];
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 404);
  });
});

describe("errorHandler", () => {
  it("renders an HttpError on its own status page and logs it as http_error", () => {
    const { res, sent } = fakeResponse();

    errorHandler(new HttpError(403), request, res, mock.fn());

    assert.equal(sent.status, 403);
    assert.equal(sent.type, "html");
    assert.match(sent.body ?? "", /Forbidden/);
    assert.deepEqual(logEvent.mock.calls[0].arguments, [
      "http_error",
      { method: "GET", path: "/missing", status: 403, message: "You do not have access to this page." },
    ]);
  });

  it("renders a 500 page for any other error and logs it as unhandled_error", (t) => {
    t.mock.method(console, "error", () => {});
    const { res, sent } = fakeResponse();

    errorHandler(new Error("db exploded"), request, res, mock.fn());

    assert.equal(sent.status, 500);
    assert.match(sent.body ?? "", /Something went wrong/);
    const [eventName, fields] = logEvent.mock.calls[0].arguments as [string, Record<string, unknown>];
    assert.equal(eventName, "unhandled_error");
    assert.equal(fields.message, "db exploded");
  });

  it("maps an error with status 413 to a Content Too Large page", () => {
    const { res, sent } = fakeResponse();
    const tooLarge = Object.assign(new Error("request entity too large"), { status: 413 });

    errorHandler(tooLarge, request, res, mock.fn());

    assert.equal(sent.status, 413);
    assert.match(sent.body ?? "", /Content Too Large/);
  });

  it("hands the error to next without sending when the response has already started", (t) => {
    t.mock.method(console, "error", () => {});
    const { res, sent } = fakeResponse(true);
    const next = mock.fn();
    const failure = new Error("late failure");

    errorHandler(failure, request, res, next);

    assert.equal(next.mock.calls[0].arguments[0], failure);
    assert.equal(sent.body, undefined);
    assert.equal(sent.status, undefined);
  });
});

describe("sendErrorPage", () => {
  it("sends the given status and shows the status code on the page", () => {
    const { res, sent } = fakeResponse();

    sendErrorPage(res, 404, "Page Not Found", "Gone.");

    assert.equal(sent.status, 404);
    assert.equal(sent.type, "html");
    assert.match(sent.body ?? "", /<p class="eyebrow">Error 404<\/p>/);
  });

  it("escapes the title and message before rendering them", () => {
    const { res, sent } = fakeResponse();

    sendErrorPage(res, 400, "<script>x</script>", "a & b");

    assert.match(sent.body ?? "", /<h1>&lt;script&gt;x&lt;\/script&gt;<\/h1>/);
    assert.match(sent.body ?? "", /<p class="subtitle">a &amp; b<\/p>/);
  });
});

describe("message builders", () => {
  it("builds the not-enough-food message", () => {
    assert.equal(
      notEnoughFood("Rice", "2", "cup", "3"),
      "Not enough Rice: Have 2 cup, need: 3 cup",
    );
  });

  it("builds the cannot-consume-as message", () => {
    assert.equal(
      cannotConsumeAs("Milk", "carton", "cup"),
      "Milk is stored in carton, so it cannot be consumed as cup.",
    );
  });

  it("builds the list-entry message", () => {
    assert.equal(
      listEntryInvalid("Tags"),
      "Tags may only use letters and spaces. Separate entries with commas.",
    );
  });

  it("builds the food-name length message", () => {
    assert.equal(foodNameTooLong(40), "Food names can be at most 40 characters.");
  });

  it("builds the notes length message", () => {
    assert.equal(notesTooLong(200), "Notes can be at most 200 characters.");
  });

  it("builds the too-many-food-items message", () => {
    assert.equal(tooManyFoodItems(10), "Select at most 10 food items at a time.");
  });

  it("builds the group-name length message", () => {
    assert.equal(groupNameTooLong(30), "Group names can be at most 30 characters.");
  });

  it("builds the email length message", () => {
    assert.equal(emailTooLong(128), "Email addresses can be at most 128 characters.");
  });

  it("builds the password length message", () => {
    assert.equal(
      passwordLengthRule(8, 64),
      "Password does not meet the length requirements: 8-64 char length",
    );
  });

  it("builds the choose-new-owner message", () => {
    assert.equal(chooseNewOwner("Kitchen"), 'Choose a new owner for "Kitchen".');
  });
});

describe("blocked messages", () => {
  it("tells a user blocked at login to try again later", () => {
    assert.equal(LOGIN_BLOCKED, "Too many failed attempts. Try again later.");
  });

  it("tells a user blocked on password checks to try again later", () => {
    assert.equal(PASSWORD_BLOCKED, "Too many password attempts. Try again later.");
  });

  it("tells a user blocked from signing up to try again later", () => {
    assert.equal(REGISTER_BLOCKED, "Too many sign-up attempts. Try again later.");
  });

  it("tells a user blocked from adding members to try again later", () => {
    assert.equal(ADD_MEMBER_BLOCKED, "Too many attempts to add members. Try again later.");
  });

  it("gives the same generic message for an unknown or duplicate member", () => {
    assert.equal(ADD_MEMBER_GENERIC, "Could not add that member. Check the name and try again.");
  });

  it("gives the same message for a taken email or name at sign-up", () => {
    assert.equal(
      REGISTRATION_FAILED,
      "Could not create an account with these details. Sign in if you already have one.",
    );
  });
});

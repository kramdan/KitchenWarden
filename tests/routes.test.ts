import { beforeEach, after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Dependencies } from "../src/dependencies.js";
import { clearFailures } from "../src/lib/auth/rateLimit.js";

// The server listens on 127.0.0.1 so the client address, and so the rate-limit key, is known.
const CLIENT_IP_KEY = "ip:127.0.0.1";
const REGISTER_IP_KEY = "register:ip:127.0.0.1";
// The stub trusts one proxy hop, so a public client address sent in X-Forwarded-For becomes req.ip.
// Requests without that header still come from 127.0.0.1.
const PUBLIC_IP = "203.0.113.7";
const PUBLIC_IP_KEY = `ip:${PUBLIC_IP}`;
const PUBLIC_REGISTER_KEY = `register:ip:${PUBLIC_IP}`;
const PUBLIC_HEADERS = { "x-forwarded-for": PUBLIC_IP };
// Login tests count failures under these email keys, so each test starts with them cleared.
const LOGIN_EMAIL_KEYS = [
  "email:nobody@example.test",
  "email:locked@example.test",
  "email:blocked-log@example.test",
  // The IP-limit tests fail logins under these six emails.
  "email:spread-1@example.test",
  "email:spread-2@example.test",
  "email:spread-3@example.test",
  "email:spread-4@example.test",
  "email:spread-5@example.test",
  "email:spread-6@example.test",
];
const SESSION_TOKEN = "signed-in-session-token";
const CSRF_TOKEN = "anonymous-csrf-token";
const SIGNED_IN_USER = {
  id: "11111111-1111-4111-8111-111111111111",
  firstName: "ada",
  lastName: "lovelace",
  email: "ada@example.test",
  phoneNumber: null,
  password: "stored-hash-placeholder",
};

// Session stub. Only SESSION_TOKEN resolves to a signed-in user.
const loadSession = mock.fn(async (token: string) =>
  token === SESSION_TOKEN ? { user: SIGNED_IN_USER, csrfToken: "session-csrf-token" } : undefined,
);
const createSession = mock.fn(async () => "new-session-token");
const destroySession = mock.fn(async () => {});
const destroyUserSessions = mock.fn(async () => {});
const purgeExpiredSessions = mock.fn(async () => {});

// Account service stub.
const authenticate = mock.fn(async (_email: string, _password: string) => undefined);
const registerAccount = mock.fn(async (_input: unknown) => {
  throw new Error("registerAccount should not be reached in this test");
});
const changeEmail = mock.fn(async () => undefined);
const changePhone = mock.fn(async () => undefined);
const changePassword = mock.fn(async () => undefined);
const deleteAccount = mock.fn(async () => undefined);
const groupsToHandOver = mock.fn(async () => []);

// Records each logged event, so tests can check the fields the routes send.
const logEvent = mock.fn((_eventName: string, _fields?: Record<string, unknown>) => {});

mock.module("../src/logger.js", { exports: { logEvent } });
mock.module("../src/lib/db/index.js", {
  exports: { db: {}, openDatabase: () => ({}), closeDb: async () => {} },
});
mock.module("../src/lib/auth/session.js", {
  exports: {
    SESSION_COOKIE: "kw_session",
    ABSOLUTE_TIMEOUT_MS: 24 * 60 * 60 * 1000,
    loadSession,
    createSession,
    destroySession,
    destroyUserSessions,
    purgeExpiredSessions,
  },
});
mock.module("../src/lib/services/accountServices.js", {
  exports: {
    authenticate,
    registerAccount,
    changeEmail,
    changePhone,
    changePassword,
    deleteAccount,
    groupsToHandOver,
  },
});

const { createApp } = await import("../src/app.js");
const { AccountError, LOGIN_BLOCKED, PASSWORD_BLOCKED, REGISTER_BLOCKED } = await import("../src/errors.js");

const stub = {
  appOrigin: "http://localhost:3000",
  port: 0,
  databasePath: "test",
  maxRequestBodyBytes: 32768,
  maxUploadBytes: 1048576,
  trustedProxyHops: 1,
  downloadSigningKey: Buffer.alloc(32),
  db: {},
} as unknown as Dependencies;

describe("web routes", () => {
  let server: Server;
  let base = "";

  before(async () => {
    server = createApp(stub).listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  beforeEach(() => {
    clearFailures(CLIENT_IP_KEY);
    clearFailures(REGISTER_IP_KEY);
    clearFailures(PUBLIC_IP_KEY);
    clearFailures(PUBLIC_REGISTER_KEY);
    for (const key of LOGIN_EMAIL_KEYS) {
      clearFailures(key);
    }
    for (const fn of [
      loadSession,
      createSession,
      destroySession,
      destroyUserSessions,
      purgeExpiredSessions,
      authenticate,
      registerAccount,
      changeEmail,
      changePhone,
      changePassword,
      deleteAccount,
      groupsToHandOver,
      logEvent,
    ]) {
      fn.mock.resetCalls();
    }
  });

  // Anonymous form posts carry the CSRF cookie, and the form repeats it in csrf_token.
  function postForm(
    path: string,
    fields: Record<string, string>,
    cookie = `kw_csrf=${CSRF_TOKEN}`,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    return fetch(`${base}${path}`, {
      method: "POST",
      redirect: "manual",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded", ...extraHeaders },
      body: new URLSearchParams(fields).toString(),
    });
  }

  function get(path: string, cookie?: string): Promise<Response> {
    return fetch(`${base}${path}`, { redirect: "manual", headers: cookie ? { cookie } : {} });
  }

  it("rejects a login POST without a CSRF token with 403", async () => {
    const res = await postForm("/auth/login", { email: "ada@example.test", password: "wrong-password-value" });
    await res.text();
    assert.equal(res.status, 403);
    assert.equal(authenticate.mock.callCount(), 0);
  });

  it("returns 401 with 'Email or password incorrect' for an unknown email", async () => {
    const res = await postForm("/auth/login", {
      csrf_token: CSRF_TOKEN,
      email: "nobody@example.test",
      password: "wrong-password-value",
    });
    const html = await res.text();
    assert.equal(res.status, 401);
    assert.ok(html.includes("Email or password incorrect"));
  });

  it("returns 429 on the sixth failed login for the same email", async () => {
    const fields = { csrf_token: CSRF_TOKEN, email: "locked@example.test", password: "wrong-password-value" };
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await postForm("/auth/login", fields);
      await res.text();
      assert.equal(res.status, 401, `failed login attempt ${attempt}`);
    }
    const res = await postForm("/auth/login", fields);
    await res.text();
    assert.equal(res.status, 429);
  });

  it("rejects a registration with mismatched passwords with 400 and 'Passwords do not match.'", async () => {
    const res = await postForm("/auth/register", {
      csrf_token: CSRF_TOKEN,
      first_name: "ada",
      last_name: "lovelace",
      email: "ada@example.test",
      password: "correct horse battery",
      confirm_password: "different horse battery",
    });
    const html = await res.text();
    assert.equal(res.status, 400);
    assert.ok(html.includes("Passwords do not match."));
    assert.equal(registerAccount.mock.callCount(), 0);
  });

  it("redirects the home page to /account for a signed-in user", async () => {
    const res = await get("/", `kw_session=${SESSION_TOKEN}`);
    await res.text();
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/account");
  });

  it("redirects the login page to /account for a signed-in user", async () => {
    const res = await get("/auth/login", `kw_session=${SESSION_TOKEN}`);
    await res.text();
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/account");
  });

  it("redirects /account to /auth/login without a session", async () => {
    const res = await get("/account");
    await res.text();
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/auth/login");
  });

  it("sends Cache-Control no-store for /auth and /account responses", async () => {
    const login = await get("/auth/login");
    await login.text();
    assert.equal(login.headers.get("cache-control"), "no-store");

    const account = await get("/account");
    await account.text();
    assert.equal(account.headers.get("cache-control"), "no-store");
  });

  it("sends Cache-Control no-cache for the home page", async () => {
    const res = await get("/");
    await res.text();
    assert.equal(res.headers.get("cache-control"), "no-cache");
  });

  it("does not serve source files from src, so /layout.ts returns 404", async () => {
    const res = await get("/layout.ts");
    await res.text();
    assert.equal(res.status, 404);
  });

  it("serves files under /assets", async () => {
    const res = await get("/assets/aesthetics/confirm-password.js");
    await res.text();
    assert.equal(res.status, 200);
  });

  it("logs login_failed with the client ip", async () => {
    const res = await postForm("/auth/login", {
      csrf_token: CSRF_TOKEN,
      email: "nobody@example.test",
      password: "wrong-password-value",
    });
    await res.text();
    assert.deepEqual(logEvent.mock.calls[0].arguments, ["login_failed", { ip: "127.0.0.1" }]);
  });

  it("logs login_blocked with the client ip for a login that is already blocked", async () => {
    const fields = { csrf_token: CSRF_TOKEN, email: "blocked-log@example.test", password: "wrong-password-value" };
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await postForm("/auth/login", fields);
      await res.text();
    }
    logEvent.mock.resetCalls();
    const res = await postForm("/auth/login", fields);
    await res.text();
    assert.deepEqual(logEvent.mock.calls[0].arguments, ["login_blocked", { ip: "127.0.0.1" }]);
  });

  it("returns 429 with the LOGIN_BLOCKED text when authenticate throws an AccountError", async () => {
    authenticate.mock.mockImplementationOnce(async () => {
      throw new AccountError(PASSWORD_BLOCKED);
    });
    const res = await postForm("/auth/login", {
      csrf_token: CSRF_TOKEN,
      email: "throttled@example.test",
      password: "correct-password-value",
    });
    const html = await res.text();
    assert.equal(res.status, 429);
    assert.ok(html.includes(LOGIN_BLOCKED));
  });

  it("sends Cache-Control no-store for /group and /recipe responses", async () => {
    for (const path of ["/group", "/recipe"]) {
      const res = await get(path);
      await res.text();
      assert.equal(res.headers.get("cache-control"), "no-store", path);
    }
  });

  it("returns 401 and never calls authenticate for an email over 128 characters", async () => {
    const res = await postForm("/auth/login", {
      csrf_token: CSRF_TOKEN,
      email: `${"a".repeat(120)}@example.test`,
      password: "wrong-password-value",
    });
    const html = await res.text();
    assert.equal(res.status, 401);
    assert.ok(html.includes("Email or password incorrect"));
    assert.equal(authenticate.mock.callCount(), 0);
    assert.deepEqual(logEvent.mock.calls[0].arguments, ["login_failed", { ip: "127.0.0.1" }]);
  });

  it("counts every sign-up attempt from a public address and returns 429 with REGISTER_BLOCKED on the sixth", async () => {
    const mismatched = {
      csrf_token: CSRF_TOKEN,
      first_name: "ada",
      last_name: "lovelace",
      email: "ada@example.test",
      password: "correct horse battery",
      confirm_password: "different horse battery",
    };
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await postForm("/auth/register", mismatched, undefined, PUBLIC_HEADERS);
      await res.text();
      assert.equal(res.status, 400, `sign-up attempt ${attempt}`);
    }

    logEvent.mock.resetCalls();
    const res = await postForm("/auth/register", mismatched, undefined, PUBLIC_HEADERS);
    const html = await res.text();
    assert.equal(res.status, 429);
    assert.ok(html.includes(REGISTER_BLOCKED));
    assert.deepEqual(logEvent.mock.calls[0].arguments, ["register_blocked", { ip: PUBLIC_IP }]);
    assert.equal(registerAccount.mock.callCount(), 0);
  });

  it("does not count sign-up attempts from the loopback address, so six attempts never return 429", async () => {
    const mismatched = {
      csrf_token: CSRF_TOKEN,
      first_name: "ada",
      last_name: "lovelace",
      email: "ada@example.test",
      password: "correct horse battery",
      confirm_password: "different horse battery",
    };
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const res = await postForm("/auth/register", mismatched);
      await res.text();
      assert.equal(res.status, 400, `sign-up attempt ${attempt}`);
    }
  });

  it("does not block the loopback address after five failed logins on different emails", async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await postForm("/auth/login", {
        csrf_token: CSRF_TOKEN,
        email: `spread-${attempt}@example.test`,
        password: "wrong-password-value",
      });
      await res.text();
      assert.equal(res.status, 401, `failed login attempt ${attempt}`);
    }
    const res = await postForm("/auth/login", {
      csrf_token: CSRF_TOKEN,
      email: "spread-6@example.test",
      password: "wrong-password-value",
    });
    const html = await res.text();
    assert.equal(res.status, 401);
    assert.ok(html.includes("Email or password incorrect"));
  });

  it("returns 429 with LOGIN_BLOCKED for a public address after five failed logins on different emails", async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await postForm(
        "/auth/login",
        { csrf_token: CSRF_TOKEN, email: `spread-${attempt}@example.test`, password: "wrong-password-value" },
        undefined,
        PUBLIC_HEADERS,
      );
      await res.text();
      assert.equal(res.status, 401, `failed login attempt ${attempt}`);
    }
    const res = await postForm(
      "/auth/login",
      { csrf_token: CSRF_TOKEN, email: "spread-6@example.test", password: "wrong-password-value" },
      undefined,
      PUBLIC_HEADERS,
    );
    const html = await res.text();
    assert.equal(res.status, 429);
    assert.ok(html.includes(LOGIN_BLOCKED));
  });

  // The signed-in forms repeat the session's CSRF token (loadSession returns "session-csrf-token").
  const SIGNED_IN_FORM_COOKIE = `kw_session=${SESSION_TOKEN}`;

  it("passes the email and current password from POST /account/email to changeEmail", async () => {
    const res = await postForm(
      "/account/email",
      {
        csrf_token: "session-csrf-token",
        email: "grace@example.test",
        current_password: "current-password-value",
      },
      SIGNED_IN_FORM_COOKIE,
    );
    await res.text();
    assert.equal(res.status, 302);
    assert.equal(changeEmail.mock.callCount(), 1);
    assert.deepEqual(changeEmail.mock.calls[0].arguments, [
      SIGNED_IN_USER,
      "grace@example.test",
      "current-password-value",
    ]);
  });

  it("passes the phone and current password from POST /account/phone to changePhone", async () => {
    const res = await postForm(
      "/account/phone",
      {
        csrf_token: "session-csrf-token",
        phone: "7036878555",
        current_password: "current-password-value",
      },
      SIGNED_IN_FORM_COOKIE,
    );
    await res.text();
    assert.equal(res.status, 302);
    assert.equal(changePhone.mock.callCount(), 1);
    assert.deepEqual(changePhone.mock.calls[0].arguments, [
      SIGNED_IN_USER,
      "7036878555",
      "current-password-value",
    ]);
  });

  it("passes the password and the owner_<groupId> choices from POST /account/delete to deleteAccount", async () => {
    const firstGroup = "77777777-7777-4777-8777-777777777777";
    const secondGroup = "88888888-8888-4888-8888-888888888888";
    const firstMember = "99999999-9999-4999-8999-999999999999";
    const secondMember = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const res = await postForm(
      "/account/delete",
      {
        csrf_token: "session-csrf-token",
        password: "current-password-value",
        [`owner_${firstGroup}`]: firstMember,
        [`owner_${secondGroup}`]: secondMember,
        unrelated: "ignored",
      },
      SIGNED_IN_FORM_COOKIE,
    );
    await res.text();
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/");
    assert.equal(deleteAccount.mock.callCount(), 1);
    assert.deepEqual(deleteAccount.mock.calls[0].arguments, [
      SIGNED_IN_USER,
      "current-password-value",
      { [firstGroup]: firstMember, [secondGroup]: secondMember },
    ]);
  });
});

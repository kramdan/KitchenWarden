import express, { type Request } from "express";
import type { Dependencies } from "../dependencies.js";
import { logEvent } from "../logger.js";
import { clearSessionCookie, setSessionCookie } from "../lib/auth/cookie.js";
import { redirectIfSignedIn, requireCsrf } from "../lib/auth/middleware.js";
import { clearFailures, isBlocked, recordFailure } from "../lib/auth/rateLimit.js";
import { createSession, destroySession, purgeExpiredSessions, SESSION_COOKIE } from "../lib/auth/session.js";
import {
  AccountError,
  attemptChange,
  LOGIN_BLOCKED,
  LOGIN_FAILED,
  PASSWORDS_DO_NOT_MATCH,
  REGISTER_BLOCKED,
} from "../errors.js";
import type { User } from "../lib/db/schema.js";
import { MAX_EMAIL_LENGTH } from "../lib/limits.js";
import { formText } from "../lib/requestFields.js";
import { authenticate, registerAccount } from "../lib/services/accountServices.js";
import { renderLoginPage, renderRegisterPage } from "../views/auth.js";

function sessionToken(req: Request): string | undefined {
  const token = req.cookies?.[SESSION_COOKIE];
  return typeof token === "string" && token !== "" ? token : undefined;
}

// Requests from the machine itself all share one loopback address. Counting them per address would
// let one local failure lock out every local client, so they rely on the per-email and per-account
// limits instead.
function isLoopback(ip: string): boolean {
  return ip === "::1" || ip.startsWith("127.") || ip.startsWith("::ffff:127.");
}

export function createAuthRouter(deps: Dependencies): express.Router {
  const router = express.Router();

  router.get("/auth/register", redirectIfSignedIn, (_req, res) => {
    res.type("html").send(renderRegisterPage({ csrfToken: res.locals.csrfToken }));
  });

  router.post("/auth/register", redirectIfSignedIn, requireCsrf, async (req, res) => {
    const values = {
      firstName: formText(req.body?.first_name).trim(),
      lastName: formText(req.body?.last_name).trim(),
      email: formText(req.body?.email).trim(),
    };
    const password = formText(req.body?.password);
    const confirmPassword = formText(req.body?.confirm_password);

    const page = (error: string) => renderRegisterPage({ csrfToken: res.locals.csrfToken, error, values });

    // Every attempt counts against the source address, so a sign-up flood is limited.
    const ip = req.ip ?? "unknown";
    const registerKey = `register:ip:${ip}`;
    const countIp = !isLoopback(ip);
    if (countIp && isBlocked(registerKey)) {
      logEvent("register_blocked", { ip });
      res.status(429).type("html").send(page(REGISTER_BLOCKED));
      return;
    }
    if (countIp) {
      recordFailure(registerKey);
    }

    if (password !== confirmPassword) {
      res.status(400).type("html").send(page(PASSWORDS_DO_NOT_MATCH));
      return;
    }
    await attemptChange(
      res,
      AccountError,
      async () => {
        const user = await registerAccount({ ...values, password });
        const token = await createSession(user.id);
        setSessionCookie(res, token);
        logEvent("account_registered", { userId: user.id });
      },
      "/account",
      page,
    );
  });

  router.get("/auth/login", redirectIfSignedIn, (_req, res) => {
    res.type("html").send(renderLoginPage({ csrfToken: res.locals.csrfToken }));
  });

  router.post("/auth/login", requireCsrf, async (req, res) => {
    const email = formText(req.body?.email).trim().toLowerCase();
    const password = formText(req.body?.password);
    const emailKey = `email:${email}`;
    // Logged with the source address, so repeated failures can be attributed and blocked later.
    const ip = req.ip ?? "unknown";
    const ipKey = `ip:${ip}`;
    const countIp = !isLoopback(ip);

    const render = (status: number, error: string) => {
      res
        .status(status)
        .type("html")
        .send(renderLoginPage({ csrfToken: res.locals.csrfToken, error }));
    };

    if (isBlocked(emailKey) || (countIp && isBlocked(ipKey))) {
      logEvent("login_blocked", { ip });
      render(429, LOGIN_BLOCKED);
      return;
    }

    // An email over the limit cannot be registered. It is refused before it becomes a key or
    // reaches argon2, so an overlong value costs no memory.
    if (email.length > MAX_EMAIL_LENGTH) {
      if (countIp) {
        recordFailure(ipKey);
      }
      logEvent("login_failed", { ip });
      render(401, LOGIN_FAILED);
      return;
    }

    let user: User | undefined;
    try {
      user = await authenticate(email, password);
    } catch (error) {
      // The account itself is blocked after too many password attempts, from any source.
      if (!(error instanceof AccountError)) {
        throw error;
      }
      logEvent("login_blocked", { ip });
      render(429, LOGIN_BLOCKED);
      return;
    }
    if (!user) {
      recordFailure(emailKey);
      if (countIp) {
        recordFailure(ipKey);
      }
      logEvent("login_failed", { ip });
      render(401, LOGIN_FAILED);
      return;
    }

    clearFailures(emailKey);
    // A new session replaces any existing one, so an old token cannot be reused (session fixation).
    const previous = sessionToken(req);
    if (previous) {
      await destroySession(previous);
    }
    const token = await createSession(user.id);
    setSessionCookie(res, token);
    await purgeExpiredSessions();
    logEvent("login_succeeded", { userId: user.id });
    res.redirect("/account");
  });

  router.post("/auth/logout", requireCsrf, async (req, res) => {
    const token = sessionToken(req);
    if (token) {
      await destroySession(token);
    }
    clearSessionCookie(res);
    logEvent("logout", {});
    res.redirect("/");
  });

  return router;
}

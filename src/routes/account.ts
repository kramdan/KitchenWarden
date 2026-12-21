import express, { type Request, type Response } from "express";
import type { Dependencies } from "../dependencies.js";
import { logEvent } from "../logger.js";
import { clearSessionCookie, setSessionCookie } from "../lib/auth/cookie.js";
import { requireCsrf, requireSession } from "../lib/auth/middleware.js";
import { createSession, destroyUserSessions } from "../lib/auth/session.js";
import type { User } from "../lib/db/schema.js";
import { AccountError, attemptChange, NEW_PASSWORDS_DO_NOT_MATCH } from "../errors.js";
import { formText } from "../lib/requestFields.js";
import {
  changeEmail,
  changePassword,
  changePhone,
  deleteAccount,
  groupsToHandOver,
} from "../lib/services/accountServices.js";
import { renderAccountPage, type AccountView, type HandOverView } from "../views/account.js";

// Success notices are looked up by key, so the query string never supplies page text.
const NOTICES = new Map<string, string>([
  ["email", "Email updated."],
  ["phone", "Phone number updated."],
  ["password", "Password changed."],
]);

function accountView(user: User): AccountView {
  return {
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phoneNumber: user.phoneNumber,
  };
}

// The owned groups that need a new owner before the account can be deleted, as the page shows them.
async function handOverViews(user: User): Promise<HandOverView[]> {
  return (await groupsToHandOver(user)).map(({ group, members }) => ({
    id: group.id,
    name: group.name,
    members: members.map((member) => ({ id: member.id, name: `${member.firstName} ${member.lastName}` })),
  }));
}

// The new owners picked on the delete page. Each select is named owner_<groupId>.
function ownerChoices(body: Record<string, unknown> | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries(body ?? {})
      .filter(([name]) => name.startsWith("owner_"))
      .map(([name, value]) => [name.slice("owner_".length), formText(value)]),
  );
}

// The account page with an error. Errors re-render with the current session, which is unchanged.
// Success redirects, so a browser refresh does not repeat the change.
async function accountPage(res: Response, user: User, error: string): Promise<string> {
  return renderAccountPage({
    user: accountView(user),
    csrfToken: res.locals.csrfToken,
    error,
    handOver: await handOverViews(user),
  });
}

export function createAccountRouter(deps: Dependencies): express.Router {
  const router = express.Router();

  router.get("/account", requireSession, async (req: Request, res: Response) => {
    const key = typeof req.query.notice === "string" ? req.query.notice : "";
    res.type("html").send(
      renderAccountPage({
        user: accountView(res.locals.user),
        csrfToken: res.locals.csrfToken,
        notice: NOTICES.get(key),
        handOver: await handOverViews(res.locals.user),
      }),
    );
  });

  router.post("/account/email", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    await attemptChange(
      res,
      AccountError,
      async () => {
        await changeEmail(user, formText(req.body?.email), formText(req.body?.current_password));
        logEvent("account_email_changed", { userId: user.id });
      },
      "/account?notice=email",
      (message) => accountPage(res, user, message),
    );
  });

  router.post("/account/phone", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    await attemptChange(
      res,
      AccountError,
      async () => {
        await changePhone(user, formText(req.body?.phone), formText(req.body?.current_password));
        logEvent("account_phone_changed", { userId: user.id });
      },
      "/account?notice=phone",
      (message) => accountPage(res, user, message),
    );
  });

  router.post("/account/password", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const newPassword = formText(req.body?.new_password);
    if (newPassword !== formText(req.body?.confirm_password)) {
      res.status(400).type("html").send(await accountPage(res, user, NEW_PASSWORDS_DO_NOT_MATCH));
      return;
    }
    await attemptChange(
      res,
      AccountError,
      async () => {
        await changePassword(user, newPassword, formText(req.body?.current_password));
        // Every session for this account ends, then a fresh one replaces the current cookie.
        await destroyUserSessions(user.id);
        setSessionCookie(res, await createSession(user.id));
        logEvent("account_password_changed", { userId: user.id });
      },
      "/account?notice=password",
      (message) => accountPage(res, user, message),
    );
  });

  router.post("/account/delete", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    await attemptChange(
      res,
      AccountError,
      async () => {
        // Deleting the user cascades to its sessions.
        await deleteAccount(user, formText(req.body?.password), ownerChoices(req.body));
        clearSessionCookie(res);
        logEvent("account_deleted", { userId: user.id });
      },
      "/",
      (message) => accountPage(res, user, message),
    );
  });

  return router;
}

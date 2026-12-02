import { Dependencies } from "../dependencies.js";
import express, { type Request, type Response } from "express";
import { logEvent } from "../logger.js";
import { requireCsrf, requireSession } from "../lib/auth/middleware.js";
import type { User } from "../lib/db/schema.js";
import {
  addMember,
  changeOwner,
  createGroup,
  GroupError,
  loadGroupPage,
  removeGroup,
  removeMember,
  renameGroup,
} from "../lib/services/groupServices.js";
import { type GroupPageInput, type GroupPerson, renderGroupPage, renderNewGroupPage } from "../views/group.js";

// Success notices are looked up by key, so the query string never supplies page text.
const NOTICES = new Map<string, string>([
  ["renamed", "Group renamed."],
  ["added", "Member added."],
  ["removed", "Member removed."],
  ["owner", "Group owner changed."],
  ["deleted", "Group deleted."],
  ["created", "Group created."],
]);

function formText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function person(user: User): GroupPerson {
  return { id: user.id, name: `${user.firstName} ${user.lastName}` };
}

function groupUrl(groupId: string, notice: string): string {
  return `/group?group=${encodeURIComponent(groupId)}&notice=${notice}`;
}

// Builds the page for the requested group, or the default one when the request has none.
async function groupPageInput(
  user: User,
  csrfToken: string,
  groupId: string | undefined,
  extra: { notice?: string; error?: string } = {},
): Promise<GroupPageInput> {
  const page = await loadGroupPage(user, groupId);
  const selected = page.selected && {
    id: page.selected.group.id,
    name: page.selected.group.name,
    isOwner: page.selected.isOwner,
    isPrimary: page.selected.group.isPrimary,
    owner: person(page.selected.owner),
    members: page.selected.members.map(person),
  };
  return {
    csrfToken,
    owned: page.owned.map(({ id, name }) => ({ id, name })),
    joined: page.joined.map(({ id, name }) => ({ id, name })),
    selected,
    ...extra,
  };
}

// Runs one group change. A rule violation re-renders the page for that group with the message.
// Success redirects, so a browser refresh does not repeat the change.
async function runChange(
  res: Response,
  groupId: string,
  change: () => Promise<void>,
  redirectTo: string,
): Promise<void> {
  try {
    await change();
    res.redirect(redirectTo);
  } catch (error) {
    if (error instanceof GroupError) {
      const user: User = res.locals.user;
      res
        .status(400)
        .type("html")
        .send(renderGroupPage(await groupPageInput(user, res.locals.csrfToken, groupId, { error: error.message })));
      return;
    }
    throw error;
  }
}

export function createGroupRouter(deps: Dependencies): express.Router {
  const router = express.Router();

  router.get("/group", requireSession, async (req: Request, res: Response) => {
    const key = typeof req.query.notice === "string" ? req.query.notice : "";
    const groupId = typeof req.query.group === "string" ? req.query.group : undefined;
    res.type("html").send(
      renderGroupPage(
        await groupPageInput(res.locals.user, res.locals.csrfToken, groupId, { notice: NOTICES.get(key) }),
      ),
    );
  });

  router.post("/group/rename", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const groupId = formText(req.body?.group_id);
    await runChange(
      res,
      groupId,
      async () => {
        await renameGroup(user, groupId, formText(req.body?.name));
        logEvent("group_renamed", { userId: user.id, groupId });
      },
      groupUrl(groupId, "renamed"),
    );
  });

  router.post("/group/members/add", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const groupId = formText(req.body?.group_id);
    await runChange(
      res,
      groupId,
      async () => {
        await addMember(user, groupId, formText(req.body?.first_name), formText(req.body?.last_name));
        logEvent("group_member_added", { userId: user.id, groupId });
      },
      groupUrl(groupId, "added"),
    );
  });

  router.post("/group/members/remove", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const groupId = formText(req.body?.group_id);
    await runChange(
      res,
      groupId,
      async () => {
        await removeMember(user, groupId, formText(req.body?.user_id));
        logEvent("group_member_removed", { userId: user.id, groupId });
      },
      groupUrl(groupId, "removed"),
    );
  });

  router.post("/group/owner", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const groupId = formText(req.body?.group_id);
    await runChange(
      res,
      groupId,
      async () => {
        await changeOwner(user, groupId, formText(req.body?.new_owner_id));
        logEvent("group_owner_changed", { userId: user.id, groupId });
      },
      groupUrl(groupId, "owner"),
    );
  });

  router.post("/group/delete", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const groupId = formText(req.body?.group_id);
    await runChange(
      res,
      groupId,
      async () => {
        await removeGroup(user, groupId, formText(req.body?.confirm_name));
        logEvent("group_deleted", { userId: user.id, groupId });
      },
      "/group?notice=deleted",
    );
  });

  router.get("/group/new", requireSession, (_req: Request, res: Response) => {
    res.type("html").send(renderNewGroupPage({ csrfToken: res.locals.csrfToken }));
  });

  router.post("/group/new", requireSession, requireCsrf, async (req, res) => {
    const user: User = res.locals.user;
    const name = formText(req.body?.name);
    try {
      const group = await createGroup(user, name);
      logEvent("group_created", { userId: user.id, groupId: group.id });
      res.redirect(groupUrl(group.id, "created"));
    } catch (error) {
      if (error instanceof GroupError) {
        res
          .status(400)
          .type("html")
          .send(renderNewGroupPage({ csrfToken: res.locals.csrfToken, name, error: error.message }));
        return;
      }
      throw error;
    }
  });

  return router;
}

import { beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Group, User } from "../src/lib/db/schema.js";
import { AccountError } from "../src/errors.js";
import { clearFailures } from "../src/lib/auth/rateLimit.js";
import type { NewAccount } from "../src/lib/services/accountServices.js";

// In-memory answers for the query modules. Tests set these fields before calling a service.
type State = {
  byEmail?: User;
  byName?: User;
  created?: User;
  writeError?: unknown;
  groups: Group[];
  members: User[];
};
const state: State = { groups: [], members: [] };

// Order of the writes, so a test can check that group hand-overs happen before the account is deleted.
const writes: string[] = [];

const getUser = mock.fn(async (_firstName: string, _lastName: string) => state.byName);
const getUserByEmail = mock.fn(async (_email: string) => state.byEmail);
const createUser = mock.fn(
  async (_firstName: string, _lastName: string, _email: string, _password: string) => state.created,
);
const setEmail = mock.fn(async (user: User, email: string) => {
  if (state.writeError) {
    throw state.writeError;
  }
  return { ...user, email };
});
const setPhone = mock.fn(async (user: User, phoneNumber: string) => {
  if (state.writeError) {
    throw state.writeError;
  }
  return { ...user, phoneNumber };
});
const setPassword = mock.fn(async (_user: User, _password: string) => {});
const deleteUsers = mock.fn(async (_user: User) => {
  writes.push("deleteUsers");
});
const groupsGet = mock.fn(async (_user: User) => state.groups);
const usersGetByIds = mock.fn(async (ids: string[]) =>
  state.members.filter((member) => ids.includes(member.id)),
);
const changeGroupOwner = mock.fn(async (_user: User, _newOwner: User, group: Group) => {
  writes.push("changeGroupOwner");
  return [group];
});

mock.module("../src/lib/db/queries/userget.js", { exports: { getUser, getUserByEmail } });
mock.module("../src/lib/db/queries/users.js", { exports: { createUser } });
mock.module("../src/lib/db/queries/setEmail.js", { exports: { setEmail } });
mock.module("../src/lib/db/queries/setPhone.js", { exports: { setPhone } });
mock.module("../src/lib/db/queries/setPassword.js", { exports: { setPassword } });
mock.module("../src/lib/db/queries/userdelete.js", { exports: { deleteUsers } });
mock.module("../src/lib/db/queries/groupsget.js", { exports: { groupsGet } });
mock.module("../src/lib/db/queries/usersbyids.js", { exports: { usersGetByIds } });
mock.module("../src/lib/db/queries/changegroupowner.js", { exports: { changeGroupOwner } });

const {
  authenticate,
  changeEmail,
  changePassword,
  changePhone,
  deleteAccount,
  parseFullName,
  registerAccount,
} = await import("../src/lib/services/accountServices.js");
const { hashPassword } = await import("../src/lib/password.js");

const PASSWORD = "correct horse battery staple";
const passwordHash = await hashPassword(PASSWORD);

// Each account id has its own failure count. The default id is reset before every test, and the
// ids used by the password-limit tests are not shared with any other test.
const DEFAULT_USER_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "33333333-3333-4333-8333-333333333333";
const GROUP_ID = "66666666-6666-4666-8666-666666666666";
const LIMIT_USER_ID = "44444444-4444-4444-8444-444444444444";
const RESET_USER_ID = "55555555-5555-4555-8555-555555555555";

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: DEFAULT_USER_ID,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    firstName: "ada",
    lastName: "lovelace",
    email: "ada@example.test",
    phoneNumber: null,
    password: passwordHash,
    ...overrides,
  };
}

function makeMember(): User {
  return makeUser({
    id: MEMBER_ID,
    firstName: "grace",
    lastName: "hopper",
    email: "grace@example.test",
    password: null,
  });
}

function makeGroup(overrides: Partial<Group> = {}): Group {
  return {
    id: GROUP_ID,
    name: "Kitchen",
    userId: DEFAULT_USER_ID,
    isPrimary: false,
    accessIds: [],
    ...overrides,
  } as Group;
}

const VALID_ACCOUNT: NewAccount = {
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ada@example.test",
  password: "a".repeat(12),
};

function registration(overrides: Partial<NewAccount> = {}): NewAccount {
  return { ...VALID_ACCOUNT, ...overrides };
}

beforeEach(() => {
  state.byEmail = undefined;
  state.byName = undefined;
  state.created = undefined;
  state.writeError = undefined;
  state.groups = [];
  state.members = [];
  writes.length = 0;
  for (const id of [DEFAULT_USER_ID, LIMIT_USER_ID, RESET_USER_ID]) {
    clearFailures(`account:${id}`);
  }
  for (const fn of [
    getUser,
    getUserByEmail,
    createUser,
    setEmail,
    setPhone,
    setPassword,
    deleteUsers,
    groupsGet,
    usersGetByIds,
    changeGroupOwner,
  ]) {
    fn.mock.resetCalls();
  }
});

describe("parseFullName", () => {
  it("splits two letter-only words into lowercase first and last names", () => {
    assert.deepEqual(parseFullName("Ada Lovelace"), { firstName: "ada", lastName: "lovelace" });
  });

  it("rejects a single word", () => {
    assert.throws(
      () => parseFullName("Ada"),
      (err: unknown) =>
        err instanceof AccountError &&
        err.message === "Enter a first name and a last name, separated by a space.",
    );
  });

  it("rejects three words", () => {
    assert.throws(
      () => parseFullName("Ada King Lovelace"),
      (err: unknown) =>
        err instanceof AccountError &&
        err.message === "Enter a first name and a last name, separated by a space.",
    );
  });

  it("rejects digits in a name", () => {
    assert.throws(
      () => parseFullName("Ada L0velace"),
      (err: unknown) => err instanceof AccountError && err.message === "Names may only contain letters (a-z).",
    );
  });

  it("rejects empty input", () => {
    assert.throws(
      () => parseFullName("   "),
      (err: unknown) =>
        err instanceof AccountError &&
        err.message === "Enter a first name and a last name, separated by a space.",
    );
  });
});

describe("registerAccount", () => {
  it("rejects a name with characters other than a-z before any database lookup", async () => {
    await assert.rejects(
      registerAccount(registration({ firstName: "ada1" })),
      (err: unknown) => err instanceof AccountError && err.message === "Names may only contain letters (a-z).",
    );
    assert.equal(createUser.mock.callCount(), 0);
  });

  it("rejects an invalid email address before any database lookup", async () => {
    await assert.rejects(
      registerAccount(registration({ email: "not-an-email" })),
      (err: unknown) => err instanceof AccountError && err.message === "Enter a valid email address.",
    );
    assert.equal(createUser.mock.callCount(), 0);
  });

  it("rejects a password of 11 characters", async () => {
    await assert.rejects(
      registerAccount(registration({ password: "a".repeat(11) })),
      (err: unknown) =>
        err instanceof AccountError &&
        err.message === "Password does not meet the length requirements: 12-128 char length",
    );
    assert.equal(createUser.mock.callCount(), 0);
  });

  it("rejects a password of 129 characters", async () => {
    await assert.rejects(
      registerAccount(registration({ password: "a".repeat(129) })),
      (err: unknown) =>
        err instanceof AccountError &&
        err.message === "Password does not meet the length requirements: 12-128 char length",
    );
    assert.equal(createUser.mock.callCount(), 0);
  });

  it("accepts a password of 12 characters and returns the created user", async () => {
    const created = makeUser({ id: "22222222-2222-4222-8222-222222222222" });
    state.created = created;
    const result = await registerAccount(registration({ password: "a".repeat(12) }));
    assert.equal(result, created);
    assert.equal(createUser.mock.callCount(), 1);
  });

  it("rejects an email that is already in use with the same message as a taken name", async () => {
    state.byEmail = makeUser();
    await assert.rejects(
      registerAccount(registration()),
      (err: unknown) =>
        err instanceof AccountError &&
        err.message === "Could not create an account with these details. Sign in if you already have one.",
    );
    assert.equal(createUser.mock.callCount(), 0);
  });

  it("rejects a name that is already registered with the same message as a taken email", async () => {
    state.byName = makeUser();
    await assert.rejects(
      registerAccount(registration()),
      (err: unknown) =>
        err instanceof AccountError &&
        err.message === "Could not create an account with these details. Sign in if you already have one.",
    );
    assert.equal(createUser.mock.callCount(), 0);
  });

  it("rejects an email over 128 characters before any lookup", async () => {
    const longEmail = `${"a".repeat(120)}@example.test`;
    await assert.rejects(
      registerAccount(registration({ email: longEmail })),
      (err: unknown) =>
        err instanceof AccountError && err.message === "Email addresses can be at most 128 characters.",
    );
    assert.equal(getUserByEmail.mock.callCount(), 0);
    assert.equal(createUser.mock.callCount(), 0);
  });

  it("rejects the sign-up when the insert returns no user", async () => {
    await assert.rejects(
      registerAccount(registration()),
      (err: unknown) =>
        err instanceof AccountError &&
        err.message === "Could not create an account with these details. Sign in if you already have one.",
    );
    assert.equal(createUser.mock.callCount(), 1);
  });
});

describe("changeEmail", () => {
  it("requires a password before it checks the new email", async () => {
    await assert.rejects(
      changeEmail(makeUser({ password: null }), "not-an-email", PASSWORD),
      (err: unknown) => err instanceof AccountError && err.message === "Set a password first",
    );
  });

  it("rejects a wrong current password before it checks the new email", async () => {
    await assert.rejects(
      changeEmail(makeUser(), "not-an-email", "wrong horse battery staple"),
      (err: unknown) => err instanceof AccountError && err.message === "Current password is incorrect",
    );
    assert.equal(setEmail.mock.callCount(), 0);
  });

  it("rejects a missing current password before it checks the new email", async () => {
    await assert.rejects(
      changeEmail(makeUser(), "not-an-email", ""),
      (err: unknown) => err instanceof AccountError && err.message === "Current password is incorrect",
    );
    assert.equal(setEmail.mock.callCount(), 0);
  });

  it("rejects an invalid new email", async () => {
    await assert.rejects(
      changeEmail(makeUser(), "not-an-email", PASSWORD),
      (err: unknown) => err instanceof AccountError && err.message === "Not a valid email",
    );
  });

  it("rejects the email the account already has, ignoring case", async () => {
    await assert.rejects(
      changeEmail(makeUser(), "ADA@example.test", PASSWORD),
      (err: unknown) => err instanceof AccountError && err.message === "Email already matches",
    );
  });

  it("rejects an email over 128 characters after the password check", async () => {
    await assert.rejects(
      changeEmail(makeUser(), `${"a".repeat(120)}@example.test`, PASSWORD),
      (err: unknown) =>
        err instanceof AccountError && err.message === "Email addresses can be at most 128 characters.",
    );
    assert.equal(setEmail.mock.callCount(), 0);
  });

  it("maps a unique violation (code 23505) to 'Email is already in use.'", async () => {
    state.writeError = Object.assign(new Error("duplicate key value"), { code: "23505" });
    await assert.rejects(
      changeEmail(makeUser(), "grace@example.test", PASSWORD),
      (err: unknown) => err instanceof AccountError && err.message === "Email is already in use.",
    );
  });

  it("maps a unique violation wrapped in error.cause (code 23505) to 'Email is already in use.'", async () => {
    state.writeError = new Error("query failed", { cause: { code: "23505" } });
    await assert.rejects(
      changeEmail(makeUser(), "grace@example.test", PASSWORD),
      (err: unknown) => err instanceof AccountError && err.message === "Email is already in use.",
    );
  });
});

describe("changePhone", () => {
  it("requires a password before it checks the new phone number", async () => {
    await assert.rejects(
      changePhone(makeUser({ password: null }), "123", PASSWORD),
      (err: unknown) => err instanceof AccountError && err.message === "Set a password first",
    );
  });

  it("rejects a wrong current password before it checks the new phone number", async () => {
    await assert.rejects(
      changePhone(makeUser(), "123", "wrong horse battery staple"),
      (err: unknown) => err instanceof AccountError && err.message === "Current password is incorrect",
    );
    assert.equal(setPhone.mock.callCount(), 0);
  });

  it("rejects the phone number the account already has, ignoring surrounding spaces", async () => {
    await assert.rejects(
      changePhone(makeUser({ phoneNumber: "7036878555" }), " 7036878555 ", PASSWORD),
      (err: unknown) => err instanceof AccountError && err.message === "Phone number matches",
    );
  });

  it("rejects a phone number that is not ten digits", async () => {
    await assert.rejects(
      changePhone(makeUser(), "123", PASSWORD),
      (err: unknown) => err instanceof AccountError && err.message === "Not a valid phone number",
    );
  });

  it("maps a unique violation (code 23505) to 'Phone number is already in use.'", async () => {
    state.writeError = Object.assign(new Error("duplicate key value"), { code: "23505" });
    await assert.rejects(
      changePhone(makeUser(), "7036878555", PASSWORD),
      (err: unknown) => err instanceof AccountError && err.message === "Phone number is already in use.",
    );
  });

  it("maps a unique violation wrapped in error.cause (code 23505) to 'Phone number is already in use.'", async () => {
    state.writeError = new Error("query failed", { cause: { code: "23505" } });
    await assert.rejects(
      changePhone(makeUser(), "7036878555", PASSWORD),
      (err: unknown) => err instanceof AccountError && err.message === "Phone number is already in use.",
    );
  });
});

describe("changePassword", () => {
  it("requires the current password when one is set", async () => {
    await assert.rejects(
      changePassword(makeUser(), "b".repeat(12)),
      (err: unknown) => err instanceof AccountError && err.message === "Current password is incorrect",
    );
    assert.equal(setPassword.mock.callCount(), 0);
  });

  it("rejects a wrong current password", async () => {
    await assert.rejects(
      changePassword(makeUser(), "b".repeat(12), "wrong horse battery staple"),
      (err: unknown) => err instanceof AccountError && err.message === "Current password is incorrect",
    );
    assert.equal(setPassword.mock.callCount(), 0);
  });
});

describe("deleteAccount", () => {
  it("requires a password on the account before deleting it", async () => {
    await assert.rejects(
      deleteAccount(makeUser({ password: null }), PASSWORD, {}),
      (err: unknown) =>
        err instanceof AccountError && err.message === "Set a password before deleting this account.",
    );
    assert.equal(deleteUsers.mock.callCount(), 0);
  });

  it("rejects a wrong current password", async () => {
    await assert.rejects(
      deleteAccount(makeUser(), "wrong horse battery staple", {}),
      (err: unknown) => err instanceof AccountError && err.message === "Current password is incorrect",
    );
    assert.equal(deleteUsers.mock.callCount(), 0);
  });

  it("deletes the account when the current password matches and no group needs a new owner", async () => {
    const user = makeUser();
    await deleteAccount(user, PASSWORD, {});
    assert.equal(deleteUsers.mock.callCount(), 1);
    assert.deepEqual(deleteUsers.mock.calls[0].arguments[0], user);
  });

  it("asks for a new owner when an owned group has other members and none is chosen", async () => {
    state.groups = [makeGroup({ accessIds: [MEMBER_ID] })];
    state.members = [makeMember()];
    await assert.rejects(
      deleteAccount(makeUser(), PASSWORD, {}),
      (err: unknown) =>
        err instanceof AccountError && err.message === 'Choose a new owner for "Kitchen".',
    );
    assert.equal(changeGroupOwner.mock.callCount(), 0);
    assert.equal(deleteUsers.mock.callCount(), 0);
  });

  it("deletes an owned group that has no other members without handing it over", async () => {
    state.groups = [makeGroup({ accessIds: [] })];
    await deleteAccount(makeUser(), PASSWORD, {});
    assert.equal(changeGroupOwner.mock.callCount(), 0);
    assert.equal(deleteUsers.mock.callCount(), 1);
  });

  it("hands each owned group to the chosen member, then deletes the account", async () => {
    const user = makeUser();
    const member = makeMember();
    const kitchen = makeGroup({ accessIds: [MEMBER_ID] });
    state.groups = [kitchen, makeGroup({ id: "77777777-7777-4777-8777-777777777777", name: "Home", isPrimary: true })];
    state.members = [member];

    await deleteAccount(user, PASSWORD, { [GROUP_ID]: MEMBER_ID });

    assert.equal(changeGroupOwner.mock.callCount(), 1);
    assert.deepEqual(changeGroupOwner.mock.calls[0].arguments, [user, member, kitchen]);
    assert.equal(deleteUsers.mock.callCount(), 1);
    assert.deepEqual(writes, ["changeGroupOwner", "deleteUsers"]);
  });
});

describe("password checks share one limit per account", () => {
  it("blocks every password check on the account after five failures, even with the right password", async () => {
    const user = makeUser({ id: LIMIT_USER_ID });
    state.byEmail = user;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await assert.rejects(
        changeEmail(user, "grace@example.test", "wrong horse battery staple"),
        (err: unknown) => err instanceof AccountError && err.message === "Current password is incorrect",
      );
    }
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      await assert.rejects(
        deleteAccount(user, "wrong horse battery staple", {}),
        (err: unknown) => err instanceof AccountError && err.message === "Current password is incorrect",
      );
    }

    await assert.rejects(
      authenticate("ada@example.test", PASSWORD),
      (err: unknown) =>
        err instanceof AccountError && err.message === "Too many password attempts. Try again later.",
    );
    await assert.rejects(
      deleteAccount(user, PASSWORD, {}),
      (err: unknown) =>
        err instanceof AccountError && err.message === "Too many password attempts. Try again later.",
    );
    assert.equal(deleteUsers.mock.callCount(), 0);
  });

  it("clears the failure count when the password is correct", async () => {
    const user = makeUser({ id: RESET_USER_ID });
    state.byEmail = user;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      assert.equal(await authenticate("ada@example.test", "wrong horse battery staple"), undefined);
    }
    assert.equal(await authenticate("ada@example.test", PASSWORD), user);

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      assert.equal(await authenticate("ada@example.test", "wrong horse battery staple"), undefined);
    }
    assert.equal(await authenticate("ada@example.test", PASSWORD), user);
  });
});

describe("authenticate", () => {
  it("returns undefined for an email that is not registered", async () => {
    assert.equal(await authenticate("nobody@example.test", PASSWORD), undefined);
  });

  it("returns undefined for an account that has no password", async () => {
    state.byEmail = makeUser({ password: null });
    assert.equal(await authenticate("ada@example.test", PASSWORD), undefined);
  });

  it("returns the user when the password matches", async () => {
    const user = makeUser();
    state.byEmail = user;
    assert.equal(await authenticate("ada@example.test", PASSWORD), user);
  });

  it("looks up the email in lowercase", async () => {
    state.byEmail = makeUser();
    await authenticate("ADA@Example.test", PASSWORD);
    assert.equal(getUserByEmail.mock.calls[0].arguments[0], "ada@example.test");
  });
});

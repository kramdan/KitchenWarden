import { beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { Group, User } from "../src/lib/db/schema.js";
import { clearFailures } from "../src/lib/auth/rateLimit.js";

// In-memory answers for the query modules. Tests set these fields before calling a service.
type State = { groups: Group[]; users: User[] };
const state: State = { groups: [], users: [] };

const groupsGet = mock.fn(async (_user: User) => state.groups);
const getUser = mock.fn(async (firstName: string, lastName: string) =>
  state.users.find((user) => user.firstName === firstName && user.lastName === lastName),
);
const usersGetByIds = mock.fn(async (ids: string[]) => state.users.filter((user) => ids.includes(user.id)));
const giveGroupAccess = mock.fn(async (_target: User, _group: Group) => {});
const changeGroupOwner = mock.fn(async (_user: User, _newOwner: User, group: Group) => [group]);
const deleteGroup = mock.fn(async (_user: User, _group: Group) => {});
const newGroup = mock.fn(async (_user: User, _name: string) => [] as Group[]);
const removeGroupAccess = mock.fn(async (_member: User, _group: Group) => {});
const setGroupName = mock.fn(async (_group: Group, _name: string) => {});

mock.module("../src/lib/db/queries/changegroupowner.js", { exports: { changeGroupOwner } });
mock.module("../src/lib/db/queries/groupdelete.js", { exports: { deleteGroup } });
mock.module("../src/lib/db/queries/givegroupaccess.js", { exports: { giveGroupAccess } });
mock.module("../src/lib/db/queries/groupsget.js", { exports: { groupsGet } });
mock.module("../src/lib/db/queries/newgroup.js", { exports: { newGroup } });
mock.module("../src/lib/db/queries/removegroupaccess.js", { exports: { removeGroupAccess } });
mock.module("../src/lib/db/queries/setgroupname.js", { exports: { setGroupName } });
mock.module("../src/lib/db/queries/userget.js", { exports: { getUser } });
mock.module("../src/lib/db/queries/usersbyids.js", { exports: { usersGetByIds } });

const { addMember, changeOwner, removeGroup, removeMember, renameGroup } = await import(
  "../src/lib/services/groupServices.js"
);
const {
  ADD_MEMBER_BLOCKED,
  ADD_MEMBER_GENERIC,
  CHOOSE_NEW_OWNER,
  CONFIRM_GROUP_NAME,
  GROUP_NAME_UNCHANGED,
  GROUP_OWNER_ONLY,
  GroupError,
  groupNameTooLong,
  INITIAL_GROUP_NO_DELETE,
  INITIAL_GROUP_NO_OWNER_CHANGE,
  NOT_A_GROUP_MEMBER,
  OWNER_NOT_CHANGED,
  PRIMARY_GROUP_NO_MEMBERS,
} = await import("../src/errors.js");

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const TARGET_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_OWNER_ID = "44444444-4444-4444-8444-444444444444";
const GROUP_ID = "66666666-6666-4666-8666-666666666666";
const JOINED_ID = "77777777-7777-4777-8777-777777777777";
const PRIMARY_ID = "88888888-8888-4888-8888-888888888888";

function makeOwner(): User {
  return {
    id: OWNER_ID,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    firstName: "ada",
    lastName: "lovelace",
    email: "ada@example.test",
    phoneNumber: null,
    password: null,
  } as User;
}

function makeTarget(): User {
  return { ...makeOwner(), id: TARGET_ID, firstName: "grace", lastName: "hopper", email: "grace@example.test" };
}

function makeGroup(overrides: Partial<Group> = {}): Group {
  return {
    id: GROUP_ID,
    name: "Kitchen",
    userId: OWNER_ID,
    isPrimary: false,
    accessIds: [],
    ...overrides,
  } as Group;
}

beforeEach(() => {
  state.groups = [makeGroup()];
  state.users = [];
  // The owner's failed lookups are counted under one key, so it is cleared before each test.
  clearFailures(`add-member:${OWNER_ID}`);
  for (const fn of [
    groupsGet,
    getUser,
    usersGetByIds,
    giveGroupAccess,
    changeGroupOwner,
    deleteGroup,
    newGroup,
    removeGroupAccess,
    setGroupName,
  ]) {
    fn.mock.resetCalls();
  }
});

describe("addMember", () => {
  it("gives the generic message for a name that is not registered", async () => {
    await assert.rejects(
      addMember(makeOwner(), GROUP_ID, "Nobody", "Here"),
      (err: unknown) => err instanceof GroupError && err.message === ADD_MEMBER_GENERIC,
    );
    assert.equal(giveGroupAccess.mock.callCount(), 0);
  });

  it("gives the same generic message for a member who is already in the group", async () => {
    state.groups = [makeGroup({ accessIds: [TARGET_ID] })];
    state.users = [makeTarget()];
    await assert.rejects(
      addMember(makeOwner(), GROUP_ID, "Grace", "Hopper"),
      (err: unknown) => err instanceof GroupError && err.message === ADD_MEMBER_GENERIC,
    );
    assert.equal(giveGroupAccess.mock.callCount(), 0);
  });

  it("gives the registered user access to the group when the name matches", async () => {
    const target = makeTarget();
    state.users = [target];
    await addMember(makeOwner(), GROUP_ID, "Grace", "Hopper");
    assert.equal(giveGroupAccess.mock.callCount(), 1);
    assert.deepEqual(giveGroupAccess.mock.calls[0].arguments, [target, state.groups[0]]);
  });

  it("blocks add-member after five failed lookups, even for a registered name", async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await assert.rejects(
        addMember(makeOwner(), GROUP_ID, "Nobody", "Here"),
        (err: unknown) => err instanceof GroupError && err.message === ADD_MEMBER_GENERIC,
      );
    }
    state.users = [makeTarget()];
    await assert.rejects(
      addMember(makeOwner(), GROUP_ID, "Grace", "Hopper"),
      (err: unknown) => err instanceof GroupError && err.message === ADD_MEMBER_BLOCKED,
    );
    assert.equal(giveGroupAccess.mock.callCount(), 0);
  });

  it("does not count successful adds toward the limit", async () => {
    state.users = [makeTarget()];
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      await addMember(makeOwner(), GROUP_ID, "Grace", "Hopper");
    }
    await assert.rejects(
      addMember(makeOwner(), GROUP_ID, "Nobody", "Here"),
      (err: unknown) => err instanceof GroupError && err.message === ADD_MEMBER_GENERIC,
    );
    assert.equal(giveGroupAccess.mock.callCount(), 6);
  });

  it("refuses to add a member to the owner's primary group and gives no access", async () => {
    state.groups = [makeGroup({ id: PRIMARY_ID, name: "Home", isPrimary: true })];
    state.users = [makeTarget()];
    await assert.rejects(
      addMember(makeOwner(), PRIMARY_ID, "Grace", "Hopper"),
      (err: unknown) => err instanceof GroupError && err.message === PRIMARY_GROUP_NO_MEMBERS,
    );
    assert.equal(giveGroupAccess.mock.callCount(), 0);
  });
});

describe("renameGroup", () => {
  it("rejects a name that matches the current name", async () => {
    await assert.rejects(
      renameGroup(makeOwner(), GROUP_ID, "Kitchen"),
      (err: unknown) => err instanceof GroupError && err.message === GROUP_NAME_UNCHANGED,
    );
    assert.equal(setGroupName.mock.callCount(), 0);
  });

  it("rejects a name longer than the group name limit", async () => {
    await assert.rejects(
      renameGroup(makeOwner(), GROUP_ID, "a".repeat(33)),
      (err: unknown) => err instanceof GroupError && err.message === groupNameTooLong(32),
    );
    assert.equal(setGroupName.mock.callCount(), 0);
  });

  it("renames an owned group to the new name", async () => {
    await renameGroup(makeOwner(), GROUP_ID, "Pantry Shelf");
    assert.equal(setGroupName.mock.callCount(), 1);
    assert.deepEqual(setGroupName.mock.calls[0].arguments, [state.groups[0], "Pantry Shelf"]);
  });

  it("refuses to rename a group the user only belongs to", async () => {
    state.groups = [makeGroup({ id: JOINED_ID, name: "Office", userId: OTHER_OWNER_ID, accessIds: [OWNER_ID] })];
    await assert.rejects(
      renameGroup(makeOwner(), JOINED_ID, "New Name"),
      (err: unknown) => err instanceof GroupError && err.message === GROUP_OWNER_ONLY,
    );
    assert.equal(setGroupName.mock.callCount(), 0);
  });
});

describe("removeGroup", () => {
  it("refuses to delete the primary group", async () => {
    state.groups = [makeGroup({ id: PRIMARY_ID, name: "Home", isPrimary: true })];
    await assert.rejects(
      removeGroup(makeOwner(), PRIMARY_ID, "Home"),
      (err: unknown) => err instanceof GroupError && err.message === INITIAL_GROUP_NO_DELETE,
    );
    assert.equal(deleteGroup.mock.callCount(), 0);
  });

  it("refuses a confirmation that does not match the group name exactly", async () => {
    await assert.rejects(
      removeGroup(makeOwner(), GROUP_ID, "kitchen"),
      (err: unknown) => err instanceof GroupError && err.message === CONFIRM_GROUP_NAME,
    );
    assert.equal(deleteGroup.mock.callCount(), 0);
  });

  it("deletes the group when the confirmation matches the name", async () => {
    const owner = makeOwner();
    await removeGroup(owner, GROUP_ID, " Kitchen ");
    assert.equal(deleteGroup.mock.callCount(), 1);
    assert.deepEqual(deleteGroup.mock.calls[0].arguments, [owner, state.groups[0]]);
  });
});

describe("changeOwner", () => {
  it("refuses to change the owner of the primary group", async () => {
    state.groups = [makeGroup({ id: PRIMARY_ID, isPrimary: true, accessIds: [TARGET_ID] })];
    state.users = [makeTarget()];
    await assert.rejects(
      changeOwner(makeOwner(), PRIMARY_ID, TARGET_ID),
      (err: unknown) => err instanceof GroupError && err.message === INITIAL_GROUP_NO_OWNER_CHANGE,
    );
    assert.equal(changeGroupOwner.mock.callCount(), 0);
  });

  it("refuses a new owner who is not a member of the group", async () => {
    state.users = [makeTarget()];
    await assert.rejects(
      changeOwner(makeOwner(), GROUP_ID, TARGET_ID),
      (err: unknown) => err instanceof GroupError && err.message === CHOOSE_NEW_OWNER,
    );
    assert.equal(changeGroupOwner.mock.callCount(), 0);
  });

  it("throws OWNER_NOT_CHANGED when the query returns nothing", async () => {
    state.groups = [makeGroup({ accessIds: [TARGET_ID] })];
    state.users = [makeTarget()];
    changeGroupOwner.mock.mockImplementationOnce(async () => []);
    await assert.rejects(
      changeOwner(makeOwner(), GROUP_ID, TARGET_ID),
      (err: unknown) => err instanceof GroupError && err.message === OWNER_NOT_CHANGED,
    );
  });

  it("calls changeGroupOwner with the new owner and the group on success", async () => {
    const owner = makeOwner();
    const target = makeTarget();
    state.groups = [makeGroup({ accessIds: [TARGET_ID] })];
    state.users = [target];
    await changeOwner(owner, GROUP_ID, TARGET_ID);
    assert.equal(changeGroupOwner.mock.callCount(), 1);
    assert.deepEqual(changeGroupOwner.mock.calls[0].arguments, [owner, target, state.groups[0]]);
  });
});

describe("removeMember", () => {
  it("refuses a user who is not a member of the group", async () => {
    state.users = [makeTarget()];
    await assert.rejects(
      removeMember(makeOwner(), GROUP_ID, TARGET_ID),
      (err: unknown) => err instanceof GroupError && err.message === NOT_A_GROUP_MEMBER,
    );
    assert.equal(removeGroupAccess.mock.callCount(), 0);
  });

  it("removes access for a member of the group", async () => {
    const target = makeTarget();
    state.groups = [makeGroup({ accessIds: [TARGET_ID] })];
    state.users = [target];
    await removeMember(makeOwner(), GROUP_ID, TARGET_ID);
    assert.equal(removeGroupAccess.mock.callCount(), 1);
    assert.deepEqual(removeGroupAccess.mock.calls[0].arguments, [target, state.groups[0]]);
  });
});

import { changeGroupOwner } from "../db/queries/changegroupowner.js";
import { deleteGroup } from "../db/queries/groupdelete.js";
import { giveGroupAccess } from "../db/queries/givegroupaccess.js";
import { groupsGet } from "../db/queries/groupsget.js";
import { newGroup } from "../db/queries/newgroup.js";
import { removeGroupAccess } from "../db/queries/removegroupaccess.js";
import { setGroupName } from "../db/queries/setgroupname.js";
import { getUser } from "../db/queries/userget.js";
import { usersGetByIds } from "../db/queries/usersbyids.js";
import type { Group, User } from "../db/schema.js";
import { isBlocked, recordFailure } from "../auth/rateLimit.js";
import {
  ADD_MEMBER_BLOCKED,
  ADD_MEMBER_GENERIC,
  CHOOSE_NEW_OWNER,
  CONFIRM_GROUP_NAME,
  ENTER_FIRST_AND_LAST_NAME,
  ENTER_GROUP_NAME,
  GROUP_NAME_CHARACTERS,
  GROUP_NAME_UNCHANGED,
  GROUP_NOT_FOUND,
  GROUP_OWNER_ONLY,
  GroupError,
  groupNameTooLong,
  INITIAL_GROUP_NO_DELETE,
  INITIAL_GROUP_NO_OWNER_CHANGE,
  NAME_LETTERS_ONLY,
  NOT_A_GROUP_MEMBER,
  OWNER_NOT_CHANGED,
  PRIMARY_GROUP_NO_MEMBERS,
  USER_NO_LONGER_EXISTS,
} from "../../errors.js";
import { MAX_GROUP_NAME_LENGTH } from "../limits.js";

// Same rule as account names: single words of lowercase ASCII letters.
const NAME_REGEX = /^[a-z]+$/;

// The same characters the groups_name_format check allows.
export const GROUP_NAME_REGEX = /^[A-Za-z0-9 '"#&,]+$/;

export type GroupLists = { owned: Group[]; joined: Group[] };

export type GroupPage = GroupLists & {
  selected?: { group: Group; isOwner: boolean; owner: User; members: User[] };
};

// Groups the user owns, then groups the user only belongs to. Each list is sorted by name.
export async function listGroups(user: User): Promise<GroupLists> {
  const all = await groupsGet(user);
  const byName = (a: Group, b: Group) => a.name.localeCompare(b.name);
  return {
    owned: all.filter((group) => group.userId === user.id).sort(byName),
    joined: all.filter((group) => group.userId !== user.id).sort(byName),
  };
}

// The group to show: the requested one when the user can see it, else the first owned group,
// then the first joined group.
export function selectGroup(lists: GroupLists, groupId: string | undefined): Group | undefined {
  return [...lists.owned, ...lists.joined].find((g) => g.id === groupId) ?? lists.owned[0] ?? lists.joined[0];
}

// Returns the group only when the user owns it. A group the user merely belongs to is
// reported as read-only, and anything else as not found.
async function ownedGroup(user: User, groupId: string): Promise<Group> {
  const { owned, joined } = await listGroups(user);
  const group = owned.find((g) => g.id === groupId);
  if (group) {
    return group;
  }
  if (joined.some((g) => g.id === groupId)) {
    throw new GroupError(GROUP_OWNER_ONLY);
  }
  throw new GroupError(GROUP_NOT_FOUND);
}

// Loads the side lists and the selected group. Without a valid selection, the first owned
// group is shown, then the first joined group.
export async function loadGroupPage(user: User, groupId: string | undefined): Promise<GroupPage> {
  const lists = await listGroups(user);
  const group = selectGroup(lists, groupId);
  if (!group) {
    return lists;
  }
  const people = await usersGetByIds([group.userId, ...group.accessIds]);
  const owner = people.find((person) => person.id === group.userId);
  if (!owner) {
    throw new Error(`Owner of group ${group.id} was not found`);
  }
  const members = people
    .filter((person) => person.id !== group.userId)
    .sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`));
  return { ...lists, selected: { group, isOwner: group.userId === user.id, owner, members } };
}

// Returns the trimmed name, or throws a GroupError with the reason it is not allowed.
export function parseGroupName(input: string): string {
  const name = input.trim();
  if (!name) {
    throw new GroupError(ENTER_GROUP_NAME);
  }
  if (name.length > MAX_GROUP_NAME_LENGTH) {
    throw new GroupError(groupNameTooLong(MAX_GROUP_NAME_LENGTH));
  }
  if (!GROUP_NAME_REGEX.test(name)) {
    throw new GroupError(GROUP_NAME_CHARACTERS);
  }
  return name;
}

export async function renameGroup(user: User, groupId: string, input: string): Promise<void> {
  const group = await ownedGroup(user, groupId);
  const name = parseGroupName(input);
  if (name === group.name) {
    throw new GroupError(GROUP_NAME_UNCHANGED);
  }
  await setGroupName(group, name);
}

// Any user can create a group. Groups created this way are not primary, so they can be deleted.
export async function createGroup(user: User, input: string): Promise<Group> {
  const [group] = await newGroup(user, parseGroupName(input));
  return group;
}

export async function addMember(user: User, groupId: string, firstInput: string, lastInput: string): Promise<void> {
  const group = await ownedGroup(user, groupId);
  // A primary group belongs to its owner alone, so deleting the account never removes other people's access.
  if (group.isPrimary) {
    throw new GroupError(PRIMARY_GROUP_NO_MEMBERS);
  }
  const firstName = firstInput.trim().toLowerCase();
  const lastName = lastInput.trim().toLowerCase();
  if (!firstName || !lastName) {
    throw new GroupError(ENTER_FIRST_AND_LAST_NAME);
  }
  if (!NAME_REGEX.test(firstName) || !NAME_REGEX.test(lastName)) {
    throw new GroupError(NAME_LETTERS_ONLY);
  }
  // Each failed lookup counts against the owner, so the name lookup cannot be run at volume.
  const limitKey = `add-member:${user.id}`;
  if (isBlocked(limitKey)) {
    throw new GroupError(ADD_MEMBER_BLOCKED);
  }
  const target = await getUser(firstName, lastName);
  if (!target || target.id === group.userId || group.accessIds.includes(target.id)) {
    recordFailure(limitKey);
    throw new GroupError(ADD_MEMBER_GENERIC);
  }
  await giveGroupAccess(target, group);
}

export async function removeMember(user: User, groupId: string, memberId: string): Promise<void> {
  const group = await ownedGroup(user, groupId);
  if (!group.accessIds.includes(memberId)) {
    throw new GroupError(NOT_A_GROUP_MEMBER);
  }
  const [member] = await usersGetByIds([memberId]);
  if (!member) {
    throw new GroupError(USER_NO_LONGER_EXISTS);
  }
  await removeGroupAccess(member, group);
}

// The new owner must already be a member. The former owner stays in the group as a member.
export async function changeOwner(user: User, groupId: string, newOwnerId: string): Promise<void> {
  const group = await ownedGroup(user, groupId);
  if (group.isPrimary) {
    throw new GroupError(INITIAL_GROUP_NO_OWNER_CHANGE);
  }
  if (!group.accessIds.includes(newOwnerId)) {
    throw new GroupError(CHOOSE_NEW_OWNER);
  }
  const [newOwner] = await usersGetByIds([newOwnerId]);
  if (!newOwner) {
    throw new GroupError(USER_NO_LONGER_EXISTS);
  }
  const updated = await changeGroupOwner(user, newOwner, group);
  if (!updated?.length) {
    throw new GroupError(OWNER_NOT_CHANGED);
  }
}

// The initial group cannot be deleted. Any other group can be, once its owner types its name
// exactly, because deleting also removes the group's food items.
export async function removeGroup(user: User, groupId: string, confirmation: string): Promise<void> {
  const group = await ownedGroup(user, groupId);
  if (group.isPrimary) {
    throw new GroupError(INITIAL_GROUP_NO_DELETE);
  }
  if (confirmation.trim() !== group.name) {
    throw new GroupError(CONFIRM_GROUP_NAME);
  }
  await deleteGroup(user, group);
}

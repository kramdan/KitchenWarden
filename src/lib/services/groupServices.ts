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

// A rule violation. The message is written to be shown to the user as-is.
export class GroupError extends Error {}

// Same rule as account names: single words of lowercase ASCII letters.
const NAME_REGEX = /^[a-z]+$/;

export const MAX_GROUP_NAME_LENGTH = 32;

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

// Returns the group only when the user owns it. A group the user merely belongs to is
// reported as read-only, and anything else as not found.
async function ownedGroup(user: User, groupId: string): Promise<Group> {
  const { owned, joined } = await listGroups(user);
  const group = owned.find((g) => g.id === groupId);
  if (group) {
    return group;
  }
  if (joined.some((g) => g.id === groupId)) {
    throw new GroupError("Only the group owner can change this group.");
  }
  throw new GroupError("Group not found.");
}

// Loads the side lists and the selected group. Without a valid selection, the first owned
// group is shown, then the first joined group.
export async function loadGroupPage(user: User, groupId: string | undefined): Promise<GroupPage> {
  const lists = await listGroups(user);
  const group =
    [...lists.owned, ...lists.joined].find((g) => g.id === groupId) ??
    lists.owned[0] ??
    lists.joined[0];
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
    throw new GroupError("Enter a group name.");
  }
  if (name.length > MAX_GROUP_NAME_LENGTH) {
    throw new GroupError(`Group names can be at most ${MAX_GROUP_NAME_LENGTH} characters.`);
  }
  if (!GROUP_NAME_REGEX.test(name)) {
    throw new GroupError("Group names may use letters, numbers, spaces, and these characters: ' \" # & ,");
  }
  return name;
}

export async function renameGroup(user: User, groupId: string, input: string): Promise<void> {
  const group = await ownedGroup(user, groupId);
  const name = parseGroupName(input);
  if (name === group.name) {
    throw new GroupError("Name matches the current name.");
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
  const firstName = firstInput.trim().toLowerCase();
  const lastName = lastInput.trim().toLowerCase();
  if (!firstName || !lastName) {
    throw new GroupError("Enter a first name and a last name.");
  }
  if (!NAME_REGEX.test(firstName) || !NAME_REGEX.test(lastName)) {
    throw new GroupError("Names may only contain letters (a-z).");
  }
  const target = await getUser(firstName, lastName);
  if (!target) {
    throw new GroupError(`No user named "${firstName} ${lastName}".`);
  }
  if (target.id === group.userId || group.accessIds.includes(target.id)) {
    throw new GroupError(`${firstName} ${lastName} is already in this group.`);
  }
  await giveGroupAccess(target, group);
}

export async function removeMember(user: User, groupId: string, memberId: string): Promise<void> {
  const group = await ownedGroup(user, groupId);
  if (!group.accessIds.includes(memberId)) {
    throw new GroupError("That user is not a member of this group.");
  }
  const [member] = await usersGetByIds([memberId]);
  if (!member) {
    throw new GroupError("That user no longer exists.");
  }
  await removeGroupAccess(member, group);
}

// The new owner must already be a member. The former owner stays in the group as a member.
export async function changeOwner(user: User, groupId: string, newOwnerId: string): Promise<void> {
  const group = await ownedGroup(user, groupId);
  if (group.isPrimary) {
    throw new GroupError("The initial group cannot change owner.");
  }
  if (!group.accessIds.includes(newOwnerId)) {
    throw new GroupError("Choose a member of this group as the new owner.");
  }
  const [newOwner] = await usersGetByIds([newOwnerId]);
  if (!newOwner) {
    throw new GroupError("That user no longer exists.");
  }
  const updated = await changeGroupOwner(user, newOwner, group);
  if (!updated?.length) {
    throw new GroupError("The owner could not be changed. Reload the page and try again.");
  }
}

// The initial group cannot be deleted. Any other group can be, once its owner types its name
// exactly, because deleting also removes the group's food items.
export async function removeGroup(user: User, groupId: string, confirmation: string): Promise<void> {
  const group = await ownedGroup(user, groupId);
  if (group.isPrimary) {
    throw new GroupError("A user's initial group cannot be deleted.");
  }
  if (confirmation.trim() !== group.name) {
    throw new GroupError("Type the group name exactly to confirm deletion.");
  }
  await deleteGroup(user, group);
}

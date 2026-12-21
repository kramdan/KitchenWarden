import { getUser, getUserByEmail } from "../db/queries/userget.js";
import { createUser } from "../db/queries/users.js";
import { setEmail } from "../db/queries/setEmail.js";
import { setPhone } from "../db/queries/setPhone.js";
import { setPassword } from "../db/queries/setPassword.js";
import { changeGroupOwner } from "../db/queries/changegroupowner.js";
import { groupsGet } from "../db/queries/groupsget.js";
import { deleteUsers } from "../db/queries/userdelete.js";
import { usersGetByIds } from "../db/queries/usersbyids.js";
import type { Group, User } from "../db/schema.js";
import { clearFailures, isBlocked, recordFailure } from "../auth/rateLimit.js";
import { hashPassword, verifyPassword } from "../password.js";
import {
  AccountError,
  chooseNewOwner,
  EMAIL_IN_USE,
  EMAIL_UNCHANGED,
  ENTER_FULL_NAME_SPACED,
  ENTER_VALID_EMAIL,
  ENTER_YOUR_NAME,
  emailTooLong,
  NAME_LETTERS_ONLY,
  NOT_A_VALID_EMAIL,
  NOT_A_VALID_PHONE,
  OWNER_NOT_CHANGED,
  PASSWORD_BLOCKED,
  PASSWORD_INCORRECT,
  passwordLengthRule,
  PHONE_IN_USE,
  PHONE_UNCHANGED,
  REGISTRATION_FAILED,
  SET_PASSWORD_BEFORE_DELETE,
  SET_PASSWORD_FIRST,
} from "../../errors.js";
import { MAX_EMAIL_LENGTH, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../limits.js";

// Names are single words of ASCII letters. They are stored in lowercase.
export const NAME_REGEX = /^[a-z]+$/;

// Practical email check: local part (no leading, trailing, or doubled dots),
// "@", one or more dot-separated domain labels, and a top-level domain of 2+ letters.
export const EMAIL_REGEX = /^[A-Za-z0-9_%+-]+(?:\.[A-Za-z0-9_%+-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

// Ten digits with no country code (e.g. 7036878555). Area code and exchange must start with 2-9.
export const PHONE_REGEX = /^[2-9]\d{2}[2-9]\d{6}$/;

export type FullName = { firstName: string; lastName: string };

export type NewAccount = {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
};

// Parses "First Last" into lowercase parts. Throws AccountError unless the input is
// exactly two letter-only words.
export function parseFullName(input: string): FullName {
  const parts = input.trim().toLowerCase().split(/\s+/);
  if (parts.length !== 2) {
    throw new AccountError(ENTER_FULL_NAME_SPACED);
  }
  const [firstName, lastName] = parts;
  if (!NAME_REGEX.test(firstName) || !NAME_REGEX.test(lastName)) {
    throw new AccountError(NAME_LETTERS_ONLY);
  }
  return { firstName, lastName };
}

function assertPasswordLength(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new AccountError(passwordLengthRule(MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH));
  }
}

// Email is required at registration. Names are stored in lowercase, and so is the email.
export async function registerAccount(input: NewAccount): Promise<User> {
  const firstName = input.firstName.trim().toLowerCase();
  const lastName = input.lastName.trim().toLowerCase();
  if (!firstName || !lastName) {
    throw new AccountError(ENTER_YOUR_NAME);
  }
  if (!NAME_REGEX.test(firstName) || !NAME_REGEX.test(lastName)) {
    throw new AccountError(NAME_LETTERS_ONLY);
  }
  const email = input.email.trim().toLowerCase();
  // Checked before the email is used for anything else, so an overlong value costs nothing.
  if (email.length > MAX_EMAIL_LENGTH) {
    throw new AccountError(emailTooLong(MAX_EMAIL_LENGTH));
  }
  if (!EMAIL_REGEX.test(email)) {
    throw new AccountError(ENTER_VALID_EMAIL);
  }
  assertPasswordLength(input.password);
  // Both outcomes hash the password first, so a taken email or name takes as long as a new account.
  // A taken email or name also gets the same message, so a sign-up cannot show which one is registered.
  const taken = (await getUserByEmail(email)) || (await getUser(firstName, lastName));
  const hash = await hashPassword(input.password);
  if (taken) {
    throw new AccountError(REGISTRATION_FAILED);
  }
  const created = await createUser(firstName, lastName, email, hash);
  if (!created) {
    throw new AccountError(REGISTRATION_FAILED);
  }
  return created;
}

// Dummy hash for unknown emails, so the response time does not reveal which emails exist.
let dummyHashPromise: Promise<string> | undefined;
function dummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword("dummy-password-for-timing");
  return dummyHashPromise;
}

// Returns the user when the email and password match. Accounts without a password cannot
// sign in on the web.
export async function authenticate(email: string, password: string): Promise<User | undefined> {
  const user = await getUserByEmail(email.trim().toLowerCase());
  if (!user || !user.password) {
    await verifyPassword(password, await dummyHash());
    return undefined;
  }
  return (await passwordMatches(user, password)) ? user : undefined;
}

export async function changePassword(
  user: User,
  newPassword: string,
  currentPassword?: string,
): Promise<void> {
  assertPasswordLength(newPassword);
  if (user.password) {
    if (currentPassword === undefined || !(await passwordMatches(user, currentPassword))) {
      throw new AccountError(PASSWORD_INCORRECT);
    }
  }
  await setPassword(user, await hashPassword(newPassword));
}

export async function changeEmail(user: User, newEmail: string, currentPassword: string): Promise<User> {
  if (!user.password) {
    throw new AccountError(SET_PASSWORD_FIRST);
  }
  if (!(await passwordMatches(user, currentPassword))) {
    throw new AccountError(PASSWORD_INCORRECT);
  }
  const email = newEmail.trim().toLowerCase();
  if (email.length > MAX_EMAIL_LENGTH) {
    throw new AccountError(emailTooLong(MAX_EMAIL_LENGTH));
  }
  if (!EMAIL_REGEX.test(email)) {
    throw new AccountError(NOT_A_VALID_EMAIL);
  }
  if (email === user.email) {
    throw new AccountError(EMAIL_UNCHANGED);
  }
  try {
    return await setEmail(user, email);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AccountError(EMAIL_IN_USE);
    }
    throw error;
  }
}

export async function changePhone(user: User, newPhone: string, currentPassword: string): Promise<User> {
  if (!user.password) {
    throw new AccountError(SET_PASSWORD_FIRST);
  }
  if (!(await passwordMatches(user, currentPassword))) {
    throw new AccountError(PASSWORD_INCORRECT);
  }
  const phone = newPhone.trim();
  if (user.phoneNumber === phone) {
    throw new AccountError(PHONE_UNCHANGED);
  }
  if (!PHONE_REGEX.test(phone)) {
    throw new AccountError(NOT_A_VALID_PHONE);
  }
  try {
    return await setPhone(user, phone);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AccountError(PHONE_IN_USE);
    }
    throw error;
  }
}

// Every password check on an account shares one limit, keyed by the account, so no route, address,
// or session gives a fresh budget. A blocked account is refused even with the right password.
async function passwordMatches(user: User, password: string): Promise<boolean> {
  const key = `account:${user.id}`;
  if (isBlocked(key)) {
    throw new AccountError(PASSWORD_BLOCKED);
  }
  const matches = !!user.password && (await verifyPassword(password, user.password));
  if (matches) {
    clearFailures(key);
  } else {
    recordFailure(key);
  }
  return matches;
}

// A group the user owns other than their initial group, with the members who could take it over.
export type GroupHandOver = { group: Group; members: User[] };

export async function groupsToHandOver(user: User): Promise<GroupHandOver[]> {
  const owned = (await groupsGet(user))
    .filter((group) => group.userId === user.id && !group.isPrimary)
    .sort((a, b) => a.name.localeCompare(b.name));
  return Promise.all(
    owned.map(async (group) => ({ group, members: await usersGetByIds(group.accessIds) })),
  );
}

// Deleting an account first needs a new owner for each group it shares with other members. The
// new owner is picked from that group's members. Ownership moves before the user is removed.
export async function deleteAccount(
  user: User,
  currentPassword: string,
  newOwnerIds: Record<string, string>,
): Promise<void> {
  if (!user.password) {
    throw new AccountError(SET_PASSWORD_BEFORE_DELETE);
  }
  if (!(await passwordMatches(user, currentPassword))) {
    throw new AccountError(PASSWORD_INCORRECT);
  }
  // A group with no other members is removed by the cascade when the user is deleted, so only
  // groups with members need a new owner.
  const transfers = (await groupsToHandOver(user))
    .filter(({ members }) => members.length > 0)
    .map(({ group, members }) => {
      const newOwner = members.find((member) => member.id === newOwnerIds[group.id]);
      if (!newOwner) {
        throw new AccountError(chooseNewOwner(group.name));
      }
      return { group, newOwner };
    });
  for (const { group, newOwner } of transfers) {
    const updated = await changeGroupOwner(user, newOwner, group);
    if (!updated?.length) {
      throw new AccountError(OWNER_NOT_CHANGED);
    }
  }
  await deleteUsers(user);
}

// Postgres unique_violation (23505). The driver may wrap it, so check the cause too.
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const direct = (error as { code?: unknown }).code;
  const cause = (error as { cause?: unknown }).cause;
  const nested =
    typeof cause === "object" && cause !== null ? (cause as { code?: unknown }).code : undefined;
  return direct === "23505" || nested === "23505";
}

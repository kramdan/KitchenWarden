import { getUser, getUserByEmail } from "../db/queries/userget.js";
import { createUser } from "../db/queries/users.js";
import { setEmail } from "../db/queries/setEmail.js";
import { setPhone } from "../db/queries/setPhone.js";
import { setPassword } from "../db/queries/setPassword.js";
import { deleteUsers } from "../db/queries/userdelete.js";
import type { User } from "../db/schema.js";
import { hashPassword, verifyPassword } from "../password.js";
import {
  AccountError,
  alreadyRegistered,
  EMAIL_IN_USE,
  EMAIL_UNCHANGED,
  ENTER_FULL_NAME_SPACED,
  ENTER_VALID_EMAIL,
  ENTER_YOUR_NAME,
  NAME_LETTERS_ONLY,
  NOT_A_VALID_EMAIL,
  NOT_A_VALID_PHONE,
  PASSWORD_INCORRECT,
  passwordLengthRule,
  PHONE_IN_USE,
  PHONE_UNCHANGED,
  SET_PASSWORD_BEFORE_DELETE,
  SET_PASSWORD_FIRST,
} from "../../errors.js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../limits.js";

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
  if (!EMAIL_REGEX.test(email)) {
    throw new AccountError(ENTER_VALID_EMAIL);
  }
  assertPasswordLength(input.password);
  if (await getUserByEmail(email)) {
    throw new AccountError(EMAIL_IN_USE);
  }
  if (await getUser(firstName, lastName)) {
    throw new AccountError(alreadyRegistered(firstName, lastName));
  }
  const created = await createUser(firstName, lastName, email, await hashPassword(input.password));
  if (!created) {
    throw new AccountError(alreadyRegistered(firstName, lastName));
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
  return (await verifyPassword(password, user.password)) ? user : undefined;
}

export async function changePassword(
  user: User,
  newPassword: string,
  currentPassword?: string,
): Promise<void> {
  assertPasswordLength(newPassword);
  if (user.password) {
    if (currentPassword === undefined || !(await verifyPassword(currentPassword, user.password))) {
      throw new AccountError(PASSWORD_INCORRECT);
    }
  }
  await setPassword(user, await hashPassword(newPassword));
}

export async function changeEmail(user: User, newEmail: string): Promise<User> {
  if (!user.password) {
    throw new AccountError(SET_PASSWORD_FIRST);
  }
  const email = newEmail.trim().toLowerCase();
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

export async function changePhone(user: User, newPhone: string): Promise<User> {
  if (!user.password) {
    throw new AccountError(SET_PASSWORD_FIRST);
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

export async function deleteAccount(user: User, currentPassword: string): Promise<void> {
  if (!user.password) {
    throw new AccountError(SET_PASSWORD_BEFORE_DELETE);
  }
  if (!(await verifyPassword(currentPassword, user.password))) {
    throw new AccountError(PASSWORD_INCORRECT);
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

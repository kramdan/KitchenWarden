import { CONFIRM_PASSWORD_JS, csrfField, errorLine, escapeHtml, noticeLine, renderPage } from "./layout.js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../lib/limits.js";

// The fields this page needs. The password hash never reaches a view.
export type AccountView = {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string | null;
};

// A group that needs a new owner before the account can be deleted, and the members to choose from.
export type HandOverView = {
  id: string;
  name: string;
  members: { id: string; name: string }[];
};

export type AccountPageInput = {
  user: AccountView;
  csrfToken: string;
  notice?: string;
  error?: string;
  handOver?: HandOverView[];
};

// One new-owner choice per owned group. A group with no other members cannot be handed over.
function handOverFields(groups: HandOverView[]): string {
  if (groups.length === 0) {
    return "";
  }
  return `<p class="note">Groups you started need a new owner before this account can be deleted.</p>${groups
    .map((group) =>
      group.members.length === 0
        ? `<p class="note">${escapeHtml(group.name)} has no other members, so it is deleted with this account.</p>`
        : `<label class="field">
            New owner of ${escapeHtml(group.name)}
            <select name="owner_${escapeHtml(group.id)}" required>
              <option value="">Choose a member</option>
              ${group.members.map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`).join("")}
            </select>
          </label>`,
    )
    .join("")}`;
}

export function renderAccountPage(input: AccountPageInput): string {
  const { user } = input;
  const csrf = csrfField(input.csrfToken);
  const notice = noticeLine(input.notice);
  const error = errorLine(input.error);
  const phone = user.phoneNumber ? escapeHtml(user.phoneNumber) : "Not set";

  return renderPage(
    "Account",
    `<p class="eyebrow">Account</p>
  <h1 class="capitalize">${escapeHtml(`${user.firstName} ${user.lastName}`)}</h1>
  ${notice}
  ${error}
  <div class="cards">
    <article class="card">
      <dl>
        <dt>Email</dt>
        <dd>${escapeHtml(user.email)}</dd>
        <dt>Phone</dt>
        <dd>${phone}</dd>
      </dl>
    </article>
    <article class="card">
      <h2>Change email</h2>
      <form method="post" action="/account/email">
        ${csrf}
        <label class="field">
          New email
          <input type="email" name="email" autocomplete="email" required>
        </label>
        <label class="field">
          Current password
          <input type="password" name="current_password" autocomplete="current-password" required>
        </label>
        <button class="button" type="submit">Save email</button>
      </form>
    </article>
    <article class="card">
      <h2>Change phone number</h2>
      <form method="post" action="/account/phone">
        ${csrf}
        <label class="field">
          Phone number (10 digits)
          <input type="tel" name="phone" autocomplete="tel-national" pattern="[2-9][0-9]{2}[2-9][0-9]{6}" title="Ten digits, for example 7036878555" required>
        </label>
        <label class="field">
          Current password
          <input type="password" name="current_password" autocomplete="current-password" required>
        </label>
        <button class="button" type="submit">Save phone number</button>
      </form>
    </article>
    <article class="card">
      <h2>Change password</h2>
      <form method="post" action="/account/password">
        ${csrf}
        <label class="field">
          Current password
          <input type="password" name="current_password" autocomplete="current-password" required>
        </label>
        <label class="field">
          New password
          <input type="password" id="password" name="new_password" autocomplete="new-password" minlength="${MIN_PASSWORD_LENGTH}" maxlength="${MAX_PASSWORD_LENGTH}" required>
        </label>
        <label class="field">
          Confirm new password
          <input type="password" id="confirm_password" name="confirm_password" autocomplete="new-password" minlength="${MIN_PASSWORD_LENGTH}" maxlength="${MAX_PASSWORD_LENGTH}" required>
        </label>
        <button class="button" type="submit">Change password</button>
      </form>
    </article>
    <article class="card">
      <h2>Delete account</h2>
      <form method="post" action="/account/delete">
        ${csrf}
        ${handOverFields(input.handOver ?? [])}
        <label class="field">
          Password
          <input type="password" name="password" autocomplete="current-password" required>
        </label>
        <button class="button" type="submit">Delete account</button>
      </form>
    </article>
  </div>
  <script src="${CONFIRM_PASSWORD_JS}" defer></script>`,
    { csrfToken: input.csrfToken },
  );
}

import { csrfField, errorLine, escapeHtml, noticeLine, renderPage } from "./layout.js";
import { MAX_GROUP_NAME_LENGTH } from "../lib/limits.js";

export type GroupLink = { id: string; name: string };

// A person as the page shows them: first and last name, stored in lowercase.
export type GroupPerson = { id: string; name: string };

export type SelectedGroupView = {
  id: string;
  name: string;
  isOwner: boolean;
  isPrimary: boolean;
  owner: GroupPerson;
  members: GroupPerson[];
};

// The fields this page needs. Views never read the request, the database, or the session.
export type GroupPageInput = {
  csrfToken: string;
  owned: GroupLink[];
  joined: GroupLink[];
  selected?: SelectedGroupView;
  notice?: string;
  error?: string;
};

// Names are stored as lowercase letters, so they are shown capitalized.
function displayName(name: string): string {
  return name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

export function renderGroupPage(input: GroupPageInput): string {
  const selected = input.selected;
  return renderPage(
    selected ? selected.name : "Group",
    `<div class="group-page">
    ${membersPanel(selected)}
    ${centerPanel(input, selected)}
    ${groupsPanel(input)}
  </div>`,
    { csrfToken: input.csrfToken },
  );
}

export type NewGroupPageInput = {
  csrfToken: string;
  name?: string;
  error?: string;
};

// The form for a new group. Cancel returns to the group page and changes nothing.
export function renderNewGroupPage(input: NewGroupPageInput): string {
  const csrf = csrfField(input.csrfToken);
  const error = errorLine(input.error);
  return renderPage(
    "New group",
    `<p class="eyebrow">Groups</p>
  <h1>New group</h1>
  ${error}
  <article class="card">
    <form method="post" action="/group/new">
      ${csrf}
      <label class="field">
        Group name (up to ${MAX_GROUP_NAME_LENGTH} characters)
        <input type="text" name="name" value="${escapeHtml(input.name ?? "")}" maxlength="${MAX_GROUP_NAME_LENGTH}" required>
      </label>
      <button class="button" type="submit">Create</button>
      <a class="button-link" href="/group">Cancel</a>
    </form>
  </article>`,
    { csrfToken: input.csrfToken },
  );
}

// Left column: the owner first, then the other members.
function membersPanel(selected: SelectedGroupView | undefined): string {
  const body = selected
    ? `<ul>${[selected.owner, ...selected.members]
        .map((person, index) => {
          const badge = index === 0 ? ` <span class="badge">Owner</span>` : "";
          return `<li>${escapeHtml(displayName(person.name))}${badge}</li>`;
        })
        .join("")}</ul>`
    : `<p class="subtitle">No group selected.</p>`;
  return `<section class="card group-side" aria-labelledby="members-heading">
      <h2 id="members-heading">Members</h2>
      ${body}
    </section>`;
}

// Right column: the groups the user owns at the top, then the groups the user only belongs to.
function groupsPanel(input: GroupPageInput): string {
  const current = input.selected?.id;
  const list = (groups: GroupLink[], empty: string): string =>
    groups.length === 0
      ? `<p class="subtitle">${escapeHtml(empty)}</p>`
      : `<ul>${groups
          .map((group) => {
            const attrs = group.id === current ? ` class="current" aria-current="true"` : "";
            return `<li><a href="/group?group=${escapeHtml(group.id)}"${attrs}>${escapeHtml(group.name)}</a></li>`;
          })
          .join("")}</ul>`;
  return `<section class="card group-side" aria-labelledby="groups-heading">
      <div class="group-side-header">
        <h2 id="groups-heading">Your groups</h2>
        <a class="add-group" href="/group/new" aria-label="Add a group" title="Add a group">+</a>
      </div>
      <h3>Owned by you</h3>
      ${list(input.owned, "You do not own any groups.")}
      <h3>Member of</h3>
      ${list(input.joined, "You are not a member of any other groups.")}
    </section>`;
}

// Centre column: the group title, then four sections. Sections a member may not change are
// greyed out with disabled controls.
function centerPanel(input: GroupPageInput, selected: SelectedGroupView | undefined): string {
  const notice = noticeLine(input.notice);
  const error = errorLine(input.error);

  if (!selected) {
    return `<section class="group-center">
      <p class="eyebrow">Group</p>
      <h1>No group yet</h1>
      <p class="subtitle">You are not in any group.</p>
      ${notice}
      ${error}
    </section>`;
  }

  const csrf = csrfField(input.csrfToken);
  const groupField = `<input type="hidden" name="group_id" value="${escapeHtml(selected.id)}">`;
  const ownerLock = selected.isOwner ? "" : " disabled";
  const hasMembers = selected.members.length > 0;
  const memberLock = selected.isOwner && hasMembers ? "" : " disabled";
  const memberOptions = hasMembers
    ? selected.members
        .map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(displayName(member.name))}</option>`)
        .join("")
    : `<option value="">No other members</option>`;
  const canDelete = selected.isOwner && !selected.isPrimary;
  const deleteLock = canDelete ? "" : " disabled";
  const deleteNote = selected.isPrimary
    ? "This is the initial group for the account, so it cannot be deleted."
    : selected.isOwner
      ? "Deleting removes the group for every member, along with its food items. This cannot be undone."
      : "Only the group owner can delete a group.";
  const canChangeOwner = selected.isOwner && hasMembers && !selected.isPrimary;
  const ownerChangeLock = canChangeOwner ? "" : " disabled";
  const ownerChangeNote = selected.isPrimary
    ? "The initial group cannot change owner."
    : "The new owner must already be a member. You stay in the group as a member.";
  const memberNote = selected.isOwner
    ? ""
    : `<p class="note">You are a member of this group. Only its owner can change it.</p>`;

  return `<section class="group-center">
      <p class="eyebrow">${selected.isOwner ? "Owner" : "Member"}</p>
      <h1 class="group-title">${escapeHtml(selected.name)}</h1>
      ${notice}
      ${error}
      ${memberNote}
      <div class="group-cards">
        <article class="card">
          <h2>Rename group</h2>
          <form method="post" action="/group/rename">
            ${csrf}
            ${groupField}
            <fieldset${ownerLock}>
              <label class="field">
                Group name (up to ${MAX_GROUP_NAME_LENGTH} characters)
                <input type="text" name="name" value="${escapeHtml(selected.name)}" maxlength="${MAX_GROUP_NAME_LENGTH}" required>
              </label>
              <button class="button" type="submit">Rename group</button>
            </fieldset>
          </form>
        </article>
        <article class="card">
          <h2>Manage members</h2>
          ${selected.isPrimary ? `<p class="note">This is the initial group. It belongs to its owner alone.</p>` : ""}
          <form method="post" action="/group/members/add">
            ${csrf}
            ${groupField}
            <fieldset${ownerLock}${selected.isPrimary ? " disabled" : ""}>
              <h3>Add a member</h3>
              <label class="field">
                First name
                <input type="text" name="first_name" autocomplete="off" required>
              </label>
              <label class="field">
                Last name
                <input type="text" name="last_name" autocomplete="off" required>
              </label>
              <button class="button" type="submit">Add member</button>
            </fieldset>
          </form>
          <form method="post" action="/group/members/remove">
            ${csrf}
            ${groupField}
            <fieldset${memberLock}>
              <h3>Remove a member</h3>
              <label class="field">
                Member
                <select name="user_id" required>${memberOptions}</select>
              </label>
              <button class="button" type="submit">Remove member</button>
            </fieldset>
          </form>
        </article>
        <article class="card">
          <h2>Change owner</h2>
          <p class="subtitle">${ownerChangeNote}</p>
          <form method="post" action="/group/owner">
            ${csrf}
            ${groupField}
            <fieldset${ownerChangeLock}>
              <label class="field">
                New owner
                <select name="new_owner_id" required>${memberOptions}</select>
              </label>
              <button class="button" type="submit">Change owner</button>
            </fieldset>
          </form>
        </article>
        <article class="card">
          <h2>Delete group</h2>
          <p class="subtitle">${deleteNote}</p>
          <form method="post" action="/group/delete">
            ${csrf}
            ${groupField}
            <fieldset${deleteLock}>
              <label class="field">
                Type "${escapeHtml(selected.name)}" to confirm
                <input type="text" name="confirm_name" autocomplete="off" required>
              </label>
              <button class="button danger" type="submit">Delete group</button>
            </fieldset>
          </form>
        </article>
      </div>
    </section>`;
}

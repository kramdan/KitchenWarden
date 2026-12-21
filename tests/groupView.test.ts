import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderGroupPage } from "../src/views/group.js";
import type { GroupPageInput } from "../src/views/group.js";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const PRIMARY_GROUP_ID = "88888888-8888-4888-8888-888888888888";

// The owner's initial group, which has no members and belongs to its owner alone.
function primaryGroupInput(): GroupPageInput {
  return {
    csrfToken: "csrf-test",
    owned: [{ id: PRIMARY_GROUP_ID, name: "Home" }],
    joined: [],
    selected: {
      id: PRIMARY_GROUP_ID,
      name: "Home",
      isOwner: true,
      isPrimary: true,
      owner: { id: OWNER_ID, name: "ada lovelace" },
      members: [],
    },
  };
}

describe("group page for the initial group", () => {
  it("disables the add-member fieldset", () => {
    const html = renderGroupPage(primaryGroupInput());
    const addMemberForm = html.match(/<form method="post" action="\/group\/members\/add">[\s\S]*?<\/form>/);
    assert.ok(addMemberForm);
    assert.ok(addMemberForm[0].includes("<fieldset disabled>"));
  });

  it("explains that the initial group belongs to its owner alone", () => {
    const html = renderGroupPage(primaryGroupInput());
    assert.ok(html.includes("This is the initial group. It belongs to its owner alone."));
  });
});

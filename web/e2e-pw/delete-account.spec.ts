import { acceptDialog, expect, say, seed, signIn, test } from "./lib";

// Deleting your own account (STOOP-222): what the page says, and what
// everyone else sees afterwards. The rules themselves are
// covered over HTTP in internal/app/e2e_account_test.go; this is the
// person's side of it.
test("deleting your own account", async ({ browser }) => {
  const { suffix, tokens } = await seed();
  const bName = `bea${suffix}`;
  const A = await (await browser.newContext()).newPage();
  const B = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await signIn(B, tokens.bea);

  await say(B, "remember me");
  await expect(
    A.locator(".message-content", { hasText: "remember me" }),
  ).toBeVisible();

  // A conversation between them, to see it close afterwards.
  const C = await (await browser.newContext()).newPage();
  await signIn(C, tokens.ada);
  await C.locator(".member-row", { hasText: bName }).click();
  await C.locator(".user-card .message-button").click();
  await expect(C).toHaveURL(/\/dm\//);
  await say(C, "still there?");

  // The card says what stays and what goes before asking for anything.
  await B.goto("/profile?tab=security");
  const card = B.locator(".delete-account");
  await expect(card, "the card spells out the consequences").toContainText(
    "Your messages stay",
  );
  // A second click, and no password: this sign-in is recent, which is
  // what confirms it's the person.
  await card.getByRole("button", { name: "Delete my account…" }).click();
  await card.getByRole("button", { name: "Delete my account" }).click();
  await expect(B, "the deleted account lands on the login page").toHaveURL(
    /\/login/,
  );

  // Everyone else: the message is still there, under a name marked deleted,
  // and the person is out of the space.
  const row = A.locator(".message", { hasText: "remember me" });
  await expect(
    row.locator(".deleted-mark"),
    "the author is marked deleted",
  ).toHaveText("(deleted)");
  await expect(row, "…under the username").toContainText(bName);
  await expect(
    A.locator(".member-row", { hasText: bName }),
    "and they are no longer a member",
  ).toHaveCount(0);

  // Their one-to-one conversation, open all along, stays readable but
  // takes no more messages, and says why. They shared a space, so it
  // turns without a reload.
  await expect(
    C.locator(".posting-closed"),
    "the composer gives way to a closed bar",
  ).toHaveText(
    `${bName} deleted their account. You can still read this conversation.`,
  );
  await expect(C.locator(".composer")).toHaveCount(0);
  const mine = C.locator(".message", {
    has: C.locator(".message-content", { hasText: "still there?" }),
  });
  await expect(mine).toBeVisible();
  // Nothing on a message offers a write: no reacting, replying or editing.
  await mine.hover();
  const actions = mine.locator(".message-actions");
  await expect(
    actions.getByRole("button", { name: "Copy link" }),
  ).toBeVisible();
  for (const name of ["Add reaction", "Reply", "Edit"]) {
    await expect(
      actions.getByRole("button", { name, exact: true }),
    ).toHaveCount(0);
  }

  // A server admin can free the username: the one thing the row offers.
  // Deleted accounts are hidden until a filter finds them.
  await C.goto("/admin?tab=accounts");
  const filter = C.getByLabel("Filter accounts");
  await filter.fill(bName);
  const userRow = C.locator(".dt-row", { hasText: `@${bName}` });
  await userRow.locator(`button[aria-label="Actions for @${bName}"]`).click();
  await expect(
    C.locator(".dots-menu button"),
    "a deleted account offers Change username alone",
  ).toHaveText(["Change username"]);
  await C.locator(".dots-menu button", { hasText: "Change username" }).click();
  const nameField = C.locator(".modal[data-dialog] input");
  await expect(nameField).toHaveValue(/^deleted_[0-9a-f]{6}$/);
  const freedAs = await nameField.inputValue();
  await acceptDialog(C);
  await filter.fill(freedAs);
  await expect(
    C.locator(".dt-row", { hasText: `@${freedAs}` }),
    "the account now goes by the offered name",
  ).toHaveCount(1);
  await filter.fill(bName);
  await expect(userRow, "and the old name is free").toHaveCount(0);
});

import { expect, seed, signIn, test } from "./lib";

// A server admin makes a bot in one path of three steps — who it is,
// then one space with what it may do there and the token's name, then the
// token shown once — and gives it a second token from its own page.
test("creating a bot in three steps, then a second token", async ({
  browser,
}) => {
  const { suffix, tokens, space } = await seed({ channels: ["general"] });
  const P = await (await browser.newContext()).newPage();
  await signIn(P, tokens.ada, "/admin?tab=integrations");
  const dialog = P.locator(".modal");
  const username = `deploy${suffix}`;

  await P.locator('[data-section="bots"] button', {
    hasText: "New bot",
  }).click();
  await expect(dialog.locator(".eyebrow")).toHaveText(
    "Step 1 of 3 · Who it is",
  );
  await expect(
    dialog.locator('input[name="bot-username"]'),
    "the first field has the focus",
  ).toBeFocused();
  await dialog.locator('input[name="bot-username"]').fill(username);
  await dialog.locator('input[name="bot-display-name"]').fill("Deploy bot");
  await dialog
    .locator('textarea[name="bot-bio"]')
    .fill("Posts when a deploy starts and finishes.");
  // Enter goes on, as the Next button does.
  await dialog.locator('input[name="bot-display-name"]').press("Enter");

  await expect(dialog.locator(".eyebrow").first()).toHaveText(
    "Step 2 of 3 · Where and what",
  );
  await expect(
    dialog.locator('select[name="bot-token-space"]'),
    "focus moved into the second step",
  ).toBeFocused();
  const boxes = dialog.locator('.token-permissions input[type="checkbox"]');
  await expect(boxes.first()).toBeVisible();
  for (const box of await boxes.all()) {
    await expect(box, "nothing is ticked to begin with").not.toBeChecked();
  }
  await expect(
    dialog.locator(".token-permissions"),
    "invites are never offered to a bot",
  ).not.toContainText("invite");
  await expect(dialog.locator(".token-permissions")).toContainText(
    "Remove and ban members",
  );
  await expect(
    dialog.locator(".token-permissions"),
    "moderation names the space",
  ).toContainText(`Can delete anyone's messages and threads in ${space.name}`);
  await expect(dialog.locator("button.primary")).toBeDisabled();

  await dialog.locator('input[name="bot-token-name"]').fill("CI runner");
  // Ticking what needs Post messages ticks it too.
  await dialog.locator('input[name="bot-permission-announcements"]').check();
  await expect(
    dialog.locator('input[name="bot-permission-post"]'),
  ).toBeChecked();
  await dialog.locator("button.primary", { hasText: "Create bot" }).click();

  await expect(dialog.locator(".modal-header h2")).toHaveText(
    "“CI runner” is ready",
  );
  await expect(dialog.locator(".eyebrow")).toHaveText(
    "Step 3 of 3 · The token",
  );
  await expect(dialog.locator("[data-secret]")).toContainText("stp_bot_");
  await expect(dialog.locator(".token-summary")).toContainText(space.name);
  await expect(dialog.locator(".token-summary")).toContainText(
    "Post messages, Post in announcement channels",
  );
  await expect(dialog).toContainText("A token can't be changed.");
  await dialog.locator("button.primary", { hasText: "Done" }).click();
  await expect(dialog).toHaveCount(0);

  // The list shows who made it and that it runs.
  const row = P.locator(`.dt-row[data-bot="${username}"]`);
  await expect(row).toContainText(`ada${suffix}`);
  await expect(row).toContainText("Active");
  await expect(row).toContainText(space.name);

  // Its page: the token under its space, and a second one minted there.
  await row.locator("button.chip", { hasText: "Open" }).click();
  await expect(P).toHaveURL(/bot=/);
  await expect(P.locator(".settings-title")).toHaveText("Deploy bot");
  await expect(P.locator(".bot-page-head")).toContainText(
    `Created by ada${suffix}`,
  );
  const block = P.locator(".bot-page-block");
  await expect(block.locator('tr[data-token="CI runner"]')).toContainText(
    "Post messages, Post in announcement channels",
  );
  await block.locator("button.chip", { hasText: "New token" }).click();
  await expect(dialog.locator(".modal-header h2")).toHaveText(
    "New token for Deploy bot",
  );
  await expect(dialog.locator('input[name="bot-token-name"]')).toBeFocused();
  await dialog.locator('input[name="bot-token-name"]').fill("Reader");
  await dialog.locator('input[name="bot-permission-report"]').check();
  await expect(
    dialog.locator('input[name="bot-permission-read"]'),
    "reporting brings reading",
  ).toBeChecked();
  await dialog.locator("button.primary", { hasText: "Create token" }).click();
  await expect(dialog.locator(".modal-header h2")).toHaveText(
    "“Reader” is ready",
  );
  await expect(dialog).toContainText(
    `Give this to the tool that acts as Deploy bot in ${space.name}.`,
  );
  await expect(dialog.locator(".token-summary")).toContainText(
    "Read messages, Report messages",
  );
  await dialog.locator("button.primary", { hasText: "Done" }).click();
  await expect(block.locator("tr[data-token]")).toHaveCount(2);
});

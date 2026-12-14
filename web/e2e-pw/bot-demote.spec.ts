import { addBotToSpace, createBot, setServerAdmin } from "../e2e/seed.mjs";
import { acceptDialog, expect, seed, signIn, test } from "./lib";

// Removing someone as a server admin deactivates the bots they made, for
// good. The action had no confirm; now it asks, and lists the bots first.
test("removing a server admin lists their bots first", async ({ browser }) => {
  const { suffix, tokens, ids, space } = await seed({
    users: ["ada", "bea"],
    channels: ["general"],
  });
  await setServerAdmin(tokens.ada, ids.bea, true);
  const bot = await createBot(tokens.bea, `deploy${suffix}`, "Deploy bot");
  await addBotToSpace(tokens.bea, bot, space.id);

  const A = await (await browser.newContext()).newPage();
  // The bots list is slow to come: the confirm waits for it rather than
  // open without the bots.
  let slowReads = 0;
  await A.route(
    "**/stoop.integrations.v1.IntegrationService/ListBots",
    async (route) => {
      slowReads += 1;
      await new Promise((done) => setTimeout(done, 1500));
      await route.continue();
    },
  );
  await signIn(A, tokens.ada, "/admin?tab=accounts");
  const row = A.locator(".dt-row", { hasText: `@bea${suffix}` });
  await row.locator(".dots-menu-button").click();
  await A.locator(".dots-menu button", { hasText: "Remove admin" }).click();

  const dialog = A.locator(".modal[data-dialog=confirm]");
  await expect(dialog.locator(".modal-header h2")).toHaveText(
    `Remove @bea${suffix} as an admin?`,
  );
  await expect(dialog).toContainText(
    "They keep their account, but these bots they created will be deactivated for good.",
  );
  await expect(dialog.locator("li")).toHaveText(`Deploy bot @deploy${suffix}`);
  expect(slowReads, "the list came through the slow route").toBeGreaterThan(0);
  await expect(dialog.locator(".modal-actions .primary")).toHaveText(
    "Remove admin",
  );

  // Cancelling changes nothing.
  await dialog.locator(".modal-actions .chip").click();
  await expect(dialog).toHaveCount(0);
  await A.unroute("**/stoop.integrations.v1.IntegrationService/ListBots");

  // A list that can't be read opens no confirm: the row says why.
  await A.route(
    "**/stoop.integrations.v1.IntegrationService/ListBots",
    (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          code: "unavailable",
          message: "bots unreadable",
        }),
      }),
  );
  await row.locator(".dots-menu-button").click();
  await A.locator(".dots-menu button", { hasText: "Remove admin" }).click();
  await expect(A.getByText("bots unreadable")).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await A.unroute("**/stoop.integrations.v1.IntegrationService/ListBots");
  await row.locator(".dots-menu-button").click();
  await A.locator(".dots-menu button", { hasText: "Remove admin" }).click();
  await acceptDialog(A);
  await expect(dialog).toHaveCount(0);
  await expect(row.locator(".dots-menu-button")).toBeVisible();
  await row.locator(".dots-menu-button").click();
  await expect(
    A.locator(".dots-menu button", { hasText: "Make admin" }),
    "bea is a member now",
  ).toBeVisible();
  await A.keyboard.press("Escape");

  // The bot went with it, and a deactivated bot is never offered back.
  await A.goto("/admin?tab=integrations");
  await A.locator(".dt-hidden-toggle input").check();
  await expect(A.locator(`.dt-row[data-bot="deploy${suffix}"]`)).toContainText(
    "Deactivated",
  );
  await A.goto("/admin?tab=accounts");
  const botRow = A.locator(".dt-row", { hasText: `@deploy${suffix}` });
  await expect(botRow).toBeVisible();
  await expect(botRow.locator(".dots-menu-button")).toHaveCount(0);
});

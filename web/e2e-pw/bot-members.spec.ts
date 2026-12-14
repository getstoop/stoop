import { addBotToSpace, createBot } from "../e2e/seed.mjs";
import { expect, seed, signIn, test } from "./lib";

// A space's member list: a bot's role reads Bot and can't be changed,
// the owner can still kick or ban it, and bots come after people.
test("a bot in the member list", async ({ browser }) => {
  const { suffix, tokens, space } = await seed({
    users: ["ada", "bea"],
    channels: ["general"],
  });
  const bot = await createBot(tokens.ada, `deploy${suffix}`, "Deploy bot");
  await addBotToSpace(tokens.ada, bot, space.id);

  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, `/s/${space.id}/settings?tab=members`);
  const rows = A.locator(".dt-row[data-member]");
  await expect(rows).toHaveCount(3);
  await expect(A.locator(".card").first()).toContainText(
    "A bot's role is always Bot. What it may do here comes from its tokens, listed on its profile.",
  );

  const botRow = A.locator(`.dt-row[data-member="deploy${suffix}"]`);
  await expect(botRow.locator('[data-label="Role"]')).toHaveText("Bot");
  await expect(rows.last(), "bots after people").toHaveAttribute(
    "data-member",
    `deploy${suffix}`,
  );

  await botRow.locator(".dots-menu-button").click();
  const items = A.locator(".dots-menu button");
  await expect(items).toHaveText(["Kick", "Ban"]);
  await A.keyboard.press("Escape");

  // A person keeps the role control.
  await A.locator(
    `.dt-row[data-member="bea${suffix}"] .dots-menu-button`,
  ).click();
  await expect(items.first()).toHaveText("Make admin");
});

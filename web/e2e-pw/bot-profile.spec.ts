import {
  addBotToSpace,
  createBot,
  createBotToken,
  createIncomingWebhook,
  setSpaceRole,
} from "../e2e/seed.mjs";
import { expect, seed, signIn, test } from "./lib";

// A bot's profile: a space's admins see who made it and what it may do
// in the space; an ordinary member sees its name and what it is for, and
// nothing about its permissions.
test("a bot's profile, to a space admin and to a member", async ({
  browser,
}) => {
  const { suffix, tokens, ids, space, channels } = await seed({
    users: ["ada", "bea", "cal"],
    channels: ["general"],
  });
  await setSpaceRole(tokens.ada, space.id, ids.bea, "SPACE_ROLE_ADMIN");
  const bot = await createBot(
    tokens.ada,
    `deploy${suffix}`,
    "Deploy bot",
    "Posts when a deploy starts and finishes.",
  );
  await addBotToSpace(tokens.ada, bot, space.id);
  await createBotToken(tokens.ada, bot, space.id, [
    "PERMISSION_SPACE_READ",
    "PERMISSION_MESSAGES_READ",
  ]);
  await createBotToken(tokens.ada, bot, space.id, ["PERMISSION_MESSAGES_POST"]);
  await createIncomingWebhook(
    tokens.ada,
    channels.general,
    bot,
    "Build status",
  );
  const profile = `/s/${space.id}/u/${bot}`;

  // bea is an admin of the space: the two tokens combined, the webhook,
  // and who added the bot. She runs nothing on the server, so no way to
  // Server admin.
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.bea, profile);
  const page = B.locator(".user-profile");
  await expect(page.locator("h1")).toContainText("Deploy bot");
  await expect(page).toContainText("Posts when a deploy starts and finishes.");
  const access = page.locator(".bot-access");
  await expect(access).toContainText("Read messages, Post messages");
  await expect(access).toContainText(
    "#general, through the webhook “Build status”",
  );
  await expect(page).toContainText(`by ada${suffix}`);
  await expect(page.locator(".user-profile-space .badge")).toHaveText("bot");
  await expect(page.locator("button.link")).toHaveCount(0);

  // cal is an ordinary member: the name and what it is for, no more.
  const C = await (await browser.newContext()).newPage();
  await signIn(C, tokens.cal, profile);
  const theirs = C.locator(".user-profile");
  await expect(theirs.locator("h1")).toContainText("Deploy bot");
  await expect(theirs).toContainText(
    "Posts when a deploy starts and finishes.",
  );
  await expect(theirs.locator(".user-profile-space")).toBeVisible();
  await expect(theirs.locator(".bot-access")).toHaveCount(0);
  await expect(theirs).not.toContainText("It may");
  await expect(theirs).not.toContainText(`by ada${suffix}`);

  // ada runs the server: the same, and the way to the bot's page.
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, profile);
  await expect(A.locator(".bot-access")).toContainText(
    "Read messages, Post messages",
  );
  await A.locator("button.link", { hasText: "Open in Server admin" }).click();
  await expect(A).toHaveURL(new RegExp(`/admin\\?.*bot=${bot}`));
  await expect(A.locator(".settings-title")).toHaveText("Deploy bot");
});

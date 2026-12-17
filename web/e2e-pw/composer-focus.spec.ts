import {
  COMPOSER,
  channelLink,
  expect,
  rowByText,
  say,
  seed,
  signIn,
  test,
} from "./lib";

// Opening a text channel, a conversation or a thread puts the caret in its
// composer, so typing can start at once.
test("the composer takes the caret on opening", async ({ browser }) => {
  const { suffix, tokens, channels } = await seed({
    users: ["ada", "bea"],
    channels: ["general", "random"],
  });
  const A = await (await browser.newContext()).newPage();
  const composer = A.locator(`.channel-view ${COMPOSER}`);
  const panelComposer = A.locator(`.side-panel ${COMPOSER}`);
  const open = async (channel: "general" | "random") => {
    await channelLink(A, channel).click();
    await expect(A).toHaveURL(new RegExp(`/c/${channels[channel]}$`));
  };

  await signIn(A, tokens.ada);
  await open("random");
  await expect(composer, "a text channel's box has the caret").toBeFocused();
  await composer.blur();
  await open("general");
  await expect(composer, "so does the next one opened").toBeFocused();

  await say(A, "a thread to start");
  await composer.blur();
  const row = rowByText(A, "a thread to start");
  await row.hover();
  await row
    .locator('.message-action[aria-label="Reply in thread"]')
    .click();
  await expect(panelComposer, "a thread's box has the caret").toBeFocused();

  await A.locator(".member-row", { hasText: `bea${suffix}` }).click();
  await A.locator(".user-card .message-button").click();
  await expect(A).toHaveURL(/\/dm\//);
  await expect(composer, "a conversation's box has the caret").toBeFocused();
});

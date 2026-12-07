import type { Locator, Page } from "@playwright/test";
import { acceptDialog, expect, seed, sendMessage, signIn, test } from "./lib";

// Blocked people's messages (STOOP-633): once A blocks B, B's messages in
// a channel and in a thread are placeholders on A's page, the earlier
// ones and the ones that arrive after; Show opens one and Hide puts it
// back; a root by B keeps the line that opens its thread; unblocking
// brings everything back; and B's own page shows nothing different.
test("a blocked person's messages are placeholders", async ({ browser }) => {
  const { channels, suffix, tokens } = await seed({ channels: ["general"] });
  const bName = `bea${suffix}`;
  await sendMessage(tokens.bea, channels.general, "bea brought the cups");
  await sendMessage(tokens.ada, channels.general, "ada has the kettle");
  await sendMessage(tokens.bea, channels.general, "bea forgot the spoons");

  const A = await (await browser.newContext()).newPage();
  const B = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await signIn(B, tokens.bea);
  await A.locator(".channel-view .composer .rich-editor-content").waitFor();
  await B.locator(".channel-view .composer .rich-editor-content").waitFor();

  const channel = (page: Page) => page.locator(".channel-view .message-list");
  const panel = (page: Page) => page.locator(".side-panel");
  const placeholders = (within: Locator) => within.locator(".blocked-message");
  const row = (within: Locator, text: string) =>
    within.locator(".message", {
      has: within.page().locator(".message-content", { hasText: text }),
    });
  const sayIn = async (page: Page, where: string, text: string) => {
    await page.locator(`${where} .composer .rich-editor-content`).fill(text);
    await page.keyboard.press("Enter");
  };
  const replyInThread = async (page: Page, text: string, reply: string) => {
    const root = row(channel(page), text);
    await root.hover();
    await root.locator('.message-action[aria-label="Reply in thread"]').click();
    await expect(panel(page)).toBeVisible();
    await sayIn(page, ".side-panel", reply);
    await expect(row(panel(page), reply)).toHaveCount(1);
    await panel(page).locator(".side-panel-close").click();
    await expect(panel(page)).toHaveCount(0);
  };
  // Block and Unblock live in the card's ⋮ menu.
  const blockItem = async (page: Page) => {
    await page.locator(".member-row", { hasText: bName }).click();
    await page.locator(".user-card .dots-menu-button").click();
    return page.locator(".user-card .dots-menu").getByRole("menuitem", {
      name: /^(Block|Unblock)$/,
    });
  };
  // Escape closes the card only once the confirm over it has gone.
  const closeCard = async (page: Page) => {
    await expect(page.locator(".modal[data-dialog]")).toHaveCount(0);
    await expect(async () => {
      await page.keyboard.press("Escape");
      await expect(page.locator(".user-card")).toHaveCount(0, {
        timeout: 500,
      });
    }).toPass();
  };

  await expect(row(channel(A), "the cups")).toHaveCount(1);
  // A thread under B's message with A's reply, and one under A's message
  // with B's reply.
  await replyInThread(A, "the cups", "ada counted six");
  await replyInThread(B, "the kettle", "bea will fill it");
  const kettleLine = row(channel(A), "the kettle").locator(".thread-summary");
  await expect(kettleLine, "A sees B's reply counted").toContainText("1 reply");
  await expect(
    kettleLine.locator(".thread-faces .avatar"),
    "with B's face on the line",
  ).toHaveCount(1);

  // --- A blocks B: the open timeline changes at once ---
  const block = await blockItem(A);
  await expect(block).toHaveText("Block");
  await block.click();
  await expect(
    A.locator(".modal[data-dialog]"),
    "the confirm says what happens in channels",
  ).toContainText("Their messages in channels are hidden from you");
  await acceptDialog(A);

  await expect(
    placeholders(channel(A)),
    "both of B's earlier messages are placeholders",
  ).toHaveCount(2);
  await closeCard(A);
  await expect(placeholders(channel(A)).first()).toContainText(
    "Message from someone you blocked",
  );
  await expect(
    channel(A).getByText("the cups"),
    "with nothing of the message shown",
  ).toHaveCount(0);
  await expect(channel(A).getByText("the spoons")).toHaveCount(0);
  await expect(
    placeholders(channel(A)).locator(
      ".message-author, .message-avatar, .message-time",
    ),
    "nor its author or time",
  ).toHaveCount(0);
  await expect(
    row(channel(A), "the kettle"),
    "A's own message is as it was",
  ).toHaveCount(1);
  await expect(
    kettleLine,
    "the thread line still counts B's reply",
  ).toContainText("1 reply");
  await expect(
    kettleLine.locator(".thread-faces .avatar"),
    "without B's face",
  ).toHaveCount(0);

  // A message B sends now arrives as a placeholder.
  await sayIn(B, ".channel-view", "bea is running late");
  await expect(
    placeholders(channel(A)),
    "a live message is a placeholder too",
  ).toHaveCount(3);
  await expect(channel(A).getByText("running late")).toHaveCount(0);
  // One compact line each: the newest two have no thread line under them.
  for (const index of [1, 2]) {
    const box = await placeholders(channel(A)).nth(index).boundingBox();
    expect(box?.height, "a placeholder is one compact row").toBeGreaterThan(20);
    expect(box?.height).toBeLessThanOrEqual(30);
  }

  // --- Show opens one, Hide puts it back ---
  await placeholders(channel(A))
    .first()
    .getByRole("button", { name: "Show", exact: true })
    .click();
  const cups = row(channel(A), "the cups");
  await expect(cups, "Show opens that message").toHaveCount(1);
  await expect(cups.locator(".blocked-tag")).toHaveText("Blocked");
  await expect(cups, "the opened row takes the focus").toBeFocused();
  await expect(cups.locator(".message-author")).toContainText(bName);
  await expect(placeholders(channel(A)), "and only that one").toHaveCount(2);
  await expect(
    cups.locator(".thread-summary"),
    "the opened root keeps its thread line",
  ).toContainText("1 reply");
  await cups.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(cups, "Hide puts the placeholder back").toHaveCount(0);
  await expect(placeholders(channel(A))).toHaveCount(3);

  // --- A thread: B's reply is a placeholder in the panel ---
  await kettleLine.click();
  await expect(row(panel(A), "the kettle"), "the root is A's").toHaveCount(1);
  await expect(
    placeholders(panel(A)),
    "B's reply is a placeholder in the thread",
  ).toHaveCount(1);
  await expect(panel(A).getByText("will fill it")).toHaveCount(0);
  await placeholders(panel(A))
    .getByRole("button", { name: "Show", exact: true })
    .click();
  await expect(
    row(panel(A), "will fill it"),
    "and Show opens it there",
  ).toHaveCount(1);
  await expect(
    placeholders(channel(A)),
    "without opening anything in the channel",
  ).toHaveCount(3);

  // --- A root by B: its placeholder still opens the thread ---
  const cupsLine = placeholders(channel(A)).first().locator(".thread-summary");
  await expect(cupsLine, "the reply count is unchanged").toContainText(
    "1 reply",
  );
  await cupsLine.click();
  await expect(
    row(panel(A), "ada counted six"),
    "the placeholder's line opens its thread",
  ).toHaveCount(1);
  const head = panel(A).locator(".message-list-head");
  await expect(
    placeholders(head),
    "whose root is a placeholder too",
  ).toHaveCount(1);
  await expect(panel(A).getByText("the cups")).toHaveCount(0);
  await placeholders(head)
    .getByRole("button", { name: "Show", exact: true })
    .click();
  await expect(head.getByText("the cups"), "Show opens the root").toHaveCount(
    1,
  );
  await head.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(placeholders(head), "and Hide closes it").toHaveCount(1);
  await panel(A).locator(".side-panel-close").click();
  await expect(panel(A)).toHaveCount(0);

  // --- B's own page shows nothing different ---
  await expect(placeholders(B.locator("body"))).toHaveCount(0);
  await expect(row(channel(B), "the cups")).toHaveCount(1);
  await expect(row(channel(B), "running late")).toHaveCount(1);
  await expect(row(channel(B), "the kettle")).toHaveCount(1);

  // --- Unblocking brings every message back ---
  const unblock = await blockItem(A);
  await expect(unblock).toHaveText("Unblock");
  await unblock.click();
  await closeCard(A);
  await expect(
    placeholders(channel(A)),
    "no placeholders once unblocked",
  ).toHaveCount(0);
  await expect(row(channel(A), "the cups")).toHaveCount(1);
  await expect(row(channel(A), "the spoons")).toHaveCount(1);
  await expect(row(channel(A), "running late")).toHaveCount(1);
  await expect(
    row(channel(A), "the cups").locator(".blocked-tag"),
    "and no mark on them",
  ).toHaveCount(0);
  await expect(
    kettleLine.locator(".thread-faces .avatar"),
    "B's face is back on the thread line",
  ).toHaveCount(1);
});

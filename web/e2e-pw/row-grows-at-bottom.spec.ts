import type { Browser, Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import { expect, focus, pastGate, rowByText, seed, signIn, test } from "./lib";

// A row that grows while the reader is at the bottom keeps the list there,
// and one that grows while they are scrolled up leaves the view alone
// (docs/architecture/web.md → The message list). The rows that matter are
// the ones measured at exactly their estimate, a one-line message running
// on from the one before: STOOP-787.
type Name = "ada" | "bea";

async function rpc(token: string, proc: string, body: object) {
  const res = await fetch(`${BASE}/stoop.chat.v1.ChatService/${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${proc}: HTTP ${res.status}`);
  return res.json();
}

// #general with 40 one-line messages by turns, the last Ada's, then one by
// each of `authors`, all read by Bea, who has it open at the bottom.
async function openAtBottom(browser: Browser, authors: Name[]) {
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const post = async (author: Name, content: string, threadRootId = "") => {
    const { message } = await rpc(tokens[author], "SendMessage", {
      channelId,
      content,
      threadRootId,
    });
    return message.id as string;
  };
  for (let number = 1; number <= 40; number++) {
    await post(number % 2 ? "bea" : "ada", `message ${number}`);
  }
  const ids: string[] = [];
  for (const author of authors) {
    ids.push(await post(author, `last ${ids.length + 1}`));
  }
  await rpc(tokens.bea, "MarkChannelRead", {
    channelId,
    messageId: ids[ids.length - 1],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  await signIn(page, tokens.bea, `/s/${space.id}/c/${channelId}`);
  await pastGate(page);
  await focus(page);
  await expect(rowByText(page, `last ${authors.length}`)).toBeInViewport();
  await expect.poll(() => fromBottom(page)).toBeLessThanOrEqual(1);
  return { page, tokens, post, ids };
}

const fromBottom = (page: Page) =>
  page
    .locator(".message-list")
    .evaluate((list) => list.scrollHeight - list.scrollTop - list.clientHeight);

// The view is where it belongs once the growth has settled. A sleep, not a
// poll: a poll could pass before the row's new height is acted on.
async function staysAtBottom(page: Page) {
  await page.waitForTimeout(500);
  expect(await fromBottom(page)).toBeLessThanOrEqual(1);
  await expect(page.locator(".jump-latest")).toHaveCount(0);
}

const summary = (page: Page) => page.locator(".channel-view .thread-summary");

// The authors of the last messages, the first of which gets the reply.
// Ada's first runs on from message 40. The last case is a control: neither
// row runs on, so it passed before the fix too.
const LAST: { authors: Name[]; what: string }[] = [
  { authors: ["ada"], what: "a newest message that runs on" },
  { authors: ["ada", "bea"], what: "a message that runs on" },
  { authors: ["bea", "bea"], what: "a message the next one runs on from" },
  { authors: ["ada", "ada"], what: "a message in the middle of a run" },
  { authors: ["bea", "ada"], what: "a message on its own" },
];

for (const { authors, what } of LAST) {
  test(`the first reply to ${what} keeps the bottom`, async ({ browser }) => {
    const { page, post, ids } = await openAtBottom(browser, authors);
    await post("ada", "a reply", ids[0]);
    await expect(summary(page)).toHaveText(/1 reply/);
    await staysAtBottom(page);
  });
}

test("a reaction on a message that runs on keeps the bottom", async ({
  browser,
}) => {
  const { page, tokens, ids } = await openAtBottom(browser, ["ada"]);
  await rpc(tokens.ada, "ToggleReaction", { messageId: ids[0], emoji: "👍" });
  await expect(page.locator(`#msg-${ids[0]} .reaction-bar`)).toBeVisible();
  await staysAtBottom(page);
});

test("an edit that adds lines to a message that runs on keeps the bottom", async ({
  browser,
}) => {
  const { page, tokens, ids } = await openAtBottom(browser, ["ada"]);
  await rpc(tokens.ada, "EditMessage", {
    messageId: ids[0],
    content: "now\nthree lines\nlong",
  });
  await expect(rowByText(page, "three lines")).toBeVisible();
  await staysAtBottom(page);
});

// A control: it passed before the fix too.
test("a first reply does not move a reader who is scrolled up", async ({
  browser,
}) => {
  const { page, post, ids } = await openAtBottom(browser, ["ada", "ada"]);
  const list = page.locator(".message-list");
  await list.hover();
  await page.mouse.wheel(0, -300);
  const pill = page.locator(".jump-latest");
  await expect(pill).toHaveText("Jump to latest ↓");
  await page.waitForTimeout(500);
  const before = await list.evaluate((element) => element.scrollTop);
  await post("ada", "a reply", ids[0]);
  // The row is off screen but rendered, so its line is in the DOM.
  await expect(summary(page)).toHaveText(/1 reply/);
  await page.waitForTimeout(500);
  expect(await list.evaluate((element) => element.scrollTop)).toBe(before);
  await expect(pill).toHaveText("Jump to latest ↓");
});

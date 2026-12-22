import type { Locator, Page } from "@playwright/test";
import {
  atListBottom,
  conversation,
  expect,
  focus,
  pastGate,
  post,
  recordRowClasses,
  rowByText,
  rowClasses,
  rpc,
  seed,
  signIn,
  test,
  watchReads,
} from "./lib";

// A view that landed holding nothing (an empty channel, an empty
// conversation, a thread with no replies, or one whose last message was
// deleted) is at its bottom, and the first message into it is an arrival
// like any other: followed to its end and read, never an opening that
// lands on its New line. In a channel or a conversation a tall one used
// to be centred on its line, left not following, and never read (web.md
// → The message list). A thread never has a New line (ThreadView passes
// none), so its case never had that fault and is here as a guard.

const QUIET = 1_000;
const list = (page: Page) => page.locator(".channel-view .message-list");
const panel = (page: Page) => page.locator(".side-panel");
const panelList = (page: Page) => panel(page).locator(".message-list");
const messagesBadge = (page: Page) =>
  page.locator(".space-pill.dms .pill-badge");
const line = (page: Page, rootId: string) =>
  page.locator(`.channel-view #msg-${rootId} .thread-summary`);

// Thirty lines: taller than half the view, so centring it on a New line
// would leave its end below the list's bottom.
const TALL = Array.from(
  { length: 30 },
  (_item, ordinal) => `tall line ${ordinal + 1}`,
).join("\n");

// Whether the row's end is in the list's view, and the list at its end.
async function followedToItsEnd(within: Locator, rowId: string) {
  await expect(
    within.locator(`#${rowId}`).getByText("tall line 30"),
  ).toBeInViewport();
  await expect.poll(() => atListBottom(within)).toBe(true);
  const [row, view] = await Promise.all([
    within
      .locator(`#${rowId}`)
      .evaluate((row) => row.getBoundingClientRect().height),
    within.evaluate((el) => el.clientHeight),
  ]);
  expect(row, "a tall row").toBeGreaterThan(view / 2);
}

// Notes whether the selector ever matches from here on.
async function watchFor(page: Page, selector: string) {
  await page.evaluate((selector) => {
    const globals = window as unknown as { __everSeen: boolean };
    globals.__everSeen = !!document.querySelector(selector);
    new MutationObserver(() => {
      if (document.querySelector(selector)) globals.__everSeen = true;
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  }, selector);
}
const everSeen = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __everSeen: boolean }).__everSeen,
  );

test("a tall first message in an empty channel is followed and read", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await expect(pageA.locator(".channel-title")).toHaveText("general");
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await recordRowClasses(pageA, "general");
  await focus(pageA);

  const id = await post(tokens.bea, channels.general, TALL);
  await expect
    .poll(() => reads.channel(channels.general), { message: "it is read" })
    .toEqual([id]);
  await followedToItsEnd(list(pageA), `msg-${id}`);
  await expect(pageA.locator(".channel-view .jump-latest")).toHaveCount(0);
  await pageA.waitForTimeout(QUIET);
  expect(
    (await rowClasses(pageA)).filter((classes) => /\bunread\b/.test(classes)),
    "#general's row never went bold",
  ).toEqual([]);
});

test("a tall first message in an empty conversation is followed and read", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.bea, [ids.ada]);
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada, `/dm/${dm}`);
  await pastGate(pageA);
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await focus(pageA);
  await watchFor(pageA, ".space-pill.dms .pill-badge");

  const id = await post(tokens.bea, dm, TALL);
  await expect
    .poll(() => reads.channel(dm), { message: "it is read" })
    .toEqual([id]);
  await followedToItsEnd(list(pageA), `msg-${id}`);
  await pageA.waitForTimeout(QUIET);
  await expect(messagesBadge(pageA)).toHaveCount(0);
  expect(await everSeen(pageA), "the Messages badge never showed").toBe(false);
});

test("a tall first reply in a thread with none is followed and read", async ({
  browser,
}) => {
  const { tokens, channels } = await seed({ channels: ["general"] });
  const root = await post(tokens.ada, channels.general, "who has a ladder?");
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  const rootRow = pageA.locator(`.channel-view #msg-${root}`);
  await rootRow.hover();
  await rootRow.getByRole("button", { name: "Reply in thread" }).click();
  await expect(panel(pageA).locator(".message-list")).toBeVisible();
  await expect.poll(() => atListBottom(panelList(pageA))).toBe(true);

  const id = await post(tokens.bea, channels.general, TALL, {
    threadRootId: root,
  });
  await expect
    .poll(() => reads.thread(root), { message: "it is read" })
    .toEqual([id]);
  await followedToItsEnd(panelList(pageA), `thread-msg-${id}`);
  await expect(line(pageA, root)).toContainText("1 reply");
  // The line settles read (a frame of "1 new" between the reply's
  // ThreadChanged and the read's ThreadRead is known and not this test's).
  await expect(line(pageA, root).locator(".thread-new")).toHaveCount(0);
});

test("after the last message is deleted, the next arrival is read", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  // The reader's own, so nothing is unread: an unread one would have the
  // channel open on its New line, and that one landing spent, the tall
  // arrival was followed whatever the list held.
  const only = await post(tokens.ada, channels.general, "soon gone");
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await expect(rowByText(pageA, "soon gone")).toBeVisible();
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await rpc(
    "chat.v1.ChatService/DeleteMessage",
    { messageId: only },
    tokens.ada,
  );
  await expect(rowByText(pageA, "soon gone")).toHaveCount(0);
  await recordRowClasses(pageA, "general");

  const id = await post(tokens.bea, channels.general, TALL);
  await expect
    .poll(() => reads.channel(channels.general), { message: "it is read" })
    .toEqual([id]);
  await followedToItsEnd(list(pageA), `msg-${id}`);
  await pageA.waitForTimeout(QUIET);
  expect(
    (await rowClasses(pageA)).filter((classes) => /\bunread\b/.test(classes)),
    "#general's row never went bold",
  ).toEqual([]);
});

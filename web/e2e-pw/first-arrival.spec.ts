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
const list = (p: Page) => p.locator(".channel-view .message-list");
const panel = (p: Page) => p.locator(".side-panel");
const panelList = (p: Page) => panel(p).locator(".message-list");
const messagesBadge = (p: Page) => p.locator(".space-pill.dms .pill-badge");
const line = (p: Page, rootId: string) =>
  p.locator(`.channel-view #msg-${rootId} .thread-summary`);

// Thirty lines: taller than half the view, so centring it on a New line
// would leave its end below the list's bottom.
const TALL = Array.from({ length: 30 }, (_, n) => `tall line ${n + 1}`).join(
  "\n",
);

// Whether the row's end is in the list's view, and the list at its end.
async function followedToItsEnd(within: Locator, rowId: string) {
  await expect(
    within.locator(`#${rowId}`).getByText("tall line 30"),
  ).toBeInViewport();
  await expect.poll(() => atListBottom(within)).toBe(true);
  const [row, view] = await Promise.all([
    within
      .locator(`#${rowId}`)
      .evaluate((r) => r.getBoundingClientRect().height),
    within.evaluate((el) => el.clientHeight),
  ]);
  expect(row, "a tall row").toBeGreaterThan(view / 2);
}

// Notes whether the selector ever matches from here on.
async function watchFor(p: Page, selector: string) {
  await p.evaluate((selector) => {
    const w = window as unknown as { __everSeen: boolean };
    w.__everSeen = !!document.querySelector(selector);
    new MutationObserver(() => {
      if (document.querySelector(selector)) w.__everSeen = true;
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  }, selector);
}
const everSeen = (p: Page) =>
  p.evaluate(() => (window as unknown as { __everSeen: boolean }).__everSeen);

test("a tall first message in an empty channel is followed and read", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada);
  await expect(A.locator(".channel-title")).toHaveText("general");
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await recordRowClasses(A, "general");
  await focus(A);

  const id = await post(tokens.bea, channels.general, TALL);
  await expect
    .poll(() => reads.channel(channels.general), { message: "it is read" })
    .toEqual([id]);
  await followedToItsEnd(list(A), `msg-${id}`);
  await expect(A.locator(".channel-view .jump-latest")).toHaveCount(0);
  await A.waitForTimeout(QUIET);
  expect(
    (await rowClasses(A)).filter((c) => /\bunread\b/.test(c)),
    "#general's row never went bold",
  ).toEqual([]);
});

test("a tall first message in an empty conversation is followed and read", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.bea, [ids.ada]);
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada, `/dm/${dm}`);
  await pastGate(A);
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await focus(A);
  await watchFor(A, ".space-pill.dms .pill-badge");

  const id = await post(tokens.bea, dm, TALL);
  await expect
    .poll(() => reads.channel(dm), { message: "it is read" })
    .toEqual([id]);
  await followedToItsEnd(list(A), `msg-${id}`);
  await A.waitForTimeout(QUIET);
  await expect(messagesBadge(A)).toHaveCount(0);
  expect(await everSeen(A), "the Messages badge never showed").toBe(false);
});

test("a tall first reply in a thread with none is followed and read", async ({
  browser,
}) => {
  const { tokens, channels } = await seed({ channels: ["general"] });
  const root = await post(tokens.ada, channels.general, "who has a ladder?");
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada);
  await focus(A);
  const rootRow = A.locator(`.channel-view #msg-${root}`);
  await rootRow.hover();
  await rootRow.getByRole("button", { name: "Reply in thread" }).click();
  await expect(panel(A).locator(".message-list")).toBeVisible();
  await expect.poll(() => atListBottom(panelList(A))).toBe(true);

  const id = await post(tokens.bea, channels.general, TALL, {
    threadRootId: root,
  });
  await expect
    .poll(() => reads.thread(root), { message: "it is read" })
    .toEqual([id]);
  await followedToItsEnd(panelList(A), `thread-msg-${id}`);
  await expect(line(A, root)).toContainText("1 reply");
  // The line settles read (a frame of "1 new" between the reply's
  // ThreadChanged and the read's ThreadRead is known and not this test's).
  await expect(line(A, root).locator(".thread-new")).toHaveCount(0);
});

test("after the last message is deleted, the next arrival is read", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  // The reader's own, so nothing is unread: an unread one would have the
  // channel open on its New line, and that one landing spent, the tall
  // arrival was followed whatever the list held.
  const only = await post(tokens.ada, channels.general, "soon gone");
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada);
  await focus(A);
  await expect(rowByText(A, "soon gone")).toBeVisible();
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await rpc(
    "chat.v1.ChatService/DeleteMessage",
    { messageId: only },
    tokens.ada,
  );
  await expect(rowByText(A, "soon gone")).toHaveCount(0);
  await recordRowClasses(A, "general");

  const id = await post(tokens.bea, channels.general, TALL);
  await expect
    .poll(() => reads.channel(channels.general), { message: "it is read" })
    .toEqual([id]);
  await followedToItsEnd(list(A), `msg-${id}`);
  await A.waitForTimeout(QUIET);
  expect(
    (await rowClasses(A)).filter((c) => /\bunread\b/.test(c)),
    "#general's row never went bold",
  ).toEqual([]);
});

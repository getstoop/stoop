import type { Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  droppableSocket,
  expect,
  focus,
  mention,
  post,
  rpc,
  secondSession,
  seed,
  signIn,
  test,
  watchReads,
  wheelToBottom,
} from "./lib";

// An open thread is read as a channel is: only while its panel is at its
// newest reply, naming the newest reply it draws (MarkThreadRead's
// reply_id), and the line under the root follows every read, this
// device's or another's, as the server counts it
// (docs/architecture/messaging.md → Reads and unreads, Threads).

const panel = (page: Page) => page.locator(".side-panel");
const panelList = (page: Page) => panel(page).locator(".message-list");
// The line under a root, and its count of new replies.
const line = (page: Page, rootId: string) =>
  page.locator(`.channel-view #msg-${rootId} .thread-summary`);
const newCount = (page: Page, rootId: string) =>
  line(page, rootId).locator(".thread-new");

// See channel-reads.spec.ts: a read that must not happen is checked after
// a pause.
const QUIET = 1_000;

const markThreadRead = (token: string, rootId: string, replyId = "") =>
  rpc(
    "chat.v1.ChatService/MarkThreadRead",
    { messageId: rootId, replyId },
    token,
  );

// Opens a thread from the line under its root and waits for its newest
// reply to be drawn.
async function openThread(page: Page, rootId: string, newestReply: string) {
  await line(page, rootId).click();
  await expect(panel(page).locator(`#thread-msg-${newestReply}`)).toBeVisible();
}

test("an open thread at its newest reads a reply as it lands", async ({
  browser,
}) => {
  const { tokens, channels } = await seed({ channels: ["general"] });
  const root = await post(tokens.ada, channels.general, "who has a ladder?");
  const first = await post(tokens.bea, channels.general, "I do", {
    threadRootId: root,
  });
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await openThread(pageA, root, first);
  await expect.poll(() => reads.thread(root)).toEqual([first]);

  const second = await post(tokens.bea, channels.general, "bring it round", {
    threadRootId: root,
  });
  await expect(panel(pageA).locator(`#thread-msg-${second}`)).toBeVisible();
  await expect
    .poll(() => reads.thread(root), {
      message: "one MarkThreadRead carrying the reply",
    })
    .toEqual([first, second]);
  await pageA.waitForTimeout(QUIET);
  expect(await reads.thread(root), "and only one").toEqual([first, second]);
  await expect(newCount(pageA, root)).toHaveCount(0);
});

test("a thread scrolled up leaves a mention unread until its bottom", async ({
  browser,
}) => {
  const { tokens, ids, suffix, channels } = await seed({
    channels: ["general"],
  });
  const root = await post(tokens.ada, channels.general, "notes from today");
  // The reader's own replies, three lines each: read for her, and tall
  // enough to scroll the panel.
  let last = "";
  for (let ordinal = 1; ordinal <= 25; ordinal++) {
    last = await post(
      tokens.ada,
      channels.general,
      `note ${ordinal}\nmore of ${ordinal}\nthe end of ${ordinal}`,
      { threadRootId: root },
    );
  }
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await openThread(pageA, root, last);
  expect(
    await panelList(pageA).evaluate(
      (el) => el.scrollHeight > el.clientHeight * 2,
    ),
    "the thread is long enough to scroll",
  ).toBe(true);

  await panelList(pageA).evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(panel(pageA).locator(".jump-latest")).toBeVisible();
  const reply = await post(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} did you see this?`,
    { threadRootId: root },
  );
  await expect(newCount(pageA, root), "the line shows it").toHaveText(
    /@\s*·\s*1 new/,
  );
  await expect(newCount(pageA, root)).toHaveClass(/alert/);
  await pageA.waitForTimeout(QUIET);
  expect(
    await reads.thread(root),
    "nothing read while scrolled up",
  ).not.toContain(reply);

  await wheelToBottom(pageA, panelList(pageA));
  await expect
    .poll(() => reads.thread(root), {
      message: "back at the bottom, the reply is read",
    })
    .toContain(reply);
  await expect(newCount(pageA, root)).toHaveCount(0);
});

test("a thread read part way on another device keeps the rest at you", async ({
  browser,
}) => {
  const { tokens, ids, suffix, channels, password } = await seed({
    channels: ["general"],
  });
  const root = await post(tokens.ada, channels.general, "lunch plans?");
  const plain = await post(tokens.bea, channels.general, "tacos", {
    threadRootId: root,
  });
  const atYou = await post(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} you pick`,
    { threadRootId: root },
  );
  const pageA = await (await browser.newContext()).newPage();
  await signIn(pageA, tokens.ada);
  await expect(newCount(pageA, root)).toHaveText(/@\s*·\s*2 new/);
  await expect(newCount(pageA, root)).toHaveClass(/alert/);

  // Her mobile app reads the thread up to the plain reply only.
  const mobile = await secondSession(`ada${suffix}`, password);
  await markThreadRead(mobile, root, plain);
  await expect(
    newCount(pageA, root),
    "one new left, and it is still at her",
  ).toHaveText(/@\s*·\s*1 new/);
  await expect(newCount(pageA, root)).toHaveClass(/alert/);

  await markThreadRead(mobile, root, atYou);
  await expect(newCount(pageA, root), "read to the end: clear").toHaveCount(0);
});

test("after a reconnect, lines read elsewhere clear, far up the channel too", async ({
  browser,
}) => {
  const { tokens, suffix, channels, password } = await seed({
    channels: ["general"],
  });
  const far = await post(tokens.ada, channels.general, "the far root");
  await post(tokens.bea, channels.general, "a reply far up", {
    threadRootId: far,
  });
  // More than a page of the reader's own messages between the two roots.
  for (let ordinal = 1; ordinal <= 60; ordinal++) {
    await post(tokens.ada, channels.general, `line ${ordinal}`);
  }
  const near = await post(tokens.ada, channels.general, "the near root");
  await post(tokens.bea, channels.general, "a reply near the end", {
    threadRootId: near,
  });

  const pageA = await (await browser.newContext()).newPage();
  const socket = await droppableSocket(pageA);
  await signIn(pageA, tokens.ada);
  await expect(newCount(pageA, near)).toHaveText(/1 new/);
  // Page back until the far root is drawn.
  const list = pageA.locator(".channel-view .message-list");
  await expect(async () => {
    await list.evaluate((el) => {
      el.scrollTop = 0;
    });
    await expect(pageA.locator(`#msg-${far}`)).toBeAttached({ timeout: 1_000 });
  }, "the far root is paged in").toPass();
  await pageA.locator(`#msg-${far}`).scrollIntoViewIfNeeded();
  await expect(newCount(pageA, far)).toHaveText(/1 new/);

  await socket.drop();
  const mobile = await secondSession(`ada${suffix}`, password);
  await markThreadRead(mobile, far);
  await markThreadRead(mobile, near);
  await socket.restore();

  await expect(
    newCount(pageA, far),
    "the far root's line clears without a reload",
  ).toHaveCount(0);
  await wheelToBottom(pageA, list);
  await expect(line(pageA, near)).toBeVisible();
  await expect(newCount(pageA, near), "and the near one's").toHaveCount(0);
});

test("a thread panel opened again by a link to its reply still reads", async ({
  browser,
}) => {
  const { tokens, space, channels } = await seed({ channels: ["general"] });
  const root = await post(tokens.ada, channels.general, "who is driving?");
  const first = await post(tokens.bea, channels.general, "I can", {
    threadRootId: root,
  });
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await openThread(pageA, root, first);
  await expect.poll(() => reads.thread(root)).toEqual([first]);

  // A link to the panel's own reply, pasted bare in the channel: it reads
  // as who said it and where, and following it lands the panel on it.
  const link = `${new URL(BASE).origin}/s/${space.id}/c/${channels.general}?t=${root}&m=${first}`;
  await post(tokens.bea, channels.general, link);
  const followed = pageA.locator(".channel-view .message-link");
  await expect(followed).toBeVisible();
  await followed.click();
  await expect(
    panel(pageA).locator(`#thread-msg-${first}`),
    "the panel lands on the reply",
  ).toHaveClass(/flash/);
  await focus(pageA);

  const second = await post(tokens.bea, channels.general, "leaving at nine", {
    threadRootId: root,
  });
  await expect(panel(pageA).locator(`#thread-msg-${second}`)).toBeVisible();
  await expect
    .poll(() => reads.thread(root), {
      message: "the panel opened again reads the new reply",
    })
    .toContain(second);
});

// A read that fails with the panel at its newest is sent again by itself,
// with nobody touching anything.
test("a failed thread read goes again by itself", async ({ browser }) => {
  const { tokens, channels } = await seed({ channels: ["general"] });
  const root = await post(tokens.ada, channels.general, "who has a ladder?");
  const first = await post(tokens.bea, channels.general, "I do", {
    threadRootId: root,
  });
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await openThread(pageA, root, first);
  await expect.poll(() => reads.thread(root)).toEqual([first]);

  await pageA.route(
    "**/stoop.chat.v1.ChatService/MarkThreadRead",
    (route) => route.abort("failed"),
    { times: 1 },
  );
  const second = await post(tokens.bea, channels.general, "bring it round", {
    threadRootId: root,
  });
  await expect(panel(pageA).locator(`#thread-msg-${second}`)).toBeVisible();
  await expect
    .poll(() => reads.thread(root), {
      message: "the failed read, and the same read again",
    })
    .toEqual([first, second, second]);
  await expect(newCount(pageA, root)).toHaveCount(0);
});

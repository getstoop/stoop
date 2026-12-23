import type { Browser, Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import { expect, focus, gotoShared, pastGate, seed, signIn, test } from "./lib";

// An open thread is read by the rule a channel is
// (read-past-marker.spec.ts, docs/architecture/web.md → When a channel is
// read): by a page that passes the reader's marker, or by the bottom of its
// list. What arrives out of view stays unread until then.
const VIEWPORT = { width: 1300, height: 700 };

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

// Bea's message in #general with `count` replies by Ada, the first `read`
// of them read by Bea, and Bea's page on the channel with the thread open.
async function openThread(
  browser: Browser,
  { count, read }: { count: number; read: number },
) {
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const { message: root } = await rpc(tokens.bea, "SendMessage", {
    channelId,
    content: "who has a ladder?",
  });
  const ids: string[] = [];
  const reply = async () => {
    const { message } = await rpc(tokens.ada, "SendMessage", {
      channelId,
      threadRootId: root.id,
      content: `reply ${ids.length + 1}\nand a second line`,
    });
    ids.push(message.id);
  };
  while (ids.length < count) await reply();
  if (read > 0)
    await rpc(tokens.bea, "MarkThreadRead", {
      messageId: root.id,
      replyId: ids[read - 1],
    });
  // Bea's marker as the server has it, "" for none.
  const marker = async (): Promise<string> => {
    const { messages } = await rpc(tokens.bea, "ListMessages", {
      channelId,
      aroundId: root.id,
      limit: 1,
    });
    return messages[0].thread.lastReadMessageId ?? "";
  };
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  const path = `/s/${space.id}/c/${channelId}`;
  await signIn(page, tokens.bea);
  await gotoShared(page, path);
  await pastGate(page);
  await focus(page);
  await page.locator(".channel-view .thread-summary").click();
  await expect(list(page)).toBeVisible();
  return { page, ids, reply, marker, link: `${path}?t=${root.id}&m=` };
}

const list = (page: Page) => page.locator(".side-panel .message-list");
const count = (page: Page) =>
  page.locator(".channel-view .thread-summary .thread-new");
const pill = (page: Page) => page.locator(".side-panel .jump-latest");
const threadsDot = (page: Page) =>
  page.locator(".space-pill.activity .pill-dot");
const toBottom = (page: Page) =>
  list(page).evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });

test("a reply out of view stays unread until the bottom of the thread", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, ids, reply, marker, link } = await openThread(browser, {
    count: 120,
    read: 120,
  });
  await expect(page.locator(`#thread-msg-${ids[119]}`)).toBeInViewport();

  // At the bottom it is read as it lands, its count never drawn.
  await page.evaluate(() => {
    const seen = { count: 0 };
    (window as unknown as { __threadNew: typeof seen }).__threadNew = seen;
    new MutationObserver(() => {
      if (document.querySelector(".thread-summary .thread-new")) seen.count++;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await reply();
  await expect(page.locator(`#thread-msg-${ids[120]}`)).toBeInViewport();
  await expect.poll(marker, { message: "read at the bottom" }).toBe(ids[120]);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __threadNew: { count: number } }).__threadNew
          .count,
    ),
    "with no flash of unread",
  ).toBe(0);

  await list(page).evaluate((element) => {
    element.scrollTop -= 1500;
  });
  await expect(pill(page)).toBeVisible();
  await reply();
  await expect(pill(page)).toHaveText("1 new message ↓");
  await expect(count(page)).toHaveText("1 new");
  await expect(threadsDot(page), "and in Activity").toBeVisible();
  // Staying unread needs time to pass.
  await page.waitForTimeout(700);
  await expect(count(page)).toHaveText("1 new");
  expect(await marker(), "nor read on the server").toBe(ids[120]);

  // The same thread opened on an old reply is no way to have seen it.
  await page.evaluate(
    (path) => window.history.pushState({}, "", path),
    `${link}${ids[9]}`,
  );
  await expect(page.locator(`#thread-msg-${ids[9]}`)).toBeInViewport();
  await page.waitForTimeout(700);
  await expect(count(page)).toHaveText("1 new");
  expect(await marker()).toBe(ids[120]);

  await pill(page).click();
  await expect(page.locator(`#thread-msg-${ids[121]}`)).toBeInViewport();
  await expect(count(page), "the bottom reads it").toHaveCount(0);
  await expect(threadsDot(page)).toHaveCount(0);
  await expect.poll(marker).toBe(ids[121]);
});

test("a reply out of view is read by scrolling down to it", async ({
  browser,
}) => {
  const { page, ids, reply, marker } = await openThread(browser, {
    count: 40,
    read: 40,
  });
  await expect(page.locator(`#thread-msg-${ids[39]}`)).toBeInViewport();
  await list(page).evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect(pill(page)).toBeVisible();
  await reply();
  await expect(count(page)).toHaveText("1 new");
  await toBottom(page);
  await expect(count(page)).toHaveCount(0);
  await expect.poll(marker).toBe(ids[40]);
});

test("a long thread never read stays unread until its newest reply is reached", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, ids, marker } = await openThread(browser, {
    count: 120,
    read: 0,
  });
  await expect(page.locator(`#thread-msg-${ids[0]}`)).toBeInViewport();
  // Staying unread needs time to pass.
  await page.waitForTimeout(700);
  await expect(count(page)).toHaveText("120 new");
  expect(await marker()).toBe("");

  const nextPage = page.waitForResponse(/ChatService\/ListMessages/);
  await toBottom(page);
  await nextPage;
  await page.waitForTimeout(700);
  await expect(count(page), "nor by a page short of it").toHaveText("120 new");
  expect(await marker()).toBe("");

  await expect
    .poll(
      async () => {
        await toBottom(page);
        return marker();
      },
      { message: "the page with the newest reads it", timeout: 20_000 },
    )
    .toBe(ids[119]);
  await expect(count(page)).toHaveCount(0);
});

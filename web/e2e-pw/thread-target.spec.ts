import type { Browser, Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import { expect, focus, gotoShared, pastGate, seed, signIn, test } from "./lib";

// A thread open in the side panel is sent to one of its replies: by a link,
// or by the reply's own row in the channel when it was sent there too. That
// opens the thread again over the one it replaces, and it lands on the
// reply whether or not the replaced opening had it loaded.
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

// Bea's page on #general with a thread of `count` replies by Ada, all read,
// open at its newest. The reply numbered `alsoSent` is in the channel too.
async function openThread(
  browser: Browser,
  {
    count,
    alsoSent,
    after = 0,
  }: { count: number; alsoSent?: number; after?: number },
) {
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const { message: root } = await rpc(tokens.bea, "SendMessage", {
    channelId,
    content: "who has a ladder?",
  });
  const ids: string[] = [];
  for (let number = 1; number <= count; number++) {
    const { message } = await rpc(tokens.ada, "SendMessage", {
      channelId,
      threadRootId: root.id,
      content: `reply ${number}\nand a second line`,
      alsoSendToChannel: number === alsoSent,
    });
    ids.push(message.id);
  }
  for (let number = 1; number <= after; number++) {
    await rpc(tokens.ada, "SendMessage", {
      channelId,
      content: `after ${number}`,
    });
  }
  await rpc(tokens.bea, "MarkThreadRead", { messageId: root.id });
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  const path = `/s/${space.id}/c/${channelId}`;
  await signIn(page, tokens.bea);
  await gotoShared(page, path);
  await pastGate(page);
  await focus(page);
  // With more after it the root is out of the first page's view.
  if (after) await gotoShared(page, `${path}?m=${root.id}`);
  await page.locator(".channel-view .thread-summary").click();
  await expect(reply(page, ids[count - 1])).toBeInViewport();
  // The thread's link to one reply, followed inside the app: no reload.
  const follow = (id: string) =>
    page.evaluate(
      (link) => window.history.pushState({}, "", link),
      `${path}?t=${root.id}&m=${id}`,
    );
  return { page, ids, follow, channelId, space, tokens };
}

const reply = (page: Page, id: string) => page.locator(`#thread-msg-${id}`);

async function expectLanded(page: Page, id: string) {
  await expect(reply(page, id)).toHaveClass(/flash/);
  await expect(reply(page, id)).toBeInViewport();
  // Staying there needs time to pass.
  await page.waitForTimeout(700);
  await expect(reply(page, id)).toBeInViewport();
}

test("links to replies the open thread has loaded land on them", async ({
  browser,
}) => {
  const { page, ids, follow } = await openThread(browser, { count: 40 });
  await follow(ids[19]);
  await expectLanded(page, ids[19]);
  await follow(ids[4]);
  await expectLanded(page, ids[4]);
  await follow(ids[19]);
  await expectLanded(page, ids[19]);
  // The same link again changes nothing about the panel.
  await follow(ids[19]);
  await expect(page).not.toHaveURL(/[?&]m=/);
  await page.waitForTimeout(700);
  await expect(reply(page, ids[19])).toBeInViewport();
});

test("a link to a reply the open thread has not loaded lands on it", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, ids, follow } = await openThread(browser, { count: 110 });
  await follow(ids[9]);
  await expectLanded(page, ids[9]);
});

test("a reply also sent to the channel lands in its open thread", async ({
  browser,
}) => {
  const { page, ids } = await openThread(browser, { count: 40, alsoSent: 20 });
  await page.locator(".channel-view .thread-origin").click();
  await expectLanded(page, ids[19]);
});

test("a thread's link in the channel on screen leaves the channel where it is", async ({
  browser,
}) => {
  const { page, ids, follow, channelId, space, tokens } = await openThread(
    browser,
    { count: 5, after: 80 },
  );
  await page
    .locator(".side-panel")
    .getByRole("button", { name: "Close" })
    .click();
  await page.getByRole("button", { name: /Jump to latest/ }).click();
  const list = page.locator(".channel-view .message-list");
  await expect(page.getByText("after 80", { exact: true })).toBeInViewport();
  const place = () => list.evaluate((element) => element.scrollTop);
  const before = await place();
  for (const time of ["once", "twice"]) {
    await follow(ids[2]);
    await expectLanded(page, ids[2]);
    await expect(page).not.toHaveURL(/[?&][tm]=/);
    expect(await place(), `followed ${time}`).toBe(before);
    await expect(page.getByText("after 80", { exact: true })).toBeInViewport();
  }
  // The reader was reading it, and still is.
  const { message } = await rpc(tokens.ada, "SendMessage", {
    channelId,
    content: "one more",
  });
  await expect
    .poll(async () => {
      const { channels } = await rpc(tokens.bea, "ListChannels", {
        spaceId: space.id,
      });
      return channels.find((one: { id: string }) => one.id === channelId)
        .lastReadMessageId;
    })
    .toBe(message.id);
});

test("a link followed before the last one's page answers keeps its place", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, ids, follow } = await openThread(browser, { count: 110 });
  // The page around the first link's reply is held back until the second
  // link has landed.
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/ChatService\/ListMessages/, async (route) => {
    if (route.request().postDataBuffer()?.includes(ids[9])) await released;
    await route.continue();
  });
  const asked = page.waitForRequest(
    (request) => !!request.postDataBuffer()?.includes(ids[9]),
  );
  await follow(ids[9]);
  await asked;
  await follow(ids[29]);
  await expectLanded(page, ids[29]);

  const answered = page.waitForResponse(
    (response) => !!response.request().postDataBuffer()?.includes(ids[9]),
  );
  release();
  await answered;
  // Staying there needs time to pass.
  await page.waitForTimeout(1000);
  await expect(reply(page, ids[29])).toBeInViewport();
});

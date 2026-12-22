import type { Browser, Page, WebSocketRoute } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  channelLink,
  expect,
  focus,
  gotoShared,
  pastGate,
  rowByText,
  say,
  seed,
  signIn,
  test,
} from "./lib";

// A message that arrives while the reader is not at the bottom of the
// channel is counted on the pill and stays unread, here and on the server,
// until they get to the bottom, by hand or by the pill
// (docs/architecture/web.md → When a channel is read).
const VIEWPORT = { width: 1100, height: 700 };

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

// #general with `read` messages of Ada's that Bea has read and `unread`
// she has not.
async function seedChannel(read = 60, unread = 0) {
  const seeded = await seed();
  const { tokens, space, channels } = seeded;
  const channelId = channels.general;
  const messageIds: string[] = [];
  const post = async (content: string) => {
    const { message } = await rpc(tokens.ada, "SendMessage", {
      channelId,
      content,
    });
    messageIds.push(message.id);
    return message.id as string;
  };
  for (let number = 1; number <= read + unread; number++) {
    await post(`message ${number}`);
  }
  await rpc(tokens.bea, "MarkChannelRead", {
    channelId,
    messageId: messageIds[read - 1],
  });
  // Bea's marker as the server has it.
  const marker = async (): Promise<string> => {
    const { channels: listed } = await rpc(tokens.bea, "ListChannels", {
      spaceId: space.id,
    });
    return listed.find((row: { id: string }) => row.id === channelId)
      .lastReadMessageId;
  };
  return {
    ...seeded,
    messageIds,
    post,
    marker,
    path: `/s/${space.id}/c/${channelId}`,
  };
}

const pill = (page: Page) => page.locator(".jump-latest");
const general = (page: Page) => channelLink(page, "general");
const scrollTo = (page: Page, where: "middle" | "bottom") =>
  page.locator(".message-list").evaluate((list, to) => {
    list.scrollTop = to === "middle" ? list.scrollHeight / 2 : 1e9;
  }, where);

// Holds the page's reads back from the server until the answer is called.
async function holdReads(page: Page) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*ChatService/MarkChannelRead", async (route) => {
    await held;
    await route.continue();
  });
  return () => release();
}

async function openPage(browser: Browser, token: string, path: string) {
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await signIn(page, token, path);
  await pastGate(page);
  await focus(page);
  return page;
}

async function openScrolledUp(browser: Browser, token: string, path: string) {
  const page = await openPage(browser, token, path);
  await expect(rowByText(page, "message 60")).toBeVisible();
  await scrollTo(page, "middle");
  await expect(pill(page)).toHaveText("Jump to latest ↓");
  return page;
}

test("arrivals while scrolled up stay unread until scrolled to", async ({
  browser,
}) => {
  const { tokens, messageIds, post, marker, path } = await seedChannel();
  const page = await openScrolledUp(browser, tokens.bea, path);
  const before = messageIds[59];

  for (let number = 1; number <= 3; number++) await post(`new ${number}`);
  await expect(pill(page)).toHaveText("3 new messages ↓");
  await expect(general(page)).toHaveClass(/unread/);
  // Staying unread needs time to pass.
  await page.waitForTimeout(700);
  await expect(general(page)).toHaveClass(/unread/);
  expect(await marker(), "nothing is sent to the server").toBe(before);

  await scrollTo(page, "bottom");
  await expect(pill(page)).toHaveCount(0);
  await expect(general(page)).not.toHaveClass(/unread/);
  await expect.poll(marker).toBe(messageIds[62]);
});

test("the pill reads what it counted, a mention included", async ({
  browser,
}) => {
  const { tokens, ids, suffix, messageIds, post, marker, path } =
    await seedChannel();
  const page = await openScrolledUp(browser, tokens.bea, path);

  await post(`<@u:${ids.bea}:bea${suffix}> look`);
  await expect(pill(page)).toHaveText("1 new message ↓");
  const badge = general(page).locator(".channel-badge");
  await expect(badge, "the mention shows its count").toHaveText("1");
  expect(await marker()).toBe(messageIds[59]);

  await pill(page).click();
  await expect(pill(page)).toHaveCount(0);
  await expect(badge).toHaveCount(0);
  await expect(general(page)).not.toHaveClass(/unread/);
  await expect.poll(marker).toBe(messageIds[60]);
});

test("an arrival at the bottom is read at once, with attention", async ({
  browser,
}) => {
  const { tokens, messageIds, post, marker, path } = await seedChannel();
  const page = await openPage(browser, tokens.bea, path);
  await expect(rowByText(page, "message 60")).toBeVisible();

  await post("while looking");
  await expect(rowByText(page, "while looking")).toBeInViewport();
  await expect.poll(marker).toBe(messageIds[60]);
  await expect(general(page)).not.toHaveClass(/unread/);
  await expect(pill(page)).toHaveCount(0);

  // Without attention it is followed, and read once attention is back.
  await page.evaluate(() => {
    document.hasFocus = () => false;
  });
  await post("while away");
  await expect(rowByText(page, "while away")).toBeInViewport();
  await expect(general(page)).toHaveClass(/unread/);
  await page.waitForTimeout(700);
  expect(await marker()).toBe(messageIds[60]);
  await page.evaluate(() => {
    document.hasFocus = () => true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(general(page)).not.toHaveClass(/unread/);
  await expect.poll(marker).toBe(messageIds[61]);
});

test("a quiet row before it does not read an arrival out of view", async ({
  browser,
}) => {
  const { tokens, messageIds, post, marker, path } = await seedChannel();
  // The pin's row is after the marker of a channel that is read.
  await rpc(tokens.ada, "SetMessagePinned", {
    messageId: messageIds[58],
    pinned: true,
  });
  const page = await openPage(browser, tokens.bea, path);
  await expect(page.locator(".message-list")).toBeVisible();
  await expect(rowByText(page, "message 60")).toBeVisible();
  await expect(general(page)).not.toHaveClass(/unread/);
  await scrollTo(page, "middle");
  await expect(pill(page)).toHaveText("Jump to latest ↓");

  // Another quiet row counts for nothing.
  await rpc(tokens.ada, "SetMessagePinned", {
    messageId: messageIds[57],
    pinned: true,
  });
  await post("after the pins");
  await expect(pill(page)).toHaveText("1 new message ↓");
  await expect(general(page)).toHaveClass(/unread/);
  await page.waitForTimeout(700);
  await expect(general(page)).toHaveClass(/unread/);
  expect(await marker()).toBe(messageIds[59]);
});

test("one arriving before the opening's read is told stays unread", async ({
  browser,
}) => {
  const { tokens, messageIds, post, marker, path } = await seedChannel(60, 40);
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  const release = await holdReads(page);
  const asked = page.waitForRequest(/ChatService\/MarkChannelRead/);
  await signIn(page, tokens.bea, path);
  await pastGate(page);
  await focus(page);
  await expect(page.locator(".new-divider")).toBeInViewport();
  await asked;
  await post("before the answer");
  await expect(pill(page)).toHaveText("1 new message ↓");
  release();
  await expect.poll(marker).toBe(messageIds[99]);
  await page.waitForTimeout(700);
  expect(await marker()).toBe(messageIds[99]);
  await expect(general(page)).toHaveClass(/unread/);

  await pill(page).click();
  await expect.poll(marker).toBe(messageIds[100]);
  await expect(general(page)).not.toHaveClass(/unread/);
});

test("arrivals beyond a window short of the newest wait for the pill", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, messageIds, post, marker, path } = await seedChannel(30, 120);
  const page = await openPage(browser, tokens.bea, path);
  await expect(page.locator(".new-divider")).toBeVisible();
  await expect.poll(marker, "opening reads it all").toBe(messageIds[149]);

  await post("beyond the window");
  await expect(pill(page)).toHaveText("1 new message ↓");
  await expect(general(page)).toHaveClass(/unread/);
  await page.waitForTimeout(700);
  expect(await marker()).toBe(messageIds[149]);

  await pill(page).click();
  await expect(rowByText(page, "beyond the window")).toBeInViewport();
  await expect(pill(page)).toHaveCount(0);
  await expect(general(page)).not.toHaveClass(/unread/);
  await expect.poll(marker).toBe(messageIds[150]);
});

test("left unseen, the channel opens at the new line; an own send reads", async ({
  browser,
}) => {
  const { tokens, messageIds, post, marker, path } = await seedChannel();
  const page = await openScrolledUp(browser, tokens.bea, path);
  await post("left unseen");
  await expect(pill(page)).toHaveText("1 new message ↓");
  await channelLink(page, "random").click();
  await expect(page.locator(".channel-title")).toHaveText("random");
  await expect(general(page)).toHaveClass(/unread/);
  expect(await marker()).toBe(messageIds[59]);
  await general(page).click();
  await expect(page.locator(".new-divider")).toBeInViewport();
  await expect(general(page)).not.toHaveClass(/unread/);
  await expect.poll(marker).toBe(messageIds[60]);

  await scrollTo(page, "middle");
  await expect(pill(page)).toHaveText("Jump to latest ↓");
  await post("answered");
  await expect(general(page)).toHaveClass(/unread/);
  await say(page, "my answer");
  await expect(rowByText(page, "my answer")).toBeInViewport();
  await expect(pill(page)).toHaveCount(0);
  await expect(general(page)).not.toHaveClass(/unread/);
});

test("a direct message out of view keeps its conversation unread", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const { directMessage } = await rpc(tokens.ada, "OpenDirectMessage", {
    userIds: [ids.bea],
  });
  const channelId = directMessage.channel.id;
  const post = (content: string) =>
    rpc(tokens.ada, "SendMessage", { channelId, content });
  for (let number = 1; number < 60; number++) await post(`message ${number}`);
  const { message: last } = await post("message 60");
  await rpc(tokens.bea, "MarkChannelRead", { channelId, messageId: last.id });
  const page = await openPage(browser, tokens.bea, `/dm/${channelId}`);
  const badge = page.locator(".space-pill.dms .pill-badge");
  await expect(rowByText(page, "message 60")).toBeVisible();
  await expect(badge).toHaveCount(0);
  await scrollTo(page, "middle");
  await expect(pill(page)).toHaveText("Jump to latest ↓");

  await post("psst");
  await expect(pill(page)).toHaveText("1 new message ↓");
  await expect(badge).toHaveText("1");
  await scrollTo(page, "bottom");
  await expect(badge).toHaveCount(0);
  await expect(pill(page)).toHaveCount(0);
});

test("paging forward past the marker reads all, arrivals included", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, messageIds, post, marker, path } = await seedChannel(120, 0);
  const page = await openPage(browser, tokens.bea, "/profile");
  await gotoShared(page, `${path}?m=${messageIds[9]}`);
  await focus(page);
  await expect(page.locator(`#msg-${messageIds[9]}`)).toBeVisible();
  await post("while in history");
  await expect(pill(page)).toHaveText("1 new message ↓");
  await expect(general(page)).toHaveClass(/unread/);
  expect(await marker()).toBe(messageIds[119]);
  await expect
    .poll(
      async () => {
        await scrollTo(page, "bottom");
        return marker();
      },
      { timeout: 20_000 },
    )
    .toBe(messageIds[120]);
  await expect(pill(page)).toHaveCount(0);
});

test("one beyond a short window before the opening's read is told stays unread", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, messageIds, post, marker, path } = await seedChannel(30, 120);
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  const release = await holdReads(page);
  const asked = page.waitForRequest(/ChatService\/MarkChannelRead/);
  await signIn(page, tokens.bea, path);
  await pastGate(page);
  await focus(page);
  await asked;
  await post("beyond the window");
  await expect(pill(page)).toHaveText("1 new message ↓");
  release();
  await expect.poll(marker).toBe(messageIds[149]);
  await page.waitForTimeout(700);
  expect(await marker()).toBe(messageIds[149]);
  await expect(general(page)).toHaveClass(/unread/);
});

// Many while scrolled up put the "New messages" line far above the bottom;
// what arrives once the reader is back there is followed, not the line.
test("an arrival at the bottom is shown with the new line far above", async ({
  browser,
}) => {
  const { tokens, post, path } = await seedChannel();
  const page = await openScrolledUp(browser, tokens.bea, path);
  for (let number = 1; number <= 40; number++) await post(`new ${number}`);
  await expect(pill(page)).toHaveText("40 new messages ↓");
  await pill(page).click();
  await expect(rowByText(page, "new 40")).toBeInViewport();
  await expect(pill(page)).toHaveCount(0);
  await post("then this");
  await expect(rowByText(page, "then this")).toBeInViewport();
  await expect(pill(page)).toHaveCount(0);
});

// Bea's socket, routed so it can be cut and the next one held until what
// is posted meanwhile is there for one catch-up to bring.
async function cuttable(page: Page) {
  let current: WebSocketRoute | undefined;
  let held: Promise<void> | undefined;
  await page.routeWebSocket(/\/ws(\?|$)/, async (socket) => {
    if (held) await held;
    socket.connectToServer();
    current = socket;
  });
  return async (meanwhile: () => Promise<void>) => {
    let release = () => {};
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await current?.close({ reason: "cut by the spec" });
    await expect(page.locator(".status-icon.reconnecting")).toBeAttached();
    await meanwhile();
    held = undefined;
    release();
    await expect(page.locator(".status-icon.connected")).toBeAttached({
      timeout: 40_000,
    });
  };
}

test("a reconnect's batch out of view is counted and stays unread", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, messageIds, post, marker, path } = await seedChannel();
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  const whileCut = await cuttable(page);
  await signIn(page, tokens.bea, path);
  await pastGate(page);
  await focus(page);
  await expect(rowByText(page, "message 60")).toBeVisible();
  await scrollTo(page, "middle");
  await expect(pill(page)).toHaveText("Jump to latest ↓");

  await whileCut(async () => {
    for (let number = 1; number <= 4; number++) await post(`missed ${number}`);
  });
  await expect(pill(page)).toHaveText("4 new messages ↓");
  await expect(general(page)).toHaveClass(/unread/);
  await post("and one live");
  await expect(pill(page)).toHaveText("5 new messages ↓");
  await page.waitForTimeout(700);
  expect(await marker()).toBe(messageIds[59]);
  await expect(general(page)).toHaveClass(/unread/);

  await pill(page).click();
  await expect(rowByText(page, "and one live")).toBeInViewport();
  await expect(general(page)).not.toHaveClass(/unread/);
  await expect.poll(marker).toBe(messageIds[64]);
});

test("a reconnect's batch at the bottom is shown to its end and read", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, messageIds, post, marker, path } = await seedChannel();
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  const whileCut = await cuttable(page);
  await signIn(page, tokens.bea, path);
  await pastGate(page);
  await focus(page);
  await expect(rowByText(page, "message 60")).toBeVisible();

  // More than a screen of them.
  await whileCut(async () => {
    for (let number = 1; number <= 40; number++) await post(`missed ${number}`);
  });
  await expect(rowByText(page, "missed 40")).toBeInViewport();
  await expect(pill(page)).toHaveCount(0);
  await expect(general(page)).not.toHaveClass(/unread/);
  await expect.poll(marker).toBe(messageIds[99]);
});

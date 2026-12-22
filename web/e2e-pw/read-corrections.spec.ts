import type { Page } from "@playwright/test";
import {
  atListBottom,
  channelLink,
  conversation,
  expect,
  focus,
  mention,
  pastGate,
  post,
  rowByText,
  seed,
  signIn,
  test,
  watchReads,
  wheelToBottom,
} from "./lib";

// A message shown read as it lands moves the page's state ahead of the
// server; the read that follows confirms it. When that read does not
// reach the server (the reader scrolled up before it took, it failed),
// the place is set right from the server within the ledger's limit, with
// no reload and nothing touched (api/readLedger.ts, web.md → The message
// list). And a read that keeps failing is tried on while the reader stays
// at the bottom, until it takes.

const list = (page: Page) => page.locator(".channel-view .message-list");
const pill = (page: Page) => page.locator(".channel-view .jump-latest");
const panel = (page: Page) => page.locator(".side-panel");
const panelList = (page: Page) => panel(page).locator(".message-list");
const messagesBadge = (page: Page) =>
  page.locator(".space-pill.dms .pill-badge");
const line = (page: Page, rootId: string) =>
  page.locator(`.channel-view #msg-${rootId} .thread-summary`);

// The ledger's limit is 5 s; a correction lands well within this.
const CORRECTED = { timeout: 6_000 };

const tall = (ordinal: number) =>
  `line ${ordinal}\nand more of ${ordinal}\nand the end of ${ordinal}`;

// Holds the next read of `proc` until `fail` is called, then fails it as
// the network would.
async function holdNextRead(page: Page, proc: string) {
  let fail = () => {};
  const failed = new Promise<void>((resolve) => {
    fail = resolve;
  });
  await page.route(
    `**/stoop.chat.v1.ChatService/${proc}`,
    async (route) => {
      await failed;
      await route.abort("failed");
    },
    { times: 1 },
  );
  return fail;
}

// Scrolls a list well away from its end, the way the reader does.
async function scrollUp(page: Page, which: ReturnType<Page["locator"]>) {
  await which.hover();
  await page.mouse.wheel(0, -2_000);
  await expect.poll(() => atListBottom(which)).toBe(false);
}

test("a space channel read that never took is set unread from the server", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  for (let ordinal = 1; ordinal <= 30; ordinal++)
    await post(tokens.ada, channels.general, tall(ordinal));
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await expect(rowByText(pageA, "and the end of 30")).toBeVisible();
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await focus(pageA);
  const fail = await holdNextRead(pageA, "MarkChannelRead");

  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect.poll(() => reads.channel(channels.general)).toEqual([id]);
  await expect(channelLink(pageA, "general"), "shown read").not.toHaveClass(
    /unread/,
  );
  await scrollUp(pageA, list(pageA));
  fail();
  await expect(
    channelLink(pageA, "general"),
    "the server's marker: unread",
  ).toHaveClass(/unread/, CORRECTED);
  await expect(pill(pageA), "the pill counts it").toHaveText(
    "1 new message ↓",
    CORRECTED,
  );

  await wheelToBottom(pageA, list(pageA));
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "back at the bottom it is read",
    })
    .toEqual([id, id]);
  await expect(channelLink(pageA, "general")).not.toHaveClass(/unread/);
  await expect(pill(pageA)).toHaveCount(0);
});

test("a conversation read that never took is counted from the server", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  for (let ordinal = 1; ordinal <= 30; ordinal++)
    await post(tokens.ada, dm, tall(ordinal));
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada, `/dm/${dm}`);
  await pastGate(pageA);
  await expect(rowByText(pageA, "and the end of 30")).toBeVisible();
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await focus(pageA);
  const fail = await holdNextRead(pageA, "MarkChannelRead");

  const id = await post(tokens.bea, dm, "are you free?");
  await expect.poll(() => reads.channel(dm)).toEqual([id]);
  await scrollUp(pageA, list(pageA));
  fail();
  await expect(messagesBadge(pageA), "the server's count").toHaveText(
    "1",
    CORRECTED,
  );
  await expect(pill(pageA), "the pill counts it").toHaveText(
    "1 new message ↓",
    CORRECTED,
  );

  await wheelToBottom(pageA, list(pageA));
  await expect
    .poll(() => reads.channel(dm), { message: "back at the bottom it is read" })
    .toEqual([id, id]);
  await expect(messagesBadge(pageA)).toHaveCount(0);
});

// A mention, since that is what the arrival shown read moved ahead of
// the server: the alert it was not counted in. A plain reply's "1 new"
// was never taken off the line on arrival, and would stand either way.
test("a thread read that never took leaves its mention unread and badged", async ({
  browser,
}) => {
  const { tokens, channels, ids, suffix } = await seed({
    channels: ["general"],
  });
  const root = await post(tokens.ada, channels.general, "notes from today");
  let last = "";
  for (let ordinal = 1; ordinal <= 25; ordinal++) {
    last = await post(tokens.ada, channels.general, tall(ordinal), {
      threadRootId: root,
    });
  }
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await line(pageA, root).click();
  await expect(panel(pageA).locator(`#thread-msg-${last}`)).toBeVisible();
  await expect.poll(() => atListBottom(panelList(pageA))).toBe(true);
  await expect.poll(() => reads.thread(root)).toEqual([last]);
  const fail = await holdNextRead(pageA, "MarkThreadRead");

  const reply = await post(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} did you see this?`,
    { threadRootId: root },
  );
  await expect.poll(() => reads.thread(root)).toEqual([last, reply]);
  await scrollUp(pageA, panelList(pageA));
  fail();
  // Settled, not sampled: the line moves on ThreadChanged and clears on
  // ThreadRead, which never comes here.
  await expect(line(pageA, root).locator(".thread-new")).toHaveText(
    /1 new/,
    CORRECTED,
  );
  await expect(
    channelLink(pageA, "general").locator(".channel-badge"),
    "the alert is counted",
  ).toHaveText("1", CORRECTED);

  await wheelToBottom(pageA, panelList(pageA));
  await expect
    .poll(() => reads.thread(root), {
      message: "back at the bottom it is read",
    })
    .toEqual([last, reply, reply]);
  await expect(line(pageA, root).locator(".thread-new")).toHaveCount(0);
});

// Six failures in a row, the reader at the bottom touching nothing: the
// read is tried on, the wait doubling to its cap, and the channel ends
// read.
test("a read that fails six times then takes ends read", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, channels } = await seed();
  for (let ordinal = 1; ordinal <= 5; ordinal++)
    await post(tokens.ada, channels.general, `${ordinal}`);
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await focus(pageA);
  await pageA.route(
    "**/stoop.chat.v1.ChatService/MarkChannelRead",
    (route) => route.abort("failed"),
    { times: 6 },
  );
  const scrollTop = await list(pageA).evaluate((el) => el.scrollTop);

  const started = Date.now();
  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "six failures and the seventh try",
      timeout: 90_000,
      intervals: [500],
    })
    .toEqual(Array(7).fill(id));
  await expect(channelLink(pageA, "general")).not.toHaveClass(/unread/);
  test.info().annotations.push({
    type: "read took",
    description: `${Math.round((Date.now() - started) / 1000)} s`,
  });
  expect(
    await list(pageA).evaluate((el) => el.scrollTop),
    "the reader stayed put",
  ).toBeGreaterThanOrEqual(scrollTop);
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
});

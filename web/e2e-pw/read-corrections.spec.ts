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

const list = (p: Page) => p.locator(".channel-view .message-list");
const pill = (p: Page) => p.locator(".channel-view .jump-latest");
const panel = (p: Page) => p.locator(".side-panel");
const panelList = (p: Page) => panel(p).locator(".message-list");
const messagesBadge = (p: Page) => p.locator(".space-pill.dms .pill-badge");
const line = (p: Page, rootId: string) =>
  p.locator(`.channel-view #msg-${rootId} .thread-summary`);

// The ledger's limit is 5 s; a correction lands well within this.
const CORRECTED = { timeout: 6_000 };

const tall = (n: number) => `line ${n}\nand more of ${n}\nand the end of ${n}`;

// Holds the next read of `proc` until `fail` is called, then fails it as
// the network would.
async function holdNextRead(p: Page, proc: string) {
  let fail = () => {};
  const failed = new Promise<void>((resolve) => {
    fail = resolve;
  });
  await p.route(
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
async function scrollUp(p: Page, which: ReturnType<Page["locator"]>) {
  await which.hover();
  await p.mouse.wheel(0, -2_000);
  await expect.poll(() => atListBottom(which)).toBe(false);
}

test("a space channel read that never took is set unread from the server", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  for (let n = 1; n <= 30; n++)
    await post(tokens.ada, channels.general, tall(n));
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada);
  await expect(rowByText(A, "and the end of 30")).toBeVisible();
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await focus(A);
  const fail = await holdNextRead(A, "MarkChannelRead");

  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect.poll(() => reads.channel(channels.general)).toEqual([id]);
  await expect(channelLink(A, "general"), "shown read").not.toHaveClass(
    /unread/,
  );
  await scrollUp(A, list(A));
  fail();
  await expect(
    channelLink(A, "general"),
    "the server's marker: unread",
  ).toHaveClass(/unread/, CORRECTED);
  await expect(pill(A), "the pill counts it").toHaveText(
    "1 new message ↓",
    CORRECTED,
  );

  await wheelToBottom(A, list(A));
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "back at the bottom it is read",
    })
    .toEqual([id, id]);
  await expect(channelLink(A, "general")).not.toHaveClass(/unread/);
  await expect(pill(A)).toHaveCount(0);
});

test("a conversation read that never took is counted from the server", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  for (let n = 1; n <= 30; n++) await post(tokens.ada, dm, tall(n));
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada, `/dm/${dm}`);
  await pastGate(A);
  await expect(rowByText(A, "and the end of 30")).toBeVisible();
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await focus(A);
  const fail = await holdNextRead(A, "MarkChannelRead");

  const id = await post(tokens.bea, dm, "are you free?");
  await expect.poll(() => reads.channel(dm)).toEqual([id]);
  await scrollUp(A, list(A));
  fail();
  await expect(messagesBadge(A), "the server's count").toHaveText(
    "1",
    CORRECTED,
  );
  await expect(pill(A), "the pill counts it").toHaveText(
    "1 new message ↓",
    CORRECTED,
  );

  await wheelToBottom(A, list(A));
  await expect
    .poll(() => reads.channel(dm), { message: "back at the bottom it is read" })
    .toEqual([id, id]);
  await expect(messagesBadge(A)).toHaveCount(0);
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
  for (let n = 1; n <= 25; n++) {
    last = await post(tokens.ada, channels.general, tall(n), {
      threadRootId: root,
    });
  }
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada);
  await focus(A);
  await line(A, root).click();
  await expect(panel(A).locator(`#thread-msg-${last}`)).toBeVisible();
  await expect.poll(() => atListBottom(panelList(A))).toBe(true);
  await expect.poll(() => reads.thread(root)).toEqual([last]);
  const fail = await holdNextRead(A, "MarkThreadRead");

  const reply = await post(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} did you see this?`,
    { threadRootId: root },
  );
  await expect.poll(() => reads.thread(root)).toEqual([last, reply]);
  await scrollUp(A, panelList(A));
  fail();
  // Settled, not sampled: the line moves on ThreadChanged and clears on
  // ThreadRead, which never comes here.
  await expect(line(A, root).locator(".thread-new")).toHaveText(
    /1 new/,
    CORRECTED,
  );
  await expect(
    channelLink(A, "general").locator(".channel-badge"),
    "the alert is counted",
  ).toHaveText("1", CORRECTED);

  await wheelToBottom(A, panelList(A));
  await expect
    .poll(() => reads.thread(root), {
      message: "back at the bottom it is read",
    })
    .toEqual([last, reply, reply]);
  await expect(line(A, root).locator(".thread-new")).toHaveCount(0);
});

// Six failures in a row, the reader at the bottom touching nothing: the
// read is tried on, the wait doubling to its cap, and the channel ends
// read.
test("a read that fails six times then takes ends read", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, channels } = await seed();
  for (let n = 1; n <= 5; n++) await post(tokens.ada, channels.general, `${n}`);
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada);
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await focus(A);
  await A.route(
    "**/stoop.chat.v1.ChatService/MarkChannelRead",
    (route) => route.abort("failed"),
    { times: 6 },
  );
  const scrollTop = await list(A).evaluate((el) => el.scrollTop);

  const started = Date.now();
  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "six failures and the seventh try",
      timeout: 90_000,
      intervals: [500],
    })
    .toEqual(Array(7).fill(id));
  await expect(channelLink(A, "general")).not.toHaveClass(/unread/);
  test.info().annotations.push({
    type: "read took",
    description: `${Math.round((Date.now() - started) / 1000)} s`,
  });
  expect(
    await list(A).evaluate((el) => el.scrollTop),
    "the reader stayed put",
  ).toBeGreaterThanOrEqual(scrollTop);
  await expect.poll(() => atListBottom(list(A))).toBe(true);
});

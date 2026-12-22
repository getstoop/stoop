import { createServer } from "node:http";
import type { Browser, Page } from "@playwright/test";
import {
  conversation,
  expect,
  focus,
  mention,
  pastGate,
  post,
  rowByText,
  rpc,
  say,
  seed,
  signIn,
  test,
  watchReads,
  wheelToBottom,
} from "./lib";

// A conversation's count is its unread activity items, its threads'
// included: the Messages badge sums them. A reply kept in a thread waits
// for the thread; one shown in the timeline is read by seeing it there;
// Mark all read on For you moves the conversation's marker and leaves its
// threads; a conversation's thread line and chip are red without an "@"
// (docs/architecture/messaging.md → Alert counts, Activity, Direct
// messages).

const messagesBadge = (page: Page) =>
  page.locator(".space-pill.dms .pill-badge");
const dmRowBadge = (page: Page) => page.locator(".dm-link .channel-badge");
const tab = (page: Page, name: string) =>
  page.locator(".activity-tabs").getByRole("tab", { name });
const section = (page: Page, name: string) =>
  page.locator(`.activity-list section[aria-label="${name}"]`);
const markAll = (page: Page) =>
  page.getByRole("button", { name: "Mark all read" });
const list = (page: Page) => page.locator(".channel-view .message-list");
const line = (page: Page, rootId: string) =>
  page.locator(`.channel-view #msg-${rootId} .thread-summary`);
const newCount = (page: Page, rootId: string) =>
  line(page, rootId).locator(".thread-new");

// See channel-reads.spec.ts: what must not happen is checked after a
// pause.
const QUIET = 1_000;

test("Mark all read on For you leaves a conversation's threads", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.bea, [ids.ada]);
  const root = await post(tokens.bea, dm, "message 1");
  for (let ordinal = 2; ordinal <= 5; ordinal++)
    await post(tokens.bea, dm, `message ${ordinal}`);
  for (let ordinal = 1; ordinal <= 3; ordinal++) {
    await post(tokens.bea, dm, `reply ${ordinal}`, { threadRootId: root });
  }
  const pageA = await (await browser.newContext()).newPage();
  await signIn(pageA, tokens.ada, "/activity");
  await expect(
    messagesBadge(pageA),
    "five messages and three replies",
  ).toHaveText("8");

  await markAll(pageA).click();
  await expect(
    messagesBadge(pageA),
    "the replies kept in the thread",
  ).toHaveText("3");
  await tab(pageA, "Threads").click();
  const chip = section(pageA, "New").locator(".activity-card .activity-new");
  await expect(chip, "the thread's card counts them, with no @").toHaveText(
    "3 new",
  );
  await expect(chip, "and is at her").toHaveClass(/alert/);

  // The conversation's marker moved: it opens with no New line.
  await pageA.locator(".space-pill.dms").click();
  await expect(pageA).toHaveURL(new RegExp(`/dm/${dm}$`));
  await expect(rowByText(pageA, "message 5")).toBeVisible();
  await expect(pageA.locator(".channel-view .new-divider")).toHaveCount(0);
  await expect(messagesBadge(pageA)).toHaveText("3");

  await pageA.locator(".space-pill.activity").click();
  await tab(pageA, "Threads").click();
  await markAll(pageA).click();
  await expect(messagesBadge(pageA), "Threads read: no badge").toHaveCount(0);
});

test("a mention in a conversation's thread outlasts a send in its timeline", async ({
  browser,
}) => {
  const { suffix, tokens, ids } = await seed();
  const dm = await conversation(tokens.bea, [ids.ada]);
  const root = await post(tokens.bea, dm, "plans for friday?");
  const pageA = await (await browser.newContext()).newPage();
  await signIn(pageA, tokens.ada, `/dm/${dm}`);
  await pastGate(pageA);
  await focus(pageA);
  await expect(
    messagesBadge(pageA),
    "the open conversation is read",
  ).toHaveCount(0);

  await post(tokens.bea, dm, `${mention(ids.ada, `ada${suffix}`)} you choose`, {
    threadRootId: root,
  });
  await expect(messagesBadge(pageA)).toHaveText("1");
  await expect(newCount(pageA, root)).toHaveText("1 new");

  // Her own send moves the conversation's marker; the list is fetched
  // again for its read.
  const refetched = pageA.waitForResponse(/ChatService\/ListDirectMessages/);
  await say(pageA, "on it");
  await expect(rowByText(pageA, "on it")).toBeVisible();
  await refetched;
  await pageA.waitForTimeout(QUIET);
  await expect(messagesBadge(pageA), "the mention is still unread").toHaveText(
    "1",
  );
  await expect(newCount(pageA, root)).toHaveText("1 new");
});

test("a reply also sent to the conversation is read by opening it", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  const root = await post(tokens.ada, dm, "who is driving?");
  await post(tokens.bea, dm, "I can", { threadRootId: root, toChannel: true });
  const pageA = await (await browser.newContext()).newPage();
  await signIn(pageA, tokens.ada);
  await expect(messagesBadge(pageA)).toHaveText("1");

  await focus(pageA);
  await pageA.locator(".space-pill.dms").click();
  await expect(pageA).toHaveURL(new RegExp(`/dm/${dm}$`));
  await expect(rowByText(pageA, "I can")).toBeVisible();
  await expect(messagesBadge(pageA), "seen in the timeline: read").toHaveCount(
    0,
  );
  await expect(line(pageA, root)).toBeVisible();
  await expect(
    newCount(pageA, root),
    "and the thread's line clears",
  ).toHaveCount(0);
});

test("a thread-only reply before one shown stays unread", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  const root = await post(tokens.ada, dm, "who is driving?");
  await post(tokens.bea, dm, "thinking about it", { threadRootId: root });
  await post(tokens.bea, dm, "I can", { threadRootId: root, toChannel: true });
  const pageA = await (await browser.newContext()).newPage();
  await signIn(pageA, tokens.ada);
  await expect(messagesBadge(pageA)).toHaveText("2");

  await focus(pageA);
  await pageA.locator(".space-pill.dms").click();
  await expect(pageA).toHaveURL(new RegExp(`/dm/${dm}$`));
  await expect(rowByText(pageA, "I can")).toBeVisible();
  await expect(
    messagesBadge(pageA),
    "the shown one is read, the one kept in the thread is not",
  ).toHaveText("1");
  // The thread's marker stops before the reply kept in it, so the line
  // still counts both until the thread is read (messaging.md → Reads and
  // unreads, "In a direct message, seeing a reply in the timeline reads
  // it").
  await expect(newCount(pageA, root), "the line still shows new").toBeVisible();
  await expect(newCount(pageA, root)).toHaveClass(/alert/);
});

test("a reply under the other person's message turns the line red live", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  const pageA = await (await browser.newContext()).newPage();
  await signIn(pageA, tokens.ada, `/dm/${dm}`);
  await pastGate(pageA);
  await focus(pageA);
  const root = await post(tokens.bea, dm, "photos from the trip");
  await expect(rowByText(pageA, "photos from the trip")).toBeVisible();

  await post(tokens.bea, dm, "here's the first", { threadRootId: root });
  await expect(newCount(pageA, root), "a count, with no @").toHaveText("1 new");
  await expect(newCount(pageA, root), "red").toHaveClass(/alert/);
});

test("in a group, a thread badges an outsider only once it names them", async ({
  browser,
}) => {
  const { suffix, tokens, ids } = await seed({
    users: ["ada", "bea", "cy", "dee"],
  });
  const dm = await conversation(tokens.ada, [ids.bea, ids.cy, ids.dee]);
  const root = await post(tokens.ada, dm, "anyone for tennis?");
  const pageC = await (await browser.newContext()).newPage();
  await signIn(pageC, tokens.cy, `/dm/${dm}`);
  await pastGate(pageC);
  await focus(pageC);
  await expect(rowByText(pageC, "anyone for tennis?")).toBeVisible();
  await expect(messagesBadge(pageC), "the root is read").toHaveCount(0);

  await post(tokens.bea, dm, "me!", { threadRootId: root });
  await expect(line(pageC, root), "the reply reached her").toContainText(
    "1 reply",
  );
  await pageC.waitForTimeout(QUIET);
  await expect(
    messagesBadge(pageC),
    "a thread between two badges nobody else",
  ).toHaveCount(0);

  await post(tokens.bea, dm, `${mention(ids.cy, `cy${suffix}`)} you too?`, {
    threadRootId: root,
  });
  await expect(messagesBadge(pageC), "named in it, she is badged").toHaveText(
    "1",
  );
});

test("an arrival read as it lands never raises the count", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  await post(tokens.ada, dm, "hi");
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  // The read is slow to reach the server, so the count's refetch can land
  // before it.
  await pageA.route(
    "**/stoop.chat.v1.ChatService/MarkChannelRead",
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    },
  );
  await signIn(pageA, tokens.ada, `/dm/${dm}`);
  await pastGate(pageA);
  await expect(rowByText(pageA, "hi")).toBeVisible();
  await focus(pageA);

  // Every frame for a second and a half, the badge's number.
  await pageA.evaluate(() => {
    const seen: number[] = [];
    const globals = window as unknown as {
      __badges: number[];
      __sampled: boolean;
    };
    globals.__badges = seen;
    globals.__sampled = false;
    const end = performance.now() + 1_500;
    const sample = () => {
      const text = document.querySelector(
        ".space-pill.dms .pill-badge",
      )?.textContent;
      seen.push(text ? Number(text) : 0);
      if (performance.now() < end) requestAnimationFrame(sample);
      else globals.__sampled = true;
    };
    requestAnimationFrame(sample);
  });
  const id = await post(tokens.bea, dm, "are you free?");
  await pageA.waitForFunction(
    () => (window as unknown as { __sampled: boolean }).__sampled,
  );
  const badges = await pageA.evaluate(
    () => (window as unknown as { __badges: number[] }).__badges,
  );
  expect(badges.length, "sampled every frame").toBeGreaterThan(30);
  expect(
    badges.filter((ordinal) => ordinal > badges[0]),
    "the badge never went up",
  ).toEqual([]);
  expect(await reads.channel(dm), "the arrival was read").toContain(id);
  await expect(messagesBadge(pageA)).toHaveCount(0);
});

test("scrolled up in a conversation, an arrival counts until the bottom", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  for (let ordinal = 1; ordinal <= 30; ordinal++) {
    await post(
      tokens.ada,
      dm,
      `note ${ordinal}\nmore of ${ordinal}\nthe end of ${ordinal}`,
    );
  }
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada, `/dm/${dm}`);
  await pastGate(pageA);
  await expect(rowByText(pageA, "the end of 30")).toBeVisible();
  await focus(pageA);
  await list(pageA).evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(pageA.locator(".channel-view .jump-latest")).toHaveText(
    "Jump to latest ↓",
  );

  const id = await post(tokens.bea, dm, "are you free?");
  await expect(messagesBadge(pageA), "the badge goes up at once").toHaveText(
    "1",
  );
  await expect(dmRowBadge(pageA), "and the row's").toHaveText("1");
  await pageA.waitForTimeout(QUIET);
  expect(await reads.channel(dm), "nothing read while scrolled up").toEqual([]);

  await wheelToBottom(pageA, list(pageA));
  await expect
    .poll(() => reads.channel(dm), { message: "at the bottom it is read" })
    .toEqual([id]);
  await expect(messagesBadge(pageA), "and the badge drops").toHaveCount(0);
  await expect(dmRowBadge(pageA)).toHaveCount(0);
});

test("a muted conversation counts nothing, and unmuting brings none back", async ({
  browser,
}) => {
  const { tokens, ids } = await seed({ users: ["ada", "bea", "cy"] });
  const muted = await conversation(tokens.bea, [ids.ada]);
  const other = await conversation(tokens.cy, [ids.ada]);
  await rpc(
    "chat.v1.ChatService/SetChannelMuted",
    { channelId: muted, muted: true },
    tokens.ada,
  );
  const pageA = await (await browser.newContext()).newPage();
  await signIn(pageA, tokens.ada);

  await post(tokens.bea, muted, "one");
  await post(tokens.bea, muted, "two");
  // One from an unmuted conversation after them: once it counts, the
  // muted two would have by now.
  await post(tokens.cy, other, "three");
  await expect(messagesBadge(pageA), "only the unmuted one counts").toHaveText(
    "1",
  );

  const refetched = pageA.waitForResponse(/ChatService\/ListDirectMessages/);
  await rpc(
    "chat.v1.ChatService/SetChannelMuted",
    { channelId: muted, muted: false },
    tokens.ada,
  );
  await refetched;
  await pageA.waitForTimeout(QUIET);
  await expect(messagesBadge(pageA), "unmuting brings none back").toHaveText(
    "1",
  );

  // The list opens on the newest conversation, the unmuted one, which
  // reads it; the other's row has no count either.
  await focus(pageA);
  await pageA.locator(".space-pill.dms").click();
  await expect(pageA).toHaveURL(new RegExp(`/dm/${other}$`));
  await expect(messagesBadge(pageA)).toHaveCount(0);
  await expect(pageA.locator(".dm-link")).toHaveCount(2);
  await expect(dmRowBadge(pageA)).toHaveCount(0);
});

// Every frame for `ms`, the Messages badge's number and the conversation
// row's, from the first frame after this call.
async function sampleCounts(page: Page, ms: number) {
  await page.evaluate((ms) => {
    const seen: number[][] = [];
    const globals = window as unknown as {
      __counts: number[][];
      __sampled: boolean;
    };
    globals.__counts = seen;
    globals.__sampled = false;
    const end = performance.now() + ms;
    const count = (selector: string) =>
      Number(document.querySelector(selector)?.textContent || 0);
    const sample = () => {
      seen.push([
        count(".space-pill.dms .pill-badge"),
        count(".dm-link .channel-badge"),
      ]);
      if (performance.now() < end) requestAnimationFrame(sample);
      else globals.__sampled = true;
    };
    requestAnimationFrame(sample);
  }, ms);
  return async () => {
    await page.waitForFunction(
      () => (window as unknown as { __sampled: boolean }).__sampled,
    );
    return page.evaluate(
      () => (window as unknown as { __counts: number[][] }).__counts,
    );
  };
}

// An open conversation at its bottom, focused, its reads slowed by 600 ms
// so the count's refetch can land before them.
async function openSlowConversation(browser: Browser) {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  await post(tokens.ada, dm, "hi");
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await pageA.route(
    "**/stoop.chat.v1.ChatService/MarkChannelRead",
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    },
  );
  await signIn(pageA, tokens.ada, `/dm/${dm}`);
  await pastGate(pageA);
  await expect(rowByText(pageA, "hi")).toBeVisible();
  await focus(pageA);
  return { tokens, dm, pageA, reads };
}

// Taller than the view: measured before the scroll that follows it, the
// list is off its end for a moment, which is not the reader leaving.
test("a tall arrival read as it lands never raises the count", async ({
  browser,
}) => {
  const { tokens, dm, pageA, reads } = await openSlowConversation(browser);
  const counts = await sampleCounts(pageA, 2_000);
  const lines = Array.from(
    { length: 30 },
    (_item, ordinal) => `tall line ${ordinal + 1}`,
  );
  const id = await post(tokens.bea, dm, lines.join("\n"));
  const seen = await counts();
  expect(seen.length, "sampled every frame").toBeGreaterThan(30);
  expect(
    seen.filter(([badge, row]) => badge > 0 || row > 0),
    "neither the badge nor the row went up",
  ).toEqual([]);
  await expect
    .poll(() => reads.channel(dm), { message: "the tall one is read" })
    .toContain(id);
  await expect(messagesBadge(pageA)).toHaveCount(0);
});

test("an arrival with a preview card never raises the count", async ({
  browser,
}) => {
  const site = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<html><head><title>fallback</title>
<meta property="og:title" content="A card">
<meta property="og:description" content="Long enough to take a line or two of the card's room.">
</head><body>hello</body></html>`);
  });
  await new Promise<void>((resolve) =>
    site.listen(0, "127.0.0.1", () => resolve()),
  );
  const link = `http://127.0.0.1:${(site.address() as { port: number }).port}/page`;
  try {
    const { tokens, dm, pageA, reads } = await openSlowConversation(browser);
    // Her own post with the link fills the preview cache.
    const warm = await post(tokens.ada, dm, `saw ${link}`);
    await expect(pageA.locator(`#msg-${warm} .link-preview`)).toBeVisible();
    const counts = await sampleCounts(pageA, 2_000);
    const id = await post(tokens.bea, dm, `look ${link}`);
    const seen = await counts();
    await expect(pageA.locator(`#msg-${id} .link-preview`)).toBeVisible();
    expect(
      seen.filter(([badge, row]) => badge > 0 || row > 0),
      "neither the badge nor the row went up",
    ).toEqual([]);
    await expect.poll(() => reads.channel(dm)).toContain(id);
    await expect(messagesBadge(pageA)).toHaveCount(0);
  } finally {
    site.close();
  }
});

// The first read's ChannelRead lands while the last arrival's read is
// still out: the count holds for the newest arrival shown read.
test("a burst read as it lands never raises the count", async ({ browser }) => {
  const { tokens, dm, pageA, reads } = await openSlowConversation(browser);
  const counts = await sampleCounts(pageA, 2_500);
  const ids: string[] = [];
  for (let ordinal = 1; ordinal <= 6; ordinal++)
    ids.push(await post(tokens.bea, dm, `burst ${ordinal}`));
  const seen = await counts();
  expect(
    seen.filter(([badge, row]) => badge > 0 || row > 0),
    "neither the badge nor the row went up",
  ).toEqual([]);
  await expect
    .poll(() => reads.channel(dm), { message: "read up to the last" })
    .toContain(ids[5]);
  await expect(messagesBadge(pageA)).toHaveCount(0);
});

// A read that fails at the bottom is sent again by itself: the reader
// stays put and touches nothing.
test("a failed read in a conversation goes again by itself", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  await post(tokens.ada, dm, "hi");
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada, `/dm/${dm}`);
  await pastGate(pageA);
  await expect(rowByText(pageA, "hi")).toBeVisible();
  await focus(pageA);
  await pageA.route(
    "**/stoop.chat.v1.ChatService/MarkChannelRead",
    (route) => route.abort("failed"),
    { times: 1 },
  );
  const id = await post(tokens.bea, dm, "are you free?");
  await expect
    .poll(() => reads.channel(dm), {
      message: "the failed read, and the same read again",
    })
    .toEqual([id, id]);
  await expect(messagesBadge(pageA), "the count ends read").toHaveCount(0);
  await expect(dmRowBadge(pageA)).toHaveCount(0);
});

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

const messagesBadge = (p: Page) => p.locator(".space-pill.dms .pill-badge");
const dmRowBadge = (p: Page) => p.locator(".dm-link .channel-badge");
const tab = (p: Page, name: string) =>
  p.locator(".activity-tabs").getByRole("tab", { name });
const section = (p: Page, name: string) =>
  p.locator(`.activity-list section[aria-label="${name}"]`);
const markAll = (p: Page) => p.getByRole("button", { name: "Mark all read" });
const list = (p: Page) => p.locator(".channel-view .message-list");
const line = (p: Page, rootId: string) =>
  p.locator(`.channel-view #msg-${rootId} .thread-summary`);
const newCount = (p: Page, rootId: string) =>
  line(p, rootId).locator(".thread-new");

// See channel-reads.spec.ts: what must not happen is checked after a
// pause.
const QUIET = 1_000;

test("Mark all read on For you leaves a conversation's threads", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.bea, [ids.ada]);
  const root = await post(tokens.bea, dm, "message 1");
  for (let n = 2; n <= 5; n++) await post(tokens.bea, dm, `message ${n}`);
  for (let n = 1; n <= 3; n++) {
    await post(tokens.bea, dm, `reply ${n}`, { threadRootId: root });
  }
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/activity");
  await expect(messagesBadge(A), "five messages and three replies").toHaveText(
    "8",
  );

  await markAll(A).click();
  await expect(messagesBadge(A), "the replies kept in the thread").toHaveText(
    "3",
  );
  await tab(A, "Threads").click();
  const chip = section(A, "New").locator(".activity-card .activity-new");
  await expect(chip, "the thread's card counts them, with no @").toHaveText(
    "3 new",
  );
  await expect(chip, "and is at her").toHaveClass(/alert/);

  // The conversation's marker moved: it opens with no New line.
  await A.locator(".space-pill.dms").click();
  await expect(A).toHaveURL(new RegExp(`/dm/${dm}$`));
  await expect(rowByText(A, "message 5")).toBeVisible();
  await expect(A.locator(".channel-view .new-divider")).toHaveCount(0);
  await expect(messagesBadge(A)).toHaveText("3");

  await A.locator(".space-pill.activity").click();
  await tab(A, "Threads").click();
  await markAll(A).click();
  await expect(messagesBadge(A), "Threads read: no badge").toHaveCount(0);
});

test("a mention in a conversation's thread outlasts a send in its timeline", async ({
  browser,
}) => {
  const { suffix, tokens, ids } = await seed();
  const dm = await conversation(tokens.bea, [ids.ada]);
  const root = await post(tokens.bea, dm, "plans for friday?");
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, `/dm/${dm}`);
  await pastGate(A);
  await focus(A);
  await expect(messagesBadge(A), "the open conversation is read").toHaveCount(
    0,
  );

  await post(tokens.bea, dm, `${mention(ids.ada, `ada${suffix}`)} you choose`, {
    threadRootId: root,
  });
  await expect(messagesBadge(A)).toHaveText("1");
  await expect(newCount(A, root)).toHaveText("1 new");

  // Her own send moves the conversation's marker; the list is fetched
  // again for its read.
  const refetched = A.waitForResponse(/ChatService\/ListDirectMessages/);
  await say(A, "on it");
  await expect(rowByText(A, "on it")).toBeVisible();
  await refetched;
  await A.waitForTimeout(QUIET);
  await expect(messagesBadge(A), "the mention is still unread").toHaveText("1");
  await expect(newCount(A, root)).toHaveText("1 new");
});

test("a reply also sent to the conversation is read by opening it", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  const root = await post(tokens.ada, dm, "who is driving?");
  await post(tokens.bea, dm, "I can", { threadRootId: root, toChannel: true });
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await expect(messagesBadge(A)).toHaveText("1");

  await focus(A);
  await A.locator(".space-pill.dms").click();
  await expect(A).toHaveURL(new RegExp(`/dm/${dm}$`));
  await expect(rowByText(A, "I can")).toBeVisible();
  await expect(messagesBadge(A), "seen in the timeline: read").toHaveCount(0);
  await expect(line(A, root)).toBeVisible();
  await expect(newCount(A, root), "and the thread's line clears").toHaveCount(
    0,
  );
});

test("a thread-only reply before one shown stays unread", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  const root = await post(tokens.ada, dm, "who is driving?");
  await post(tokens.bea, dm, "thinking about it", { threadRootId: root });
  await post(tokens.bea, dm, "I can", { threadRootId: root, toChannel: true });
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await expect(messagesBadge(A)).toHaveText("2");

  await focus(A);
  await A.locator(".space-pill.dms").click();
  await expect(A).toHaveURL(new RegExp(`/dm/${dm}$`));
  await expect(rowByText(A, "I can")).toBeVisible();
  await expect(
    messagesBadge(A),
    "the shown one is read, the one kept in the thread is not",
  ).toHaveText("1");
  // The thread's marker stops before the reply kept in it, so the line
  // still counts both until the thread is read (messaging.md → Reads and
  // unreads, "In a direct message, seeing a reply in the timeline reads
  // it").
  await expect(newCount(A, root), "the line still shows new").toBeVisible();
  await expect(newCount(A, root)).toHaveClass(/alert/);
});

test("a reply under the other person's message turns the line red live", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, `/dm/${dm}`);
  await pastGate(A);
  await focus(A);
  const root = await post(tokens.bea, dm, "photos from the trip");
  await expect(rowByText(A, "photos from the trip")).toBeVisible();

  await post(tokens.bea, dm, "here's the first", { threadRootId: root });
  await expect(newCount(A, root), "a count, with no @").toHaveText("1 new");
  await expect(newCount(A, root), "red").toHaveClass(/alert/);
});

test("in a group, a thread badges an outsider only once it names them", async ({
  browser,
}) => {
  const { suffix, tokens, ids } = await seed({
    users: ["ada", "bea", "cy", "dee"],
  });
  const dm = await conversation(tokens.ada, [ids.bea, ids.cy, ids.dee]);
  const root = await post(tokens.ada, dm, "anyone for tennis?");
  const C = await (await browser.newContext()).newPage();
  await signIn(C, tokens.cy, `/dm/${dm}`);
  await pastGate(C);
  await focus(C);
  await expect(rowByText(C, "anyone for tennis?")).toBeVisible();
  await expect(messagesBadge(C), "the root is read").toHaveCount(0);

  await post(tokens.bea, dm, "me!", { threadRootId: root });
  await expect(line(C, root), "the reply reached her").toContainText("1 reply");
  await C.waitForTimeout(QUIET);
  await expect(
    messagesBadge(C),
    "a thread between two badges nobody else",
  ).toHaveCount(0);

  await post(tokens.bea, dm, `${mention(ids.cy, `cy${suffix}`)} you too?`, {
    threadRootId: root,
  });
  await expect(messagesBadge(C), "named in it, she is badged").toHaveText("1");
});

test("an arrival read as it lands never raises the count", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  await post(tokens.ada, dm, "hi");
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  // The read is slow to reach the server, so the count's refetch can land
  // before it.
  await A.route(
    "**/stoop.chat.v1.ChatService/MarkChannelRead",
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    },
  );
  await signIn(A, tokens.ada, `/dm/${dm}`);
  await pastGate(A);
  await expect(rowByText(A, "hi")).toBeVisible();
  await focus(A);

  // Every frame for a second and a half, the badge's number.
  await A.evaluate(() => {
    const seen: number[] = [];
    const w = window as unknown as { __badges: number[]; __sampled: boolean };
    w.__badges = seen;
    w.__sampled = false;
    const end = performance.now() + 1_500;
    const sample = () => {
      const text = document.querySelector(
        ".space-pill.dms .pill-badge",
      )?.textContent;
      seen.push(text ? Number(text) : 0);
      if (performance.now() < end) requestAnimationFrame(sample);
      else w.__sampled = true;
    };
    requestAnimationFrame(sample);
  });
  const id = await post(tokens.bea, dm, "are you free?");
  await A.waitForFunction(
    () => (window as unknown as { __sampled: boolean }).__sampled,
  );
  const badges = await A.evaluate(
    () => (window as unknown as { __badges: number[] }).__badges,
  );
  expect(badges.length, "sampled every frame").toBeGreaterThan(30);
  expect(
    badges.filter((n) => n > badges[0]),
    "the badge never went up",
  ).toEqual([]);
  expect(await reads.channel(dm), "the arrival was read").toContain(id);
  await expect(messagesBadge(A)).toHaveCount(0);
});

test("scrolled up in a conversation, an arrival counts until the bottom", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  for (let n = 1; n <= 30; n++) {
    await post(tokens.ada, dm, `note ${n}\nmore of ${n}\nthe end of ${n}`);
  }
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada, `/dm/${dm}`);
  await pastGate(A);
  await expect(rowByText(A, "the end of 30")).toBeVisible();
  await focus(A);
  await list(A).evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(A.locator(".channel-view .jump-latest")).toHaveText(
    "Jump to latest ↓",
  );

  const id = await post(tokens.bea, dm, "are you free?");
  await expect(messagesBadge(A), "the badge goes up at once").toHaveText("1");
  await expect(dmRowBadge(A), "and the row's").toHaveText("1");
  await A.waitForTimeout(QUIET);
  expect(await reads.channel(dm), "nothing read while scrolled up").toEqual([]);

  await wheelToBottom(A, list(A));
  await expect
    .poll(() => reads.channel(dm), { message: "at the bottom it is read" })
    .toEqual([id]);
  await expect(messagesBadge(A), "and the badge drops").toHaveCount(0);
  await expect(dmRowBadge(A)).toHaveCount(0);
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
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);

  await post(tokens.bea, muted, "one");
  await post(tokens.bea, muted, "two");
  // One from an unmuted conversation after them: once it counts, the
  // muted two would have by now.
  await post(tokens.cy, other, "three");
  await expect(messagesBadge(A), "only the unmuted one counts").toHaveText("1");

  const refetched = A.waitForResponse(/ChatService\/ListDirectMessages/);
  await rpc(
    "chat.v1.ChatService/SetChannelMuted",
    { channelId: muted, muted: false },
    tokens.ada,
  );
  await refetched;
  await A.waitForTimeout(QUIET);
  await expect(messagesBadge(A), "unmuting brings none back").toHaveText("1");

  // The list opens on the newest conversation, the unmuted one, which
  // reads it; the other's row has no count either.
  await focus(A);
  await A.locator(".space-pill.dms").click();
  await expect(A).toHaveURL(new RegExp(`/dm/${other}$`));
  await expect(messagesBadge(A)).toHaveCount(0);
  await expect(A.locator(".dm-link")).toHaveCount(2);
  await expect(dmRowBadge(A)).toHaveCount(0);
});

// Every frame for `ms`, the Messages badge's number and the conversation
// row's, from the first frame after this call.
async function sampleCounts(p: Page, ms: number) {
  await p.evaluate((ms) => {
    const seen: number[][] = [];
    const w = window as unknown as { __counts: number[][]; __sampled: boolean };
    w.__counts = seen;
    w.__sampled = false;
    const end = performance.now() + ms;
    const count = (selector: string) =>
      Number(document.querySelector(selector)?.textContent || 0);
    const sample = () => {
      seen.push([
        count(".space-pill.dms .pill-badge"),
        count(".dm-link .channel-badge"),
      ]);
      if (performance.now() < end) requestAnimationFrame(sample);
      else w.__sampled = true;
    };
    requestAnimationFrame(sample);
  }, ms);
  return async () => {
    await p.waitForFunction(
      () => (window as unknown as { __sampled: boolean }).__sampled,
    );
    return p.evaluate(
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
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await A.route(
    "**/stoop.chat.v1.ChatService/MarkChannelRead",
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    },
  );
  await signIn(A, tokens.ada, `/dm/${dm}`);
  await pastGate(A);
  await expect(rowByText(A, "hi")).toBeVisible();
  await focus(A);
  return { tokens, dm, A, reads };
}

// Taller than the view: measured before the scroll that follows it, the
// list is off its end for a moment, which is not the reader leaving.
test("a tall arrival read as it lands never raises the count", async ({
  browser,
}) => {
  const { tokens, dm, A, reads } = await openSlowConversation(browser);
  const counts = await sampleCounts(A, 2_000);
  const lines = Array.from({ length: 30 }, (_, n) => `tall line ${n + 1}`);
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
  await expect(messagesBadge(A)).toHaveCount(0);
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
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", () => r()));
  const link = `http://127.0.0.1:${(site.address() as { port: number }).port}/page`;
  try {
    const { tokens, dm, A, reads } = await openSlowConversation(browser);
    // Her own post with the link fills the preview cache.
    const warm = await post(tokens.ada, dm, `saw ${link}`);
    await expect(A.locator(`#msg-${warm} .link-preview`)).toBeVisible();
    const counts = await sampleCounts(A, 2_000);
    const id = await post(tokens.bea, dm, `look ${link}`);
    const seen = await counts();
    await expect(A.locator(`#msg-${id} .link-preview`)).toBeVisible();
    expect(
      seen.filter(([badge, row]) => badge > 0 || row > 0),
      "neither the badge nor the row went up",
    ).toEqual([]);
    await expect.poll(() => reads.channel(dm)).toContain(id);
    await expect(messagesBadge(A)).toHaveCount(0);
  } finally {
    site.close();
  }
});

// The first read's ChannelRead lands while the last arrival's read is
// still out: the count holds for the newest arrival shown read.
test("a burst read as it lands never raises the count", async ({ browser }) => {
  const { tokens, dm, A, reads } = await openSlowConversation(browser);
  const counts = await sampleCounts(A, 2_500);
  const ids: string[] = [];
  for (let n = 1; n <= 6; n++)
    ids.push(await post(tokens.bea, dm, `burst ${n}`));
  const seen = await counts();
  expect(
    seen.filter(([badge, row]) => badge > 0 || row > 0),
    "neither the badge nor the row went up",
  ).toEqual([]);
  await expect
    .poll(() => reads.channel(dm), { message: "read up to the last" })
    .toContain(ids[5]);
  await expect(messagesBadge(A)).toHaveCount(0);
});

// A read that fails at the bottom is sent again by itself: the reader
// stays put and touches nothing.
test("a failed read in a conversation goes again by itself", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.ada, [ids.bea]);
  await post(tokens.ada, dm, "hi");
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada, `/dm/${dm}`);
  await pastGate(A);
  await expect(rowByText(A, "hi")).toBeVisible();
  await focus(A);
  await A.route(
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
  await expect(messagesBadge(A), "the count ends read").toHaveCount(0);
  await expect(dmRowBadge(A)).toHaveCount(0);
});

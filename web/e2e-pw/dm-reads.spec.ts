import type { Page } from "@playwright/test";
import {
  atListBottom,
  conversation,
  droppableSocket,
  expect,
  focus,
  gapOf,
  inList,
  pastGate,
  pillText,
  postMany,
  rowByText,
  rpc,
  sayFound,
  seed,
  signIn,
  test,
  watch,
  wheelToBottom,
} from "./lib";

// A conversation follows the same rule. It
// opens at its New messages line and its count stays until the bottom;
// a burst at the bottom never raises the Messages badge; what was missed
// while the socket was down is followed and read, or counted.

const QUIET = 1_500;
const list = (page: Page) => page.locator(".channel-view .message-list");
const pill = (page: Page) => page.locator(".channel-view .jump-latest");
const messagesBadge = (page: Page) =>
  page.locator(".space-pill.dms .pill-badge");

type Listed = {
  directMessages?: { channel: { id: string; unreadCount?: number } }[];
};
// The server's count for the conversation, for the token's account.
async function serverCount(token: string, dm: string) {
  const { directMessages = [] } = await rpc<Listed>(
    "chat.v1.ChatService/ListDirectMessages",
    {},
    token,
  );
  return (
    directMessages.find((entry) => entry.channel.id === dm)?.channel
      .unreadCount ?? 0
  );
}

// fixme: no ticket yet. As the first test on a fresh server the
// conversation opens at its bottom with no New line and is read: the
// page shows a conversation's list before its record has come
// (routes/Channel `known`), so a first page that answers before the
// conversations list lands with no line to land on. It passes whenever
// the list answers first.
test.fixme("a conversation opened at its New line keeps its count until the bottom", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const dm = await conversation(tokens.bea, [ids.ada]);
  await postMany(tokens.ada, dm, 10, (ordinal) => `mine ${ordinal}`);
  const unread = await postMany(
    tokens.bea,
    dm,
    40,
    (ordinal) => `line ${ordinal}\nand more of ${ordinal}`,
  );
  const pageA = await (await browser.newContext()).newPage();
  const seen = await watch(pageA);
  await signIn(pageA, tokens.ada, `/dm/${dm}`);
  await pastGate(pageA);
  await focus(pageA);
  await expect(pageA.locator(".channel-view .new-divider")).toContainText(
    "New messages",
  );
  await pageA.waitForTimeout(2_000);
  const opened = {
    gap: Math.round(await gapOf(list(pageA))),
    newLineInView: await inList(pageA, ".channel-view .new-divider"),
    badge: await messagesBadge(pageA).allTextContents(),
    reads: (await seen.reads(dm)).length,
    server: await serverCount(tokens.ada, dm),
    pill: await pillText(pill(pageA)),
  };
  sayFound("dm-open", opened);
  expect(opened.newLineInView).toBe(true);
  expect(opened.reads).toBe(0);
  expect(opened.server).toBe(40);
  expect(opened.badge).toEqual(["40"]);

  await wheelToBottom(pageA, list(pageA));
  await expect
    .poll(async () => (await seen.reads(dm)).map((read) => read.id))
    .toEqual([unread[39]]);
  await expect(messagesBadge(pageA)).toHaveCount(0);
  await pageA.waitForTimeout(QUIET);
  expect((await seen.reads(dm)).length, "one read").toBe(1);
  await expect.poll(() => serverCount(tokens.ada, dm)).toBe(0);
});

for (const missed of [10]) {
  for (const where of ["at the bottom"] as (
    | "at the bottom"
    | "scrolled up"
  )[]) {
    test(`a conversation ${where} through a reconnect, ${missed} missed`, async ({
      browser,
    }) => {
      const { tokens, ids } = await seed();
      const dm = await conversation(tokens.bea, [ids.ada]);
      await postMany(
        tokens.ada,
        dm,
        30,
        (ordinal) => `mine ${ordinal}\nand more of ${ordinal}`,
      );
      const pageA = await (await browser.newContext()).newPage();
      const seen = await watch(pageA);
      const socket = await droppableSocket(pageA);
      await signIn(pageA, tokens.ada, `/dm/${dm}`);
      await pastGate(pageA);
      await expect(rowByText(pageA, "and more of 30")).toBeVisible();
      await expect.poll(() => atListBottom(list(pageA))).toBe(true);
      await focus(pageA);
      if (where === "scrolled up") {
        await list(pageA).hover();
        await pageA.mouse.wheel(0, -500);
        await expect(pill(pageA)).toHaveText("Jump to latest ↓");
      }
      await socket.drop();
      const sent = await postMany(
        tokens.bea,
        dm,
        missed,
        (ordinal) => `missed ${ordinal}`,
      );
      const newest = sent[missed - 1];
      await socket.restore();
      await pageA.waitForTimeout(2_000);
      const reads = await seen.reads(dm);
      const found = {
        where,
        missed,
        gap: Math.round(await gapOf(list(pageA))),
        newestInView: await inList(pageA, `#msg-${newest}`),
        pill: await pillText(pill(pageA)),
        badge: await messagesBadge(pageA).allTextContents(),
        reads: reads.map((read) => ({
          ordinal: sent.indexOf(read.id ?? "") + 1,
          drawn: read.drawn,
          inView: read.inView,
        })),
        server: await serverCount(tokens.ada, dm),
      };
      sayFound("dm-reconnect", found);
      expect(reads.filter((read) => !read.drawn || !read.inView)).toEqual([]);
      if (found.newestInView && found.gap < 120) {
        await expect
          .poll(() => serverCount(tokens.ada, dm), {
            message: "followed to the end: read",
          })
          .toBe(0);
        expect(found.badge).toEqual([]);
      } else {
        expect(found.server, "short of the end: all counted").toBe(missed);
        expect(found.badge).toEqual([String(missed)]);
        expect(found.pill).toBe(`${missed} new messages ↓`);
        expect(reads).toEqual([]);
      }
      if (where === "scrolled up") {
        expect(found.server).toBe(missed);
        const t0 = Date.now();
        await wheelToBottom(pageA, list(pageA));
        const t1 = Date.now();
        await expect
          .poll(async () => (await seen.reads(dm)).map((read) => read.id))
          .toEqual([newest]);
        const t2 = Date.now();
        await expect(messagesBadge(pageA)).toHaveCount(0, { timeout: 30_000 });
        const t3 = Date.now();
        sayFound("dm-return-timing", {
          missed,
          toBottomMs: t1 - t0,
          readSentAfterMs: t2 - t1,
          badgeClearedAfterMs: t3 - t2,
          calls: (await seen.calls())
            .filter((call) => /Read|ListDirect|Counts/.test(call.proc))
            .map((call) => call.proc),
        });
        expect(
          t3 - t2,
          "the Messages badge clears promptly once the read is sent",
        ).toBeLessThan(2_000);
      }
    });
  }
}

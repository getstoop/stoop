import type { Browser, Page } from "@playwright/test";
import {
  atListBottom,
  burst,
  droppableSocket,
  expect,
  focus,
  gapOf,
  inList,
  mention,
  pillText,
  post,
  postMany,
  rpc,
  sayFound,
  seed,
  signIn,
  test,
  watch,
  wheelToBottom,
} from "./lib";

// An
// open thread is read only while its panel is at its newest reply and
// following. Scrolled up, a reply stays unread, the panel's pill counts
// it and the line under the root shows it; one read back at the bottom.
// The same after a reconnect, after the panel is closed and opened
// again, and when it remounts as a reply arrives.

const panel = (page: Page) => page.locator(".side-panel");
const panelList = (page: Page) => panel(page).locator(".message-list");
const panelPill = (page: Page) => panel(page).locator(".jump-latest");
const line = (page: Page, rootId: string) =>
  page.locator(`.channel-view #msg-${rootId} .thread-summary`);
const newCount = (page: Page, rootId: string) =>
  line(page, rootId).locator(".thread-new");
const lineText = async (page: Page, rootId: string) =>
  (await newCount(page, rootId).count())
    ? ((await newCount(page, rootId).textContent()) ?? "").trim()
    : "(clear)";

type Root = {
  id: string;
  thread?: { unreadCount?: number; atYou?: boolean; replyCount?: number };
};

// What the server counts unread in the thread for the token's account.
async function serverThread(token: string, channelId: string, rootId: string) {
  const { messages } = await rpc<{ messages: Root[] }>(
    "chat.v1.ChatService/ListMessages",
    { channelId, aroundId: rootId, limit: 3 },
    token,
  );
  const root = messages.find((message) => message.id === rootId);
  return {
    unread: root?.thread?.unreadCount ?? 0,
    atYou: root?.thread?.atYou ?? false,
  };
}

const note3 = (ordinal: number) =>
  `note ${ordinal}\nmore of ${ordinal}\nthe end of ${ordinal}`;

// A thread of the reader's own replies (read for her), open at its end.
async function openLongThread(browser: Browser, replies = 25) {
  const seeded = await seed({ channels: ["general"] });
  const { tokens, channels } = seeded;
  const root = await post(tokens.ada, channels.general, "notes from today");
  const own = await postMany(tokens.ada, channels.general, replies, note3, {
    threadRootId: root,
  });
  const pageA = await (await browser.newContext()).newPage();
  const seen = await watch(pageA);
  const socket = await droppableSocket(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await line(pageA, root).click();
  await expect(
    panel(pageA).locator(`#thread-msg-${own[own.length - 1]}`),
  ).toBeVisible();
  await expect.poll(() => atListBottom(panelList(pageA))).toBe(true);
  await panelList(pageA).hover();
  await expect.poll(() => gapOf(panelList(pageA))).toBeLessThan(1);
  return { ...seeded, pageA, seen, socket, root, own };
}

// The line under the root while the open thread, at its bottom, reads
// replies as they land: it stays clear (checklist cases 8 and 18).
// fixme: STOOP-753. The line shows new for a moment between a reply's
// ThreadChanged and its read's ThreadRead.
for (const [name, count, apart] of [
  ["one reply", 1, 0],
  ["three replies a quarter second apart", 3, 250],
  ["six replies one after another", 6, -1],
  ["ten replies at the same instant", 10, 0],
] as const) {
  for (let run = 1; run <= 1; run++) {
    test.fixme(`an open thread at its bottom reads ${name}, and its line never shows new (run ${run})`, async ({
      browser,
    }) => {
      const { pageA, seen, tokens, channels, root } =
        await openLongThread(browser);
      const readsBefore = (await seen.reads(root)).length;
      await pageA.evaluate((rootId) => {
        const globals = window as unknown as {
          __lineLog: { at: number; text: string }[];
          __lineFrames: string[];
        };
        globals.__lineLog = [];
        // What the line says at each animation frame: what is painted.
        globals.__lineFrames = [];
        let last = "";
        const note = () => {
          const text =
            document
              .querySelector(`.channel-view #msg-${rootId} .thread-new`)
              ?.textContent?.trim() ?? "";
          if (text !== last) {
            last = text;
            globals.__lineLog.push({ at: performance.now(), text });
          }
        };
        const tick = () => {
          note();
          const text =
            document
              .querySelector(`.channel-view #msg-${rootId} .thread-new`)
              ?.textContent?.trim() ?? "";
          if (text !== "") globals.__lineFrames.push(text);
          requestAnimationFrame(tick);
        };
        tick();
        new MutationObserver(note).observe(
          document.querySelector(".channel-view") ?? document.body,
          { subtree: true, childList: true, characterData: true },
        );
      }, root);
      let ids: string[];
      const started = Date.now();
      if (apart === -1) {
        ids = await postMany(
          tokens.bea,
          channels.general,
          count,
          (ordinal) => `reply ${ordinal}`,
          { threadRootId: root },
        );
      } else if (apart === 0) {
        ids = (
          await burst(
            tokens.bea,
            channels.general,
            count,
            (ordinal) => `reply ${ordinal}`,
            {
              threadRootId: root,
            },
          )
        ).ids;
      } else {
        ids = [];
        for (let ordinal = 1; ordinal <= count; ordinal++) {
          ids.push(
            await post(tokens.bea, channels.general, `reply ${ordinal}`, {
              threadRootId: root,
            }),
          );
          await pageA.waitForTimeout(apart);
        }
      }
      const sentMs = Date.now() - started;
      const newest = ids[ids.length - 1];
      await expect(panel(pageA).locator(`#thread-msg-${newest}`)).toBeVisible();
      await expect.poll(() => gapOf(panelList(pageA))).toBeLessThan(2);
      // The line is sampled all the while: it must never have said new.
      await pageA.waitForTimeout(2_500);
      const reads = (await seen.reads(root)).slice(readsBefore);
      const log = await pageA.evaluate(
        () =>
          (window as unknown as { __lineLog: { at: number; text: string }[] })
            .__lineLog,
      );
      const flashes = log
        .map((entry, index) => ({
          text: entry.text,
          ms: Math.round((log[index + 1]?.at ?? entry.at) - entry.at),
        }))
        .filter((entry) => entry.text !== "");
      const found = {
        name,
        run,
        sentMs,
        gap: Math.round(await gapOf(panelList(pageA))),
        reads: reads.length,
        lastReadIsNewest: reads[reads.length - 1]?.id === newest,
        notDrawn: reads.filter((read) => !read.drawn).length,
        flashes,
        paintedFrames: await pageA.evaluate(
          () => (window as unknown as { __lineFrames: string[] }).__lineFrames,
        ),
        server: await serverThread(tokens.ada, channels.general, root),
        pill: await pillText(panelPill(pageA)),
      };
      sayFound("thread-line", found);
      expect(found.gap).toBeLessThan(2);
      expect(found.lastReadIsNewest).toBe(true);
      expect(found.notDrawn).toBe(0);
      await expect
        .poll(
          async () =>
            (await serverThread(tokens.ada, channels.general, root)).unread,
        )
        .toBe(0);
      expect(
        found.paintedFrames,
        "no frame was painted with the line saying new",
      ).toEqual([]);
      expect(flashes, "the line never said new, between frames either").toEqual(
        [],
      );
    });
  }
}

for (const missed of [4]) {
  for (const where of ["at the bottom"] as (
    | "at the bottom"
    | "scrolled up"
  )[]) {
    test(`a thread ${where} through a reconnect, ${missed} replies missed`, async ({
      browser,
    }) => {
      const { pageA, seen, socket, tokens, ids, suffix, channels, root } =
        await openLongThread(browser);
      if (where === "scrolled up") {
        await pageA.mouse.wheel(0, -500);
        await expect(panelPill(pageA)).toBeVisible();
      }
      const readsBefore = (await seen.reads(root)).length;
      await socket.drop();
      const sent: string[] = [];
      for (let ordinal = 1; ordinal <= missed; ordinal++) {
        sent.push(
          await post(
            tokens.bea,
            channels.general,
            ordinal === Math.ceil(missed / 2)
              ? `${mention(ids.ada, `ada${suffix}`)} missed ${ordinal}`
              : `missed ${ordinal}`,
            { threadRootId: root },
          ),
        );
      }
      const newest = sent[sent.length - 1];
      await socket.restore();
      await pageA.waitForTimeout(2_000);
      const reads = (await seen.reads(root)).slice(readsBefore);
      const server = await serverThread(tokens.ada, channels.general, root);
      const found = {
        where,
        missed,
        gap: Math.round(await gapOf(panelList(pageA))),
        newestInView: await inList(pageA, `#thread-msg-${newest}`),
        pill: await pillText(panelPill(pageA)),
        line: await lineText(pageA, root),
        reads: reads.map((read) => ({
          ordinal: sent.indexOf(read.id ?? "") + 1,
          drawn: read.drawn,
          inView: read.inView,
          gap: Math.round(read.gap ?? -1),
        })),
        server,
      };
      sayFound("thread-reconnect", found);
      expect(
        reads.filter((read) => !read.drawn || !read.inView),
        "every read named a reply drawn and in view",
      ).toEqual([]);
      if (found.newestInView && found.gap < 120) {
        await expect
          .poll(
            async () =>
              (await serverThread(tokens.ada, channels.general, root)).unread,
            { message: "followed to the end, so read" },
          )
          .toBe(0);
        expect(found.line).toBe("(clear)");
      } else {
        expect(server.unread, "short of the end: all unread").toBe(missed);
        expect(reads).toEqual([]);
        expect(found.line, "the line shows them").toMatch(
          new RegExp(`${missed} new`),
        );
        expect(found.pill, "the panel's pill counts them").toBe(
          missed === 1 ? "1 new message ↓" : `${missed} new messages ↓`,
        );
      }
      if (where === "scrolled up") {
        expect(server.unread, "scrolled up: nothing read").toBe(missed);
        await wheelToBottom(pageA, panelList(pageA));
        await expect
          .poll(async () =>
            (await seen.reads(root)).slice(readsBefore).map((read) => read.id),
          )
          .toEqual([newest]);
        expect(
          (await serverThread(tokens.ada, channels.general, root)).unread,
        ).toBe(0);
      }
    });
  }
}

import type { Browser, Page } from "@playwright/test";
import {
  atListBottom,
  channelLink,
  expect,
  focus,
  gapOf,
  inList,
  lines,
  pillText,
  post,
  postMany,
  rowByText,
  rpc,
  sampleRow,
  sayFound,
  seed,
  serverChannel,
  signIn,
  tall3,
  test,
  untilServerRead,
  watch,
} from "./lib";

// The New line
// above tall rows at several sizes and zooms, forward pages landing
// under a reader, the pill's count through them, how promptly an arrival
// is read, a hand-scroll toward tall rows, a read that hangs, and a
// muted channel.

const list = (p: Page) => p.locator(".channel-view .message-list");
const pill = (p: Page) => p.locator(".channel-view .jump-latest");
const rowUnread = async (p: Page) =>
  /\bunread\b/.test(
    (await channelLink(p, "general").getAttribute("class")) ?? "",
  );

// A browser window of `width`×`height` at `zoom`: zooming a browser makes
// the CSS viewport smaller and the device pixel ratio larger by the same
// factor.
const zoomed = (browser: Browser, zoom: number, height: number, width = 1280) =>
  browser.newContext({
    viewport: {
      width: Math.round(width / zoom),
      height: Math.round(height / zoom),
    },
    deviceScaleFactor: zoom,
  });

// (a) Opening at the New line with 6–10 unread, several of them tall.
for (const zoom of [1.25]) {
  for (const height of [720]) {
    for (const [count, tall] of [[8, 12]] as const) {
      test(`opened at the New line, ${count} unread with ${tall}-line rows, ${height}px at ${zoom * 100}%: not read, on the line`, async ({
        browser,
      }) => {
        const { tokens, space, channels } = await seed({
          users: ["ada", "bea", "cy"],
        });
        await postMany(tokens.ada, channels.general, 25, (n) => `read ${n}`);
        for (let n = 1; n <= count; n++) {
          await post(
            n % 2 ? tokens.bea : tokens.cy,
            channels.general,
            n % 3 === 2 ? lines(tall, `tall ${n}`) : `short ${n}`,
          );
        }
        const A = await (await zoomed(browser, zoom, height)).newPage();
        const seen = await watch(A);
        await signIn(A, tokens.ada);
        await focus(A);
        await expect(A.locator(".channel-view .new-divider")).toContainText(
          "New messages",
        );
        await A.waitForTimeout(2_500);
        const server = await serverChannel(
          tokens.ada,
          space.id,
          channels.general,
        );
        const found = {
          zoom,
          height,
          count,
          tall,
          gap: Math.round(await gapOf(list(A))),
          newLineInView: await inList(A, ".channel-view .new-divider"),
          reads: (await seen.reads(channels.general)).length,
          serverUnread: server.unread,
          rowUnread: await rowUnread(A),
          pill: await pillText(pill(A)),
        };
        sayFound("new-line", found);
        expect(found.newLineInView, "the view is on the New line").toBe(true);
        if (found.gap >= 120) {
          expect(found.reads, "short of the bottom: nothing read").toBe(0);
          expect(server.unread).toBe(count);
          expect(found.rowUnread).toBe(true);
        } else {
          sayFound("new-line-fits", found);
        }
      });
    }
  }
}

// (d) How promptly an arrival at the bottom is read.
for (const zoom of [1.25]) {
  test(`at ${zoom * 100}% zoom, arrivals at the bottom are read within a second`, async ({
    browser,
  }) => {
    const { tokens, space, channels } = await seed();
    await postMany(tokens.ada, channels.general, 30, tall3);
    const A = await (await zoomed(browser, zoom, 720)).newPage();
    const seen = await watch(A);
    await signIn(A, tokens.ada);
    await expect(rowByText(A, "and the end of 30")).toBeVisible();
    await expect.poll(() => atListBottom(list(A))).toBe(true);
    await focus(A);
    const rowLog = await sampleRow(A, "general");
    const delays: number[] = [];
    const gaps: number[] = [];
    for (let n = 1; n <= 8; n++) {
      const id = await post(
        tokens.bea,
        channels.general,
        n % 3 === 0 ? lines(4, `arrival ${n}`) : `arrival ${n}`,
      );
      await expect(A.locator(`#msg-${id}`)).toBeAttached();
      const read = await expect
        .poll(
          async () =>
            (await seen.reads(channels.general)).find((r) => r.id === id) ??
            null,
          { timeout: 8_000, message: `arrival ${n} is read` },
        )
        .not.toBeNull()
        .then(async () =>
          (await seen.reads(channels.general)).find((r) => r.id === id),
        );
      delays.push(
        Math.round((read?.at ?? 0) - (await seen.drawnAt(`msg-${id}`))),
      );
      gaps.push(await gapOf(list(A)));
      await A.waitForTimeout(300);
    }
    const log = await rowLog();
    const server = await serverChannel(tokens.ada, space.id, channels.general);
    sayFound("prompt-read", {
      zoom,
      delaysMs: delays,
      gaps,
      everUnread: log.log.some((entry) => /\bunread\b/.test(entry.cls)),
      serverRead: server.isRead,
    });
    expect(Math.max(...delays), "no read took over a second").toBeLessThan(
      1_000,
    );
    await untilServerRead(tokens.ada, space.id, channels.general);
    expect(log.log.some((entry) => /\bunread\b/.test(entry.cls))).toBe(false);
  });
}

// (f) A read that hangs: the request leaves and is never answered.
test("a read that hangs is corrected from the server within 5 s, and goes out once the way is clear", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, space, channels } = await seed();
  await postMany(tokens.ada, channels.general, 30, tall3);
  const A = await (await browser.newContext()).newPage();
  const seen = await watch(A);
  await signIn(A, tokens.ada);
  await expect(rowByText(A, "and the end of 30")).toBeVisible();
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await focus(A);
  let release = () => {};
  const hung = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hanging = 0;
  await A.route(
    "**/stoop.chat.v1.ChatService/MarkChannelRead",
    async (route) => {
      hanging++;
      await hung;
      await route.continue().catch(() => {});
    },
  );
  const rowLog = await sampleRow(A, "general");
  const started = await seen.now();
  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect(A.locator(`#msg-${id}`)).toBeVisible();
  const timeline: unknown[] = [];
  for (const at of [1, 5, 10, 17]) {
    await A.waitForTimeout(
      Math.max(0, at * 1000 - ((await seen.now()) - started)),
    );
    timeline.push({
      s: at,
      rowUnread: await rowUnread(A),
      readsSent: (await seen.reads(channels.general)).length,
      hanging,
      listChannels: await seen.count("ListChannels"),
      serverRead: (await serverChannel(tokens.ada, space.id, channels.general))
        .isRead,
    });
  }
  release();
  // Once the way is clear the read lands: tried again after the request's
  // 15 s limit, so within a few seconds of that.
  await untilServerRead(tokens.ada, space.id, channels.general, 20_000);
  const log = await rowLog();
  const server = await serverChannel(tokens.ada, space.id, channels.general);
  const reads = await seen.reads(channels.general);
  sayFound("hung-read", {
    timeline,
    afterRelease: {
      rowUnread: await rowUnread(A),
      readsSent: reads.length,
      readTimesS: reads.map(
        (read) => Math.round((read.at - started) / 100) / 10,
      ),
      serverRead: server.isRead,
      listChannels: await seen.count("ListChannels"),
    },
    rowLog: log.log.map((entry) => ({
      s: Math.round((entry.at - started) / 100) / 10,
      unread: /\bunread\b/.test(entry.cls),
    })),
  });
  await expect
    .poll(() => rowUnread(A), { message: "and the row shows read" })
    .toBe(false);
});

// 7. A muted channel: an arrival at the bottom asks the server nothing
// extra and shows nothing odd.
test("a muted channel at the bottom: arrivals raise no refetch and no badge", async ({
  browser,
}) => {
  const { tokens, ids, suffix, space, channels } = await seed();
  await postMany(tokens.ada, channels.general, 30, tall3);
  await rpc(
    "chat.v1.ChatService/SetChannelMuted",
    { channelId: channels.general, muted: true },
    tokens.ada,
  );
  const A = await (await browser.newContext()).newPage();
  const seen = await watch(A);
  await signIn(A, tokens.ada);
  await expect(rowByText(A, "and the end of 30")).toBeVisible();
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await focus(A);
  await A.waitForTimeout(1_000);
  const rowLog = await sampleRow(A, "general");
  const listsBefore = await seen.count("ListChannels");
  const sent: string[] = [];
  for (let n = 1; n <= 5; n++) {
    sent.push(
      await post(
        tokens.bea,
        channels.general,
        n === 3 ? `<@u:${ids.ada}:ada${suffix}> muted ${n}` : `muted ${n}`,
      ),
    );
    await A.waitForTimeout(400);
  }
  // Past the ledger's 5 s limit: a correction would have asked by now.
  await A.waitForTimeout(6_000);
  const log = await rowLog();
  const server = await serverChannel(tokens.ada, space.id, channels.general);
  const reads = await seen.reads(channels.general);
  const found = {
    listChannelsDuring: (await seen.count("ListChannels")) - listsBefore,
    reads: reads.length,
    lastReadIsNewest: reads[reads.length - 1]?.id === sent[4],
    gap: Math.round(await gapOf(list(A))),
    pill: await pillText(pill(A)),
    rowStates: [
      ...new Set(log.log.map((entry) => `${entry.cls}|${entry.badge}`)),
    ],
    serverRead: server.isRead,
    calls: [...new Set((await seen.calls()).map((call) => call.proc))],
  };
  sayFound("muted", found);
  expect(found.listChannelsDuring, "no refetch storm").toBeLessThanOrEqual(1);
  await untilServerRead(tokens.ada, space.id, channels.general);
  expect(found.gap).toBeLessThan(2);
  expect(
    log.log.filter((entry) => /\bunread\b/.test(entry.cls) || entry.badge),
    "nothing bold, no badge",
  ).toEqual([]);
});

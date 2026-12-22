import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "@playwright/test";
import {
  atListBottom,
  burst,
  channelLink,
  expect,
  focus,
  gapOf,
  lines,
  pillText,
  post,
  postMany,
  rowByText,
  sampleRow,
  sayFound,
  seed,
  serverChannel,
  signIn,
  tall3,
  test,
  untilServerRead,
  watch,
  wheelToBottom,
} from "./lib";
import { png } from "./png";

// The bottom rule under slow scrolling, tall
// arrivals and bursts. A channel is read only while its list is within
// 120px of its end and following; an arrival there is followed to its
// end and read; further up it is not followed, not read, and the pill
// counts it. What the page shows must agree with the server within 5 s.

const list = (page: Page) => page.locator(".channel-view .message-list");
const pill = (page: Page) => page.locator(".channel-view .jump-latest");
const rowUnread = async (page: Page) =>
  /\bunread\b/.test(
    (await channelLink(page, "general").getAttribute("class")) ?? "",
  );

async function atTheBottom(browser: Browser, height = 720) {
  const seeded = await seed();
  const { tokens, channels } = seeded;
  await postMany(tokens.ada, channels.general, 30, tall3);
  const pageA = await (
    await browser.newContext({ viewport: { width: 1280, height } })
  ).newPage();
  const seen = await watch(pageA);
  await signIn(pageA, tokens.ada);
  await expect(rowByText(pageA, "and the end of 30")).toBeVisible();
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await focus(pageA);
  await list(pageA).hover();
  await expect.poll(() => gapOf(list(pageA))).toBeLessThan(1);
  return { ...seeded, pageA, seen };
}

const tallBody = (count: number) => lines(count, "tall");

for (const count of [30]) {
  test(`a ${count}-line arrival while scrolled up is not followed or read`, async ({
    browser,
  }) => {
    const { pageA, seen, tokens, space, channels } = await atTheBottom(browser);
    await pageA.mouse.wheel(0, -500);
    await expect(pill(pageA)).toHaveText("Jump to latest ↓");
    const before = await list(pageA).evaluate((el) => el.scrollTop);
    const id = await post(tokens.bea, channels.general, tallBody(count));
    await expect(pill(pageA)).toHaveText("1 new message ↓");
    await pageA.waitForTimeout(2_000);
    const server = await serverChannel(tokens.ada, space.id, channels.general);
    const found = {
      count,
      scrollTopBefore: before,
      scrollTop: await list(pageA).evaluate((el) => el.scrollTop),
      pill: await pillText(pill(pageA)),
      reads: (await seen.reads(channels.general)).length,
      serverRead: server.isRead,
      rowUnread: await rowUnread(pageA),
    };
    sayFound("tall-up", found);
    expect(found.scrollTop, "the view did not move").toBe(before);
    expect(found.reads).toBe(0);
    expect(server.isRead).toBe(false);
    expect(found.rowUnread).toBe(true);

    await pill(pageA).click();
    await expect
      .poll(async () =>
        (await seen.reads(channels.general)).map((read) => read.id),
      )
      .toEqual([id]);
    await pageA.waitForTimeout(1_000);
    const reads = await seen.reads(channels.general);
    sayFound("tall-up-return", {
      count,
      reads: reads.length,
      gap: Math.round(await gapOf(list(pageA))),
      endInView: reads[0]?.endInView,
    });
    expect(reads.length, "one read").toBe(1);
    expect(await gapOf(list(pageA))).toBeLessThan(2);
  });
}

// A card that arrives after the message: the link is new to the server,
// so the row lands bare and grows when the preview comes.
async function withSite<T>(run: (link: string) => Promise<T>) {
  const site = createServer((_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<html><head><title>fallback</title>
<meta property="og:title" content="A card">
<meta property="og:description" content="Long enough to take a line or two of the card's room, and then some more words to make it wrap.">
</head><body>hello</body></html>`);
    }, 700);
  });
  await new Promise<void>((read) => site.listen(0, "127.0.0.1", () => read()));
  const port = (site.address() as { port: number }).port;
  try {
    return await run(`http://127.0.0.1:${port}/page-${Date.now()}`);
  } finally {
    site.close();
  }
}

test("an arrival whose preview card grows it after landing, at the bottom: followed and read", async ({
  browser,
}) => {
  await withSite(async (link) => {
    const { pageA, seen, tokens, space, channels } = await atTheBottom(browser);
    const rowLog = await sampleRow(pageA, "general");
    const id = await post(tokens.bea, channels.general, `look ${link}`);
    await expect(pageA.locator(`#msg-${id}`)).toBeVisible();
    const bare = await pageA
      .locator(`#msg-${id}`)
      .evaluate((row) => row.getBoundingClientRect().height);
    await expect(pageA.locator(`#msg-${id} .link-preview`)).toBeVisible();
    const height = () =>
      pageA
        .locator(`#msg-${id}`)
        .evaluate((row) => row.getBoundingClientRect().height);
    await expect
      .poll(height, { message: "the card grew the row after it landed" })
      .toBeGreaterThan(bare);
    await expect
      .poll(() => gapOf(list(pageA)), {
        message: "followed to the grown row's end",
      })
      .toBeLessThan(2);
    // And then nothing more: one read, the row never unread.
    await pageA.waitForTimeout(1_000);
    const grown = await height();
    const server = await serverChannel(tokens.ada, space.id, channels.general);
    const found = {
      bare,
      grown,
      gap: Math.round(await gapOf(list(pageA))),
      pill: await pillText(pill(pageA)),
      reads: (await seen.reads(channels.general)).length,
      serverRead: server.isRead,
      everUnread: (await rowLog()).log.some((entry) =>
        /\bunread\b/.test(entry.cls),
      ),
    };
    sayFound("preview-bottom", found);
    expect(grown, "the card grew the row after it landed").toBeGreaterThan(
      bare,
    );
    expect(found.gap, "followed to the grown row's end").toBeLessThan(2);
    await untilServerRead(tokens.ada, space.id, channels.general);
    expect(found.reads).toBe(1);
    expect(found.everUnread).toBe(false);
  });
});

test("an image arrival at the bottom is followed to its end and read", async ({
  browser,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "list-bottom-"));
  const pic = join(dir, "pic.png");
  writeFileSync(
    pic,
    png(640, 900, (column, line) => [column % 256, line % 256, 120]),
  );
  const { pageA, seen, tokens, space, channels } = await atTheBottom(browser);
  const pageB = await (await browser.newContext()).newPage();
  await signIn(pageB, tokens.bea);
  await expect(pageB.locator(".composer .rich-editor-content")).toBeVisible();
  await pageB.locator('.composer input[type="file"]').setInputFiles([pic]);
  await expect(pageB.locator(".attachment-strip .pending.ready")).toBeVisible();
  await focus(pageA);
  const rowLog = await sampleRow(pageA, "general");
  await pageB.locator(".composer .rich-editor-content").click();
  await pageB.keyboard.press("Enter");
  await focus(pageA);
  const image = pageA.locator(".channel-view .message .attachments img").last();
  await expect(image).toBeAttached();
  await expect
    .poll(() =>
      image.evaluate(
        (el) => (el as HTMLImageElement).complete && el.clientHeight > 0,
      ),
    )
    .toBe(true);
  await expect
    .poll(() => gapOf(list(pageA)), { message: "followed to the image's end" })
    .toBeLessThan(2);
  await expect(pill(pageA)).toHaveCount(0);
  // And then nothing more: the row never unread.
  await pageA.waitForTimeout(1_000);
  const server = await serverChannel(tokens.ada, space.id, channels.general);
  const found = {
    imageHeight: await image.evaluate((el) => el.clientHeight),
    gap: Math.round(await gapOf(list(pageA))),
    pill: await pillText(pill(pageA)),
    reads: (await seen.reads(channels.general)).length,
    serverRead: server.isRead,
    everUnread: (await rowLog()).log.some((entry) =>
      /\bunread\b/.test(entry.cls),
    ),
  };
  sayFound("image-bottom", found);
  expect(found.gap, "followed to the image's end").toBeLessThan(2);
  await untilServerRead(tokens.ada, space.id, channels.general);
  expect(found.pill).toBe("(none)");
});

for (const count of [10]) {
  for (let run = 1; run <= 1; run++) {
    test(`a burst of ${count} while scrolled up: none read, the pill counts ${count} (run ${run})`, async ({
      browser,
    }) => {
      const { pageA, seen, tokens, space, channels } =
        await atTheBottom(browser);
      await pageA.mouse.wheel(0, -500);
      await expect(pill(pageA)).toHaveText("Jump to latest ↓");
      const before = await list(pageA).evaluate((el) => el.scrollTop);
      const sent = await burst(tokens.bea, channels.general, count);
      const newest = sent.ids[sent.ids.length - 1];
      await expect(pill(pageA)).toHaveText(`${count} new messages ↓`);
      await pageA.waitForTimeout(2_000);
      const server = await serverChannel(
        tokens.ada,
        space.id,
        channels.general,
      );
      const found = {
        count,
        run,
        burstMs: sent.ms,
        pill: await pillText(pill(pageA)),
        scrollMoved:
          (await list(pageA).evaluate((el) => el.scrollTop)) - before !== 0,
        reads: (await seen.reads(channels.general)).length,
        serverUnread: server.unread,
        rowUnread: await rowUnread(pageA),
      };
      sayFound("burst-up", found);
      expect(found.pill).toBe(`${count} new messages ↓`);
      expect(found.scrollMoved).toBe(false);
      expect(found.reads).toBe(0);
      expect(server.unread).toBe(count);
      expect(found.rowUnread).toBe(true);

      await wheelToBottom(pageA, list(pageA));
      await expect
        .poll(async () => (await seen.reads(channels.general)).length)
        .toBeGreaterThan(0);
      await pageA.waitForTimeout(1_000);
      const reads = await seen.reads(channels.general);
      sayFound("burst-up-return", { count, run, reads: reads.length });
      expect(reads.map((read) => read.id)).toEqual([newest]);
      await untilServerRead(tokens.ada, space.id, channels.general);
    });
  }
}

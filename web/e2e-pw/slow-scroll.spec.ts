import type { Page } from "@playwright/test";
import {
  atListBottom,
  expect,
  focus,
  post,
  rowByText,
  seed,
  signIn,
  test,
  watchReads,
} from "./lib";

// Following ends on the reader's own movement away from the bottom, added
// up however slowly it came (a trackpad, the scrollbar, a pixel at a
// time), so the list never scrolls back down under a reader leaving it;
// and resting a little way up inside the threshold, nothing moves the
// list with nothing arriving (MessageList/bottom.ts, web.md → The message
// list).

const QUIET = 1_000;
const list = (page: Page) => page.locator(".channel-view .message-list");
const pill = (page: Page) => page.locator(".channel-view .jump-latest");
const gapOf = (page: Page) =>
  list(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);

const tall = (ordinal: number) =>
  `line ${ordinal}\nand more of ${ordinal}\nand the end of ${ordinal}`;

async function atTheBottom(page: Page) {
  const { tokens, channels } = await seed();
  for (let ordinal = 1; ordinal <= 30; ordinal++)
    await post(tokens.ada, channels.general, tall(ordinal));
  const reads = await watchReads(page);
  await signIn(page, tokens.ada);
  await expect(rowByText(page, "and the end of 30")).toBeVisible();
  await expect.poll(() => atListBottom(list(page))).toBe(true);
  await focus(page);
  await list(page).hover();
  // Settled at the end: the landing's follow scrolls are done.
  await expect.poll(() => gapOf(page)).toBeLessThan(1);
  return { tokens, channels, reads };
}

test("a pixel at a time up and out, the list never snaps back", async ({
  browser,
}) => {
  const pageA = await (await browser.newContext()).newPage();
  const { tokens, channels, reads } = await atTheBottom(pageA);

  let gap = await gapOf(pageA);
  for (let step = 1; step <= 200; step++) {
    await pageA.mouse.wheel(0, -1);
    // The wheel's scroll lands on a later frame: wait for it, then check
    // it was not undone.
    await expect.poll(() => gapOf(pageA)).toBeGreaterThan(gap);
    await pageA.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => resolve(0))),
    );
    const now = await gapOf(pageA);
    expect(now, `step ${step} stayed where the reader put it`).toBeGreaterThan(
      gap,
    );
    gap = now;
  }
  expect(gap, "about 200px up").toBeGreaterThanOrEqual(190);
  await expect(pill(pageA), "past the threshold the pill shows").toHaveText(
    "Jump to latest ↓",
  );
  await pageA.waitForTimeout(QUIET);
  expect(await gapOf(pageA), "and the list stays there").toBeCloseTo(gap, 0);

  await post(tokens.bea, channels.general, "while you were up there");
  await expect(pill(pageA), "an arrival counts on the pill").toHaveText(
    "1 new message ↓",
  );
  await pageA.waitForTimeout(QUIET);
  expect(await reads.channel(channels.general), "and is not read").toEqual([]);
  expect(await gapOf(pageA), "the list did not follow it").toBeGreaterThan(gap);
});

test("resting 60px up with nothing arriving, the list stays put", async ({
  browser,
}) => {
  const pageA = await (await browser.newContext()).newPage();
  await atTheBottom(pageA);
  await pageA.mouse.wheel(0, -60);
  await expect.poll(() => gapOf(pageA)).toBeGreaterThanOrEqual(59);
  const top = await list(pageA).evaluate((el) => el.scrollTop);
  // Every frame for three seconds, where the list is.
  const tops = await list(pageA).evaluate(
    (el) =>
      new Promise<number[]>((resolve) => {
        const seen: number[] = [];
        const end = performance.now() + 3_000;
        const sample = () => {
          seen.push(el.scrollTop);
          if (performance.now() < end) requestAnimationFrame(sample);
          else resolve(seen);
        };
        requestAnimationFrame(sample);
      }),
  );
  expect(tops.length, "sampled every frame").toBeGreaterThan(60);
  expect(
    tops.filter((sampled) => Math.abs(sampled - top) >= 1),
    "the position never moved",
  ).toEqual([]);
});

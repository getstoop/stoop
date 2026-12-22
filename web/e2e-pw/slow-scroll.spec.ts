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
const list = (p: Page) => p.locator(".channel-view .message-list");
const pill = (p: Page) => p.locator(".channel-view .jump-latest");
const gapOf = (p: Page) =>
  list(p).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);

const tall = (n: number) => `line ${n}\nand more of ${n}\nand the end of ${n}`;

async function atTheBottom(p: Page) {
  const { tokens, channels } = await seed();
  for (let n = 1; n <= 30; n++)
    await post(tokens.ada, channels.general, tall(n));
  const reads = await watchReads(p);
  await signIn(p, tokens.ada);
  await expect(rowByText(p, "and the end of 30")).toBeVisible();
  await expect.poll(() => atListBottom(list(p))).toBe(true);
  await focus(p);
  await list(p).hover();
  // Settled at the end: the landing's follow scrolls are done.
  await expect.poll(() => gapOf(p)).toBeLessThan(1);
  return { tokens, channels, reads };
}

test("a pixel at a time up and out, the list never snaps back", async ({
  browser,
}) => {
  const A = await (await browser.newContext()).newPage();
  const { tokens, channels, reads } = await atTheBottom(A);

  let gap = await gapOf(A);
  for (let step = 1; step <= 200; step++) {
    await A.mouse.wheel(0, -1);
    // The wheel's scroll lands on a later frame: wait for it, then check
    // it was not undone.
    await expect.poll(() => gapOf(A)).toBeGreaterThan(gap);
    await A.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => resolve(0))),
    );
    const now = await gapOf(A);
    expect(now, `step ${step} stayed where the reader put it`).toBeGreaterThan(
      gap,
    );
    gap = now;
  }
  expect(gap, "about 200px up").toBeGreaterThanOrEqual(190);
  await expect(pill(A), "past the threshold the pill shows").toHaveText(
    "Jump to latest ↓",
  );
  await A.waitForTimeout(QUIET);
  expect(await gapOf(A), "and the list stays there").toBeCloseTo(gap, 0);

  await post(tokens.bea, channels.general, "while you were up there");
  await expect(pill(A), "an arrival counts on the pill").toHaveText(
    "1 new message ↓",
  );
  await A.waitForTimeout(QUIET);
  expect(await reads.channel(channels.general), "and is not read").toEqual([]);
  expect(await gapOf(A), "the list did not follow it").toBeGreaterThan(gap);
});

test("resting 60px up with nothing arriving, the list stays put", async ({
  browser,
}) => {
  const A = await (await browser.newContext()).newPage();
  await atTheBottom(A);
  await A.mouse.wheel(0, -60);
  await expect.poll(() => gapOf(A)).toBeGreaterThanOrEqual(59);
  const top = await list(A).evaluate((el) => el.scrollTop);
  // Every frame for three seconds, where the list is.
  const tops = await list(A).evaluate(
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
    tops.filter((t) => Math.abs(t - top) >= 1),
    "the position never moved",
  ).toEqual([]);
});

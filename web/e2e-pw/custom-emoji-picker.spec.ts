import type { Browser, Page, Route } from "@playwright/test";
import { addCustomEmoji } from "../e2e/seed.mjs";
import { animatedGif } from "./gif";
import { expect, rowByText, say, seed, signIn, test } from "./lib";

// The picker plays custom emoji once the stills on screen have loaded
// (STOOP-702): stills first, then the animated files of those on screen,
// a few at a time, and nothing animated under reduced motion or after
// the picker closes. Everything here is asserted on requests.

// ANIMATIONS_AT_ONCE in components/EmojiPicker/emojiLoader.ts.
const AT_ONCE = 3;
// More than the picker shows: its last rows are well off screen.
const COUNT = 120;

type Emoji = { name: string; fileId: string; stillFileId: string };

// Animated emoji, each its own colours so no two share a file, named to
// sort in the order they were added.
async function addAnimated(token: string, count: number): Promise<Emoji[]> {
  const added: Emoji[] = [];
  for (let index = 0; index < count; index++) {
    const shade = (index * 2) % 256;
    added.push(
      await addCustomEmoji(
        token,
        `moving_${String(index).padStart(3, "0")}`,
        animatedGif(16, [
          [shade, 40, 40],
          [40, shade, 200],
        ]),
      ),
    );
  }
  return added;
}

// Every /files request the page makes, in order, and a way to hold an
// answer back until the spec lets it go.
function watchFiles(page: Page) {
  const asked: string[] = [];
  const held = new Map<string, Route>();
  const holding = new Set<string>();
  const failing = new Set<string>();
  page.route("**/files/*", async (route) => {
    const fileId = new URL(route.request().url()).pathname.split("/").pop();
    if (!fileId) return route.continue();
    asked.push(fileId);
    if (failing.has(fileId)) return route.fulfill({ status: 500 });
    if (holding.has(fileId)) {
      held.set(fileId, route);
      return;
    }
    return route.continue();
  });
  return {
    asked,
    held,
    hold: (fileId: string) => holding.add(fileId),
    stopHolding: () => holding.clear(),
    fail: (fileId: string) => failing.add(fileId),
    release: async (fileId: string) => {
      holding.delete(fileId);
      await held.get(fileId)?.continue();
      held.delete(fileId);
    },
  };
}

const picker = (page: Page) => page.locator(".emoji-picker");
const option = (page: Page, emoji: Emoji) =>
  picker(page).locator(`.emoji-custom .emoji-option[title=":${emoji.name}:"]`);

async function openPicker(page: Page, text: string) {
  const row = rowByText(page, text);
  await row.hover();
  await row.locator('.message-action[aria-label="Add reaction"]').click();
  await expect(picker(page)).toBeVisible();
}

// The names of the custom emoji the picker's scroll view shows.
const onScreen = (page: Page) =>
  page.evaluate(() => {
    const body = document.querySelector(".emoji-body");
    if (!body) return [];
    const view = body.getBoundingClientRect();
    return [...document.querySelectorAll(".emoji-custom .emoji-option")]
      .filter((button) => {
        const box = button.getBoundingClientRect();
        return box.bottom > view.top && box.top < view.bottom;
      })
      .map((button) => button.getAttribute("title") ?? "");
  });

test("stills first, then a few animations at a time, only on screen", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const emoji = await addAnimated(tokens.ada, COUNT);
  const animated = new Set(emoji.map((each) => each.fileId));
  const page = await (await browser.newContext()).newPage();
  const files = watchFiles(page);
  await signIn(page, tokens.ada);
  await say(page, "pick one");

  // One still held back, one failing, every animated answer held.
  const [first, second] = emoji;
  files.hold(first.stillFileId);
  files.fail(second.stillFileId);
  for (const each of emoji) files.hold(each.fileId);
  await openPicker(page, "pick one");

  await expect.poll(() => files.held.has(first.stillFileId)).toBe(true);
  // A not-happened check: it keeps its sleep.
  await page.waitForTimeout(1000);
  expect(
    files.asked.filter((fileId) => animated.has(fileId)),
    "nothing animated while a still is out",
  ).toEqual([]);

  await files.release(first.stillFileId);
  await expect.poll(() => files.held.size).toBe(AT_ONCE);
  await page.waitForTimeout(1000);
  expect(files.held.size, "no more than the limit at once").toBe(AT_ONCE);

  // Every one on screen loads, and plays; none off it is asked for.
  const shown = new Set(await onScreen(page));
  const onScreenEmoji = emoji.filter((each) => shown.has(`:${each.name}:`));
  expect(onScreenEmoji.length).toBeGreaterThan(AT_ONCE);
  expect(onScreenEmoji.length).toBeLessThan(COUNT);
  files.stopHolding();
  for (const fileId of [...files.held.keys()]) await files.release(fileId);
  for (const each of onScreenEmoji) {
    await expect(option(page, each).locator("img")).toHaveAttribute(
      "src",
      `/files/${each.fileId}`,
    );
  }
  const last = emoji[COUNT - 1];
  expect(files.asked).not.toContain(last.fileId);
  expect(files.asked).not.toContain(last.stillFileId);

  // Scrolled to: its still, then its animation.
  await option(page, last).scrollIntoViewIfNeeded();
  await expect(option(page, last).locator("img")).toHaveAttribute(
    "src",
    `/files/${last.fileId}`,
  );
  expect(files.asked.indexOf(last.stillFileId)).toBeLessThan(
    files.asked.indexOf(last.fileId),
  );
});

test("pointing at one plays it ahead of the queue; search and Recent play", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const emoji = await addAnimated(tokens.ada, 4);
  const page = await (await browser.newContext()).newPage();
  const files = watchFiles(page);
  await signIn(page, tokens.ada);
  await say(page, "pick one");
  // A still held back keeps the queue waiting.
  files.hold(emoji[0].stillFileId);
  await openPicker(page, "pick one");
  await expect.poll(() => files.held.size).toBe(1);
  await option(page, emoji[3]).hover();
  await expect(option(page, emoji[3]).locator("img")).toHaveAttribute(
    "src",
    `/files/${emoji[3].fileId}`,
  );
  expect(files.asked).not.toContain(emoji[2].fileId);
  await files.release(emoji[0].stillFileId);

  // Search results play the same way.
  await picker(page).getByLabel("Search emoji").fill(emoji[1].name);
  await expect(
    picker(page).locator(".emoji-results .emoji-option img"),
  ).toHaveAttribute("src", `/files/${emoji[1].fileId}`);

  // So does Recent.
  await picker(page).getByLabel("Search emoji").press("Enter");
  await openPicker(page, "pick one");
  await expect(
    picker(page).locator(
      `.emoji-recent .emoji-option[title=":${emoji[1].name}:"] img`,
    ),
  ).toHaveAttribute("src", `/files/${emoji[1].fileId}`);
});

test("reduced motion asks for nothing animated", async ({ browser }) => {
  const { tokens } = await seed({ channels: ["general"] });
  const emoji = await addAnimated(tokens.ada, 4);
  const animated = new Set(emoji.map((each) => each.fileId));
  const page = await (
    await browser.newContext({ reducedMotion: "reduce" })
  ).newPage();
  const files = watchFiles(page);
  await signIn(page, tokens.ada);
  await say(page, "pick one");
  await openPicker(page, "pick one");
  for (const each of emoji) {
    await expect(option(page, each).locator("img")).toHaveAttribute(
      "src",
      `/files/${each.stillFileId}`,
    );
  }
  await option(page, emoji[0]).hover();
  // A not-happened check: it keeps its sleep.
  await page.waitForTimeout(1000);
  expect(files.asked.filter((fileId) => animated.has(fileId))).toEqual([]);
});

// A picker of animated emoji whose first still is held back, so nothing
// animated has started yet.
async function heldOpen(browser: Browser, count: number) {
  const { tokens } = await seed({ channels: ["general"] });
  const emoji = await addAnimated(tokens.ada, count);
  const page = await (await browser.newContext()).newPage();
  const files = watchFiles(page);
  await signIn(page, tokens.ada);
  await say(page, "pick one");
  files.hold(emoji[0].stillFileId);
  await openPicker(page, "pick one");
  await expect.poll(() => files.held.size).toBe(1);
  const animated = new Set(emoji.map((each) => each.fileId));
  const askedAnimated = () =>
    files.asked.filter((fileId) => animated.has(fileId));
  return { emoji, page, files, askedAnimated };
}

test("closing the picker starts nothing", async ({ browser }) => {
  const { emoji, page, files, askedAnimated } = await heldOpen(browser, 12);
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await files.release(emoji[0].stillFileId);
  // A not-happened check: it keeps its sleep.
  await page.waitForTimeout(1000);
  expect(askedAnimated()).toEqual([]);
});

test("a search starts nothing for what it hides", async ({ browser }) => {
  const { emoji, page, askedAnimated } = await heldOpen(browser, 12);
  const wanted = emoji[5];
  await picker(page).getByLabel("Search emoji").fill(wanted.name);
  await expect(
    picker(page).locator(".emoji-results .emoji-option img"),
  ).toHaveAttribute("src", `/files/${wanted.fileId}`);
  // A not-happened check: it keeps its sleep.
  await page.waitForTimeout(1000);
  // Which files, not how often: a route here turns the browser's cache
  // off, and the loaded file put in the page may then be asked for again.
  expect([...new Set(askedAnimated())]).toEqual([wanted.fileId]);
});

test("a still scrolled past does not hold up those on screen", async ({
  browser,
}) => {
  const { emoji, page } = await heldOpen(browser, COUNT);
  const last = emoji[COUNT - 1];
  await option(page, last).scrollIntoViewIfNeeded();
  await expect(option(page, last).locator("img")).toHaveAttribute(
    "src",
    `/files/${last.fileId}`,
  );
});

test("closing drops the animated files still loading", async ({ browser }) => {
  const { tokens } = await seed({ channels: ["general"] });
  const emoji = await addAnimated(tokens.ada, 12);
  const animated = new Set(emoji.map((each) => `/files/${each.fileId}`));
  const page = await (await browser.newContext()).newPage();
  const dropped: string[] = [];
  page.on("requestfailed", (request) => {
    const path = new URL(request.url()).pathname;
    if (animated.has(path)) dropped.push(path);
  });
  const files = watchFiles(page);
  await signIn(page, tokens.ada);
  await say(page, "pick one");
  for (const each of emoji) files.hold(each.fileId);
  await openPicker(page, "pick one");
  await expect.poll(() => files.held.size).toBe(AT_ONCE);
  await page.keyboard.press("Escape");
  await expect.poll(() => dropped.length).toBe(AT_ONCE);
});

test("an animation that fails gives way to the still", async ({ browser }) => {
  const { emoji, page, files } = await heldOpen(browser, 4);
  const [, pointed, queued] = emoji;
  files.fail(pointed.fileId);
  files.fail(queued.fileId);
  const drawn = (each: Emoji) =>
    option(page, each)
      .locator("img")
      .evaluate((img: HTMLImageElement) => ({
        src: img.getAttribute("src"),
        loaded: img.complete && img.naturalWidth > 0,
      }));

  // Pointed at while the queue waits: it tries, fails, and shows its
  // still again, without asking twice.
  await option(page, pointed).hover();
  await expect
    .poll(() => drawn(pointed))
    .toEqual({ src: `/files/${pointed.stillFileId}`, loaded: true });
  await option(page, emoji[3]).hover();
  await option(page, pointed).hover();

  // Failed in the queue: it keeps its still, and pointing at it asks no
  // more.
  await files.release(emoji[0].stillFileId);
  await expect
    .poll(() => files.asked.filter((fileId) => fileId === queued.fileId))
    .toHaveLength(1);
  await option(page, queued).hover();
  // A not-happened check: it keeps its sleep.
  await page.waitForTimeout(1000);
  expect(await drawn(queued)).toEqual({
    src: `/files/${queued.stillFileId}`,
    loaded: true,
  });
  expect(files.asked.filter((fileId) => fileId === queued.fileId)).toHaveLength(
    1,
  );
  expect(
    files.asked.filter((fileId) => fileId === pointed.fileId),
  ).toHaveLength(1);
});

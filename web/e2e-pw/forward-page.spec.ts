import type { Browser, Page } from "@playwright/test";
import {
  expect,
  focus,
  pastGate,
  post,
  rowByText,
  sayFound,
  seed,
  signIn,
  test,
  watchReads,
} from "./lib";

// A newer page of history, loaded by scrolling down from a link to an old
// message, is not an arrival: nobody posted, so the "Jump to latest" pill
// counts nothing new, and the view stays where the reader scrolled to,
// also when the page ends with one of the reader's own messages
// (web.md → The message list).

const QUIET = 1_000;
const TOTAL = 300;
const list = (page: Page) => page.locator(".channel-view .message-list");
const pill = (page: Page) => page.locator(".channel-view .jump-latest");
const held = (page: Page) =>
  list(page).evaluate((el) => Number(el.getAttribute("data-rows")));
const gap = (page: Page) =>
  list(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);

for (const author of ["bea", "ada"] as const) {
  const whose = author === "ada" ? "the reader's own" : "someone else's";

  test(`a newer page of ${whose} messages is not counted or followed`, async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const { tokens, space, channels } = await seed();
    const ids: string[] = [];
    for (let ordinal = 1; ordinal <= TOTAL; ordinal++) {
      ids.push(await post(tokens[author], channels.general, `line ${ordinal}`));
    }
    const pageA = await (await browser.newContext()).newPage();
    const reads = await watchReads(pageA);
    await signIn(
      pageA,
      tokens.ada,
      `/s/${space.id}/c/${channels.general}?m=${ids[19]}`,
    );
    await pastGate(pageA);
    await expect(rowByText(pageA, "line 20").first()).toBeVisible();
    await expect(pill(pageA), "the newest is not loaded").toHaveText(
      "Jump to latest ↓",
    );
    await focus(pageA);

    // Down by the wheel until a newer page has come, twice over.
    const texts: string[] = [];
    for (let pageNumber = 1; pageNumber <= 2; pageNumber++) {
      const before = await held(pageA);
      await list(pageA).hover();
      await expect(async () => {
        await pageA.mouse.wheel(0, 400);
        expect(await held(pageA)).toBeGreaterThan(before);
      }, "a newer page lands").toPass({ timeout: 30_000 });
      await pageA.waitForTimeout(QUIET);
      texts.push(
        (await pill(pageA).count())
          ? ((await pill(pageA).textContent()) ?? "")
          : "(no pill)",
      );
      const found = {
        author,
        page: pageNumber,
        rows: await held(pageA),
        pill: texts[texts.length - 1],
        gap: await gap(pageA),
        newestDrawn: await rowByText(pageA, `line ${TOTAL}`).count(),
      };
      sayFound("forward-page", found);
      expect(found.newestDrawn, "the view did not run on to the end").toBe(0);
      expect(found.gap, "nor to the end of the page").toBeGreaterThan(120);
    }
    expect(texts, "the pill counts nothing new").toEqual([
      "Jump to latest ↓",
      "Jump to latest ↓",
    ]);
    expect(await reads.channel(channels.general), "nothing is read").toEqual(
      [],
    );
  });
}

// Opens the channel on a link `back` messages before the newest of
// `total`, all someone else's.
async function openBack(browser: Browser, total: number, back: number) {
  const { tokens, space, channels } = await seed();
  const ids: string[] = [];
  for (let ordinal = 1; ordinal <= total; ordinal++) {
    ids.push(await post(tokens.bea, channels.general, `line ${ordinal}`));
  }
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(
    pageA,
    tokens.ada,
    `/s/${space.id}/c/${channels.general}?m=${ids[total - back - 1]}`,
  );
  await pastGate(pageA);
  await expect(rowByText(pageA, `line ${total - back}`).first()).toBeVisible();
  await expect(pill(pageA)).toHaveText("Jump to latest ↓");
  await focus(pageA);
  return { pageA, reads, tokens, channel: channels.general };
}

// Holds every page of history back by `ms` from here on.
const slowPages = (page: Page, ms: number) =>
  page.route("**/stoop.chat.v1.ChatService/ListMessages", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue();
  });

// To the end of what is loaded and onto the skeleton that stands for the
// page still out, as the End key or the scrollbar does, until the list
// rests at the skeleton's end.
async function toLoadedEnd(page: Page) {
  await expect(async () => {
    await list(page).evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    // Still there a moment on: the skeleton grows as it is measured.
    await page.waitForTimeout(150);
    expect(await gap(page)).toBeLessThan(5);
  }).toPass();
  await expect(page.locator(".message-list-foot")).toHaveAttribute(
    "data-live",
    "false",
  );
}

// A reader resting on the skeleton is at the end of what is loaded, not
// at the channel's newest: the last page landing under them is still a
// page, and the view stays on the row they were at.
test("a reader on the skeleton stays put when the last page lands", async ({
  browser,
}) => {
  const { pageA, reads, channel } = await openBack(browser, 120, 60);
  await slowPages(pageA, 600);
  const before = await held(pageA);
  await toLoadedEnd(pageA);
  await expect
    .poll(() => held(pageA), { timeout: 20_000 })
    .toBeGreaterThan(before);
  await pageA.waitForTimeout(QUIET);
  const found = {
    rows: await held(pageA),
    gap: await gap(pageA),
    pill: (await pill(pageA).count())
      ? await pill(pageA).textContent()
      : "(no pill)",
    newestInView: await rowByText(pageA, "line 120")
      .isVisible()
      .catch(() => false),
    reads: (await reads.channel(channel)).length,
  };
  sayFound("forward-page", found);
  // A page short of full is the last.
  expect(found.rows - before, "the last page").toBeLessThan(50);
  expect(found.gap, "the view is not at the end").toBeGreaterThan(120);
  expect(found.pill).toBe("Jump to latest ↓");
  expect(found.reads, "nothing is read").toBe(0);
});

test("a reader who touched the skeleton a page back is not pulled to the newest", async ({
  browser,
}) => {
  const { pageA, reads, channel } = await openBack(browser, 200, 110);
  await slowPages(pageA, 600);
  const first = await held(pageA);
  await toLoadedEnd(pageA);
  await expect.poll(() => held(pageA), { timeout: 20_000 }).toBe(first + 50);
  await pageA.unroute("**/stoop.chat.v1.ChatService/ListMessages");
  await pageA.waitForTimeout(QUIET);
  // On by the wheel, a little at a time, until the last page has come.
  await list(pageA).hover();
  await expect(async () => {
    await pageA.mouse.wheel(0, 100);
    expect(await held(pageA)).toBeGreaterThan(first + 50);
  }, "the last page lands").toPass({ timeout: 60_000 });
  await pageA.waitForTimeout(QUIET);
  const found = {
    rows: await held(pageA),
    gap: await gap(pageA),
    pill: (await pill(pageA).count())
      ? await pill(pageA).textContent()
      : "(no pill)",
    reads: (await reads.channel(channel)).length,
  };
  sayFound("forward-page", found);
  expect(found.gap, "the view is not at the end").toBeGreaterThan(120);
  expect(found.pill).toBe("Jump to latest ↓");
  expect(found.reads, "nothing is read").toBe(0);
});

// Messages that arrived while the newest page was not loaded are counted
// on the pill, and still are once the last page has brought their rows.
test("the pill keeps its count of arrivals when the last page lands", async ({
  browser,
}) => {
  const { pageA, reads, tokens, channel } = await openBack(browser, 120, 60);
  for (let ordinal = 1; ordinal <= 3; ordinal++)
    await post(tokens.bea, channel, `news ${ordinal}`);
  await expect(pill(pageA)).toHaveText("3 new messages ↓");
  const before = await held(pageA);
  await list(pageA).hover();
  await expect(async () => {
    await pageA.mouse.wheel(0, 100);
    expect(await held(pageA)).toBeGreaterThan(before);
  }, "the last page lands").toPass({ timeout: 60_000 });
  await pageA.waitForTimeout(QUIET);
  const found = {
    paged: (await held(pageA)) - before,
    gap: await gap(pageA),
    pill: (await pill(pageA).count())
      ? await pill(pageA).textContent()
      : "(no pill)",
    reads: (await reads.channel(channel)).length,
  };
  sayFound("forward-page", found);
  expect(found.gap, "the view is not at the end").toBeGreaterThan(120);
  expect(found.pill, "the arrivals are still counted").toBe("3 new messages ↓");
  expect(found.reads, "nothing is read").toBe(0);
});

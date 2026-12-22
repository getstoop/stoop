import type { Browser, Page } from "@playwright/test";
import {
  expect,
  focus,
  pastGate,
  post,
  rowByText,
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
const list = (p: Page) => p.locator(".channel-view .message-list");
const pill = (p: Page) => p.locator(".channel-view .jump-latest");
const held = (p: Page) =>
  list(p).evaluate((el) => Number(el.getAttribute("data-rows")));
const gap = (p: Page) =>
  list(p).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);

for (const author of ["bea", "ada"] as const) {
  const whose = author === "ada" ? "the reader's own" : "someone else's";

  test(`a newer page of ${whose} messages is not counted or followed`, async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const { tokens, space, channels } = await seed();
    const ids: string[] = [];
    for (let n = 1; n <= TOTAL; n++) {
      ids.push(await post(tokens[author], channels.general, `line ${n}`));
    }
    const A = await (await browser.newContext()).newPage();
    const reads = await watchReads(A);
    await signIn(
      A,
      tokens.ada,
      `/s/${space.id}/c/${channels.general}?m=${ids[19]}`,
    );
    await pastGate(A);
    await expect(rowByText(A, "line 20").first()).toBeVisible();
    await expect(pill(A), "the newest is not loaded").toHaveText(
      "Jump to latest ↓",
    );
    await focus(A);

    // Down by the wheel until a newer page has come, twice over.
    const texts: string[] = [];
    for (let page = 1; page <= 2; page++) {
      const before = await held(A);
      await list(A).hover();
      await expect(async () => {
        await A.mouse.wheel(0, 400);
        expect(await held(A)).toBeGreaterThan(before);
      }, "a newer page lands").toPass({ timeout: 30_000 });
      await A.waitForTimeout(QUIET);
      texts.push(
        (await pill(A).count())
          ? ((await pill(A).textContent()) ?? "")
          : "(no pill)",
      );
      const found = {
        author,
        page,
        rows: await held(A),
        pill: texts[texts.length - 1],
        gap: await gap(A),
        newestDrawn: await rowByText(A, `line ${TOTAL}`).count(),
      };
      console.log(JSON.stringify(found));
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
  for (let n = 1; n <= total; n++) {
    ids.push(await post(tokens.bea, channels.general, `line ${n}`));
  }
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(
    A,
    tokens.ada,
    `/s/${space.id}/c/${channels.general}?m=${ids[total - back - 1]}`,
  );
  await pastGate(A);
  await expect(rowByText(A, `line ${total - back}`).first()).toBeVisible();
  await expect(pill(A)).toHaveText("Jump to latest ↓");
  await focus(A);
  return { A, reads, tokens, channel: channels.general };
}

// Holds every page of history back by `ms` from here on.
const slowPages = (p: Page, ms: number) =>
  p.route("**/stoop.chat.v1.ChatService/ListMessages", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue();
  });

// To the end of what is loaded and onto the skeleton that stands for the
// page still out, as the End key or the scrollbar does, until the list
// rests at the skeleton's end.
async function toLoadedEnd(p: Page) {
  await expect(async () => {
    await list(p).evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    // Still there a moment on: the skeleton grows as it is measured.
    await p.waitForTimeout(150);
    expect(await gap(p)).toBeLessThan(5);
  }).toPass();
  await expect(p.locator(".message-list-foot")).toHaveAttribute(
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
  const { A, reads, channel } = await openBack(browser, 120, 60);
  await slowPages(A, 600);
  const before = await held(A);
  await toLoadedEnd(A);
  await expect.poll(() => held(A), { timeout: 20_000 }).toBeGreaterThan(before);
  await A.waitForTimeout(QUIET);
  const found = {
    rows: await held(A),
    gap: await gap(A),
    pill: (await pill(A).count()) ? await pill(A).textContent() : "(no pill)",
    newestInView: await rowByText(A, "line 120")
      .isVisible()
      .catch(() => false),
    reads: (await reads.channel(channel)).length,
  };
  console.log(JSON.stringify(found));
  // A page short of full is the last.
  expect(found.rows - before, "the last page").toBeLessThan(50);
  expect(found.gap, "the view is not at the end").toBeGreaterThan(120);
  expect(found.pill).toBe("Jump to latest ↓");
  expect(found.reads, "nothing is read").toBe(0);
});

test("a reader who touched the skeleton a page back is not pulled to the newest", async ({
  browser,
}) => {
  const { A, reads, channel } = await openBack(browser, 200, 110);
  await slowPages(A, 600);
  const first = await held(A);
  await toLoadedEnd(A);
  await expect.poll(() => held(A), { timeout: 20_000 }).toBe(first + 50);
  await A.unroute("**/stoop.chat.v1.ChatService/ListMessages");
  await A.waitForTimeout(QUIET);
  // On by the wheel, a little at a time, until the last page has come.
  await list(A).hover();
  await expect(async () => {
    await A.mouse.wheel(0, 100);
    expect(await held(A)).toBeGreaterThan(first + 50);
  }, "the last page lands").toPass({ timeout: 60_000 });
  await A.waitForTimeout(QUIET);
  const found = {
    rows: await held(A),
    gap: await gap(A),
    pill: (await pill(A).count()) ? await pill(A).textContent() : "(no pill)",
    reads: (await reads.channel(channel)).length,
  };
  console.log(JSON.stringify(found));
  expect(found.gap, "the view is not at the end").toBeGreaterThan(120);
  expect(found.pill).toBe("Jump to latest ↓");
  expect(found.reads, "nothing is read").toBe(0);
});

// Messages that arrived while the newest page was not loaded are counted
// on the pill, and still are once the last page has brought their rows.
test("the pill keeps its count of arrivals when the last page lands", async ({
  browser,
}) => {
  const { A, reads, tokens, channel } = await openBack(browser, 120, 60);
  for (let n = 1; n <= 3; n++) await post(tokens.bea, channel, `news ${n}`);
  await expect(pill(A)).toHaveText("3 new messages ↓");
  const before = await held(A);
  await list(A).hover();
  await expect(async () => {
    await A.mouse.wheel(0, 100);
    expect(await held(A)).toBeGreaterThan(before);
  }, "the last page lands").toPass({ timeout: 60_000 });
  await A.waitForTimeout(QUIET);
  const found = {
    paged: (await held(A)) - before,
    gap: await gap(A),
    pill: (await pill(A).count()) ? await pill(A).textContent() : "(no pill)",
    reads: (await reads.channel(channel)).length,
  };
  console.log(JSON.stringify(found));
  expect(found.gap, "the view is not at the end").toBeGreaterThan(120);
  expect(found.pill, "the arrivals are still counted").toBe("3 new messages ↓");
  expect(found.reads, "nothing is read").toBe(0);
});

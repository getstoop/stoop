import type { Page } from "@playwright/test";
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

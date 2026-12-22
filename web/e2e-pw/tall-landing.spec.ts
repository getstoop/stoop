import type { Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  atListBottom,
  channelLink,
  conversation,
  expect,
  focus,
  mention,
  pastGate,
  post,
  sayFound,
  seed,
  signIn,
  test,
  watchReads,
} from "./lib";

// A landing on a row (a channel opening at its New messages line, a link
// to a message) with a few rows after it that are much taller than the
// list's estimate of a row: the rows' real heights put the end well
// below the view, so the list is not at its bottom, follows nothing and
// reads nothing, whatever the estimates said in the commit that mounted
// them (docs/architecture/messaging.md → Reads and unreads; web.md → The
// message list).

// What must not happen is checked after a pause.
const QUIET = 2_000;
const list = (page: Page) => page.locator(".channel-view .message-list");
const inView = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluate((row) => {
      const box = row.getBoundingClientRect();
      const view = row.closest(".message-list")?.getBoundingClientRect();
      return !!view && box.bottom > view.top && box.top < view.bottom;
    })
    .catch(() => false);

const lines = (count: number, name: string) =>
  Array.from(
    { length: count },
    (_item, ordinal) => `${name} line ${ordinal + 1}`,
  ).join("\n");

// The rows after the target: `count` of them, three many lines tall.
const after = (count: number, tall: number) =>
  Array.from({ length: count }, (_item, ordinal) =>
    ordinal % 3 === 1 && ordinal < 9
      ? lines(tall, `tall ${ordinal + 1}`)
      : `short ${ordinal + 1}`,
  );

const shapes = [
  { count: 6, tall: 8, height: 720 },
  { count: 8, tall: 12, height: 720 },
  { count: 10, tall: 8, height: 800 },
  { count: 10, tall: 20, height: 800 },
  { count: 7, tall: 12, height: 1000 },
];

for (const { count, tall, height } of shapes) {
  const shape = `${count} rows, ${tall} lines, ${height}px`;

  test(`a channel opened at its New line above tall rows reads nothing (${shape})`, async ({
    browser,
  }) => {
    const { tokens, channels } = await seed({ users: ["ada", "bea", "cy"] });
    for (let ordinal = 1; ordinal <= 5; ordinal++) {
      await post(tokens.ada, channels.general, `read ${ordinal}`);
    }
    const unread: string[] = [];
    for (const [ordinal, content] of after(count, tall).entries()) {
      unread.push(
        await post(
          ordinal % 2 ? tokens.bea : tokens.cy,
          channels.general,
          content,
        ),
      );
    }
    const pageA = await (
      await browser.newContext({ viewport: { width: 1280, height } })
    ).newPage();
    const reads = await watchReads(pageA);
    await signIn(pageA, tokens.ada);
    await focus(pageA);
    await expect(pageA.locator(".channel-view .new-divider")).toContainText(
      "New messages",
    );
    await pageA.waitForTimeout(QUIET);

    const sent = await reads.channel(channels.general);
    const found = {
      shape,
      newLineInView: await inView(pageA, ".channel-view .new-divider"),
      atBottom: await atListBottom(list(pageA)),
      gap: await list(pageA).evaluate(
        (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
      ),
      markChannelRead: sent.map((id) => unread.indexOf(id) + 1),
    };
    sayFound("tall-landing", found);
    expect(found.gap, "the end is well below the view").toBeGreaterThan(120);
    expect(sent, "opening it read nothing").toEqual([]);
    expect(found.newLineInView, "the view is on the New line").toBe(true);
    await expect(channelLink(pageA, "general")).toHaveClass(/unread/);
  });

  test(`a link to a message above tall rows lands there and reads nothing (${shape})`, async ({
    browser,
  }) => {
    const { tokens, ids, suffix, space, channels } = await seed();
    for (let ordinal = 1; ordinal <= 20; ordinal++) {
      await post(tokens.ada, channels.general, `line ${ordinal}`);
    }
    const linked = await post(tokens.ada, channels.general, "the linked one");
    // The reader's own, read for her, then one unread mention at the end.
    for (const content of after(count - 1, tall)) {
      await post(tokens.ada, channels.general, content);
    }
    const unread = await post(
      tokens.bea,
      channels.general,
      `${mention(ids.ada, `ada${suffix}`)} the one unread`,
    );
    const dm = await conversation(tokens.bea, [ids.ada]);
    await post(
      tokens.bea,
      dm,
      `${new URL(BASE).origin}/s/${space.id}/c/${channels.general}?m=${linked}`,
    );

    const pageB = await (
      await browser.newContext({ viewport: { width: 1280, height } })
    ).newPage();
    const reads = await watchReads(pageB);
    await signIn(pageB, tokens.ada, `/dm/${dm}`);
    await pastGate(pageB);
    await focus(pageB);
    const link = pageB.locator(".channel-view .message-link");
    await expect(link).toBeVisible();
    await link.click();
    await expect(pageB.locator(".channel-title")).toHaveText("general");
    await pageB.waitForTimeout(QUIET);

    const sent = await reads.channel(channels.general);
    const found = {
      shape,
      linkedInView: await inView(pageB, `#msg-${linked}`),
      atBottom: await atListBottom(list(pageB)),
      gap: await list(pageB).evaluate(
        (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
      ),
      jumpToLatest: await pageB.locator(".channel-view .jump-latest").count(),
      readTheUnread: sent.includes(unread),
      reads: sent.length,
    };
    sayFound("tall-landing", found);
    expect(found.linkedInView, "the view is on the linked message").toBe(true);
    expect(found.atBottom, "not flipped to the bottom").toBe(false);
    expect(sent, "nothing past the link is read").not.toContain(unread);
    expect(found.jumpToLatest, "Jump to latest shows").toBe(1);
  });
}

// The unread run ends only a little below the view: the New line near
// the top of a tall window, the newest row 150 to 220px past the fold.
// Close enough that a reading short of some of the rows' height is
// within reach of the end. At 1040px the end is further off.
for (const height of [1040, 1100, 1160]) {
  test(`a channel opened at its New line a little short of its end reads nothing (${height}px)`, async ({
    browser,
  }) => {
    const { tokens, channels } = await seed({ users: ["ada", "bea", "cy"] });
    for (let ordinal = 1; ordinal <= 25; ordinal++) {
      await post(tokens.ada, channels.general, `read ${ordinal}`);
    }
    const unread: string[] = [];
    for (let ordinal = 1; ordinal <= 6; ordinal++) {
      unread.push(
        await post(
          ordinal % 2 ? tokens.bea : tokens.cy,
          channels.general,
          ordinal % 3 === 2 ? lines(8, `tall ${ordinal}`) : `short ${ordinal}`,
        ),
      );
    }
    const pageA = await (
      await browser.newContext({ viewport: { width: 1280, height } })
    ).newPage();
    const reads = await watchReads(pageA);
    await signIn(pageA, tokens.ada);
    await focus(pageA);
    await expect(pageA.locator(".channel-view .new-divider")).toContainText(
      "New messages",
    );
    await pageA.waitForTimeout(QUIET);

    const sent = await reads.channel(channels.general);
    const found = {
      height,
      newLineInView: await inView(pageA, ".channel-view .new-divider"),
      gap: await list(pageA).evaluate(
        (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
      ),
      markChannelRead: sent.map((id) => unread.indexOf(id) + 1),
    };
    sayFound("tall-landing", found);
    expect(found.gap, "the end is below the view").toBeGreaterThan(120);
    expect(sent, "opening it read nothing").toEqual([]);
    expect(found.newLineInView, "the view is on the New line").toBe(true);
    await expect(channelLink(pageA, "general")).toHaveClass(/unread/);
  });
}

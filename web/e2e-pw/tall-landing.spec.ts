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
const list = (p: Page) => p.locator(".channel-view .message-list");
const inView = (p: Page, selector: string) =>
  p
    .locator(selector)
    .evaluate((row) => {
      const box = row.getBoundingClientRect();
      const view = row.closest(".message-list")?.getBoundingClientRect();
      return !!view && box.bottom > view.top && box.top < view.bottom;
    })
    .catch(() => false);

const lines = (count: number, name: string) =>
  Array.from({ length: count }, (_, n) => `${name} line ${n + 1}`).join("\n");

// The rows after the target: `count` of them, three many lines tall.
const after = (count: number, tall: number) =>
  Array.from({ length: count }, (_, n) =>
    n % 3 === 1 && n < 9 ? lines(tall, `tall ${n + 1}`) : `short ${n + 1}`,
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
    for (let n = 1; n <= 5; n++) {
      await post(tokens.ada, channels.general, `read ${n}`);
    }
    const unread: string[] = [];
    for (const [n, content] of after(count, tall).entries()) {
      unread.push(
        await post(n % 2 ? tokens.bea : tokens.cy, channels.general, content),
      );
    }
    const A = await (
      await browser.newContext({ viewport: { width: 1280, height } })
    ).newPage();
    const reads = await watchReads(A);
    await signIn(A, tokens.ada);
    await focus(A);
    await expect(A.locator(".channel-view .new-divider")).toContainText(
      "New messages",
    );
    await A.waitForTimeout(QUIET);

    const sent = await reads.channel(channels.general);
    const found = {
      shape,
      newLineInView: await inView(A, ".channel-view .new-divider"),
      atBottom: await atListBottom(list(A)),
      gap: await list(A).evaluate(
        (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
      ),
      markChannelRead: sent.map((id) => unread.indexOf(id) + 1),
    };
    console.log(JSON.stringify(found));
    expect(found.gap, "the end is well below the view").toBeGreaterThan(120);
    expect(sent, "opening it read nothing").toEqual([]);
    expect(found.newLineInView, "the view is on the New line").toBe(true);
    await expect(channelLink(A, "general")).toHaveClass(/unread/);
  });

  test(`a link to a message above tall rows lands there and reads nothing (${shape})`, async ({
    browser,
  }) => {
    const { tokens, ids, suffix, space, channels } = await seed();
    for (let n = 1; n <= 20; n++) {
      await post(tokens.ada, channels.general, `line ${n}`);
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

    const B = await (
      await browser.newContext({ viewport: { width: 1280, height } })
    ).newPage();
    const reads = await watchReads(B);
    await signIn(B, tokens.ada, `/dm/${dm}`);
    await pastGate(B);
    await focus(B);
    const link = B.locator(".channel-view .message-link");
    await expect(link).toBeVisible();
    await link.click();
    await expect(B.locator(".channel-title")).toHaveText("general");
    await B.waitForTimeout(QUIET);

    const sent = await reads.channel(channels.general);
    const found = {
      shape,
      linkedInView: await inView(B, `#msg-${linked}`),
      atBottom: await atListBottom(list(B)),
      gap: await list(B).evaluate(
        (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
      ),
      jumpToLatest: await B.locator(".channel-view .jump-latest").count(),
      readTheUnread: sent.includes(unread),
      reads: sent.length,
    };
    console.log(JSON.stringify(found));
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
    for (let n = 1; n <= 25; n++) {
      await post(tokens.ada, channels.general, `read ${n}`);
    }
    const unread: string[] = [];
    for (let n = 1; n <= 6; n++) {
      unread.push(
        await post(
          n % 2 ? tokens.bea : tokens.cy,
          channels.general,
          n % 3 === 2 ? lines(8, `tall ${n}`) : `short ${n}`,
        ),
      );
    }
    const A = await (
      await browser.newContext({ viewport: { width: 1280, height } })
    ).newPage();
    const reads = await watchReads(A);
    await signIn(A, tokens.ada);
    await focus(A);
    await expect(A.locator(".channel-view .new-divider")).toContainText(
      "New messages",
    );
    await A.waitForTimeout(QUIET);

    const sent = await reads.channel(channels.general);
    const found = {
      height,
      newLineInView: await inView(A, ".channel-view .new-divider"),
      gap: await list(A).evaluate(
        (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
      ),
      markChannelRead: sent.map((id) => unread.indexOf(id) + 1),
    };
    console.log(JSON.stringify(found));
    expect(found.gap, "the end is below the view").toBeGreaterThan(120);
    expect(sent, "opening it read nothing").toEqual([]);
    expect(found.newLineInView, "the view is on the New line").toBe(true);
    await expect(channelLink(A, "general")).toHaveClass(/unread/);
  });
}

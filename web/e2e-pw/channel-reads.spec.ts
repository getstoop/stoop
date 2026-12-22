import type { Browser, Page } from "@playwright/test";
import {
  atListBottom,
  channelLink,
  droppableSocket,
  expect,
  focus,
  mention,
  pastGate,
  post,
  recordRowClasses,
  rowByText,
  rowClasses,
  seed,
  setHidden,
  signIn,
  test,
  watchReads,
  wheelToBottom,
} from "./lib";

// A space channel is read only while its list is at the bottom,
// following new messages, and each read names the newest row the list
// draws (docs/architecture/messaging.md → Reads and unreads; web.md → The
// message list, "Following ends at the bottom, and the reads wait for
// it"). Scrolled up, opened on its New messages line, opened around an
// older message or hidden, nothing is read; at the bottom an arrival is
// read once, after its row is drawn.

const list = (page: Page) => page.locator(".channel-view .message-list");
const pill = (page: Page) => page.locator(".channel-view .jump-latest");
const badge = (page: Page, name: string) =>
  channelLink(page, name).locator(".channel-badge");

// A read that should not have been sent is checked after a pause, not
// polled: polling returns the moment nothing has happened yet
// (docs/agent-workflow.md → Assertions poll).
const QUIET = 1_000;

// Posts `count` messages as the token's account, oldest first; the ids.
async function postMany(
  token: string,
  channelId: string,
  count: number,
  words = (ordinal: number) => `line ${ordinal}`,
) {
  const ids: string[] = [];
  for (let ordinal = 1; ordinal <= count; ordinal++) {
    ids.push(await post(token, channelId, words(ordinal)));
  }
  return ids;
}

// Three lines each, so a few dozen make a list several screens tall.
const tall = (ordinal: number) =>
  `line ${ordinal}\nand more of ${ordinal}\nand the end of ${ordinal}`;

test("at the bottom, an arrival is read once and its row never goes bold", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  await postMany(tokens.ada, channels.general, 5);
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await expect(pageA.locator(".channel-title")).toHaveText("general");
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await recordRowClasses(pageA, "general");
  await focus(pageA);

  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect(rowByText(pageA, "are you there?")).toBeVisible();
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "one read, naming the arrival",
    })
    .toEqual([id]);
  await pageA.waitForTimeout(QUIET);
  expect(await reads.channel(channels.general), "and no second one").toEqual([
    id,
  ]);
  expect(
    (await rowClasses(pageA)).filter((classes) => /\bunread\b/.test(classes)),
    "#general's row never went bold",
  ).toEqual([]);
});

// The same in a channel with nothing in it yet. An empty list lands at
// its bottom once its first page has come, and its first message is an
// arrival like any other, not an opening: shown read as it lands,
// followed and read, so #general's row is never bold, not even for the
// moment before the read (web.md → The message list, "Following ends at
// the bottom").
test("in an empty channel, the first arrival never makes its row bold", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await expect(pageA.locator(".channel-title")).toHaveText("general");
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await recordRowClasses(pageA, "general");
  await focus(pageA);

  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect(rowByText(pageA, "are you there?")).toBeVisible();
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "one read, naming the arrival",
    })
    .toEqual([id]);
  await pageA.waitForTimeout(QUIET);
  expect(await reads.channel(channels.general), "and no second one").toEqual([
    id,
  ]);
  expect(
    (await rowClasses(pageA)).filter((classes) => /\bunread\b/.test(classes)),
    "#general's row never went bold",
  ).toEqual([]);
});

// Scrolled up with every message loaded, a mention arrives off screen:
// unread, badged and counted on the pill, until the reader is back.
async function scrolledUpMention(browser: Browser) {
  const { tokens, ids, suffix, channels } = await seed();
  // The reader's own posts: read for her as they are made.
  await postMany(tokens.ada, channels.general, 30, tall);
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await expect(rowByText(pageA, "and the end of 30")).toBeVisible();
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  expect(
    await list(pageA).evaluate((el) => el.scrollHeight > el.clientHeight * 2),
    "the channel is long enough to scroll",
  ).toBe(true);
  await focus(pageA);

  await list(pageA).evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(pill(pageA), "away from the bottom").toHaveText(
    "Jump to latest ↓",
  );
  const id = await post(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} look at this`,
  );
  await expect(pill(pageA), "the arrival counts on the pill").toHaveText(
    "1 new message ↓",
  );
  await expect(channelLink(pageA, "general"), "the row is unread").toHaveClass(
    /unread/,
  );
  await expect(badge(pageA, "general"), "with its mention counted").toHaveText(
    "1",
  );
  await pageA.waitForTimeout(QUIET);
  expect(
    await reads.channel(channels.general),
    "nothing was read while scrolled up",
  ).toEqual([]);
  return { pageA, reads, id, channelId: channels.general };
}

test("scrolled up, a mention stays unread until the pill returns", async ({
  browser,
}) => {
  const { pageA, reads, id, channelId } = await scrolledUpMention(browser);
  await pill(pageA).click();
  await expect
    .poll(() => reads.channel(channelId), {
      message: "back at the bottom, one read naming the mention",
    })
    .toEqual([id]);
  await expect(channelLink(pageA, "general")).not.toHaveClass(/unread/);
  await expect(badge(pageA, "general")).toHaveCount(0);
  await pageA.waitForTimeout(QUIET);
  expect(await reads.channel(channelId), "and only one").toEqual([id]);
});

test("scrolled up, a mention stays unread until scrolled back", async ({
  browser,
}) => {
  const { pageA, reads, id, channelId } = await scrolledUpMention(browser);
  await wheelToBottom(pageA, list(pageA));
  await expect
    .poll(() => reads.channel(channelId), {
      message: "back at the bottom, one read naming the mention",
    })
    .toEqual([id]);
  await expect(channelLink(pageA, "general")).not.toHaveClass(/unread/);
  await expect(badge(pageA, "general")).toHaveCount(0);
  await expect(pill(pageA)).toHaveCount(0);
  await pageA.waitForTimeout(QUIET);
  expect(await reads.channel(channelId), "and only one").toEqual([id]);
});

test("a long unread run opens on its New line and stays unread", async ({
  browser,
}) => {
  const { tokens, channels } = await seed({ users: ["ada", "bea", "cy"] });
  // Bea and Cy take turns, so every row has its author line and forty
  // of them run well past one screen.
  const ids: string[] = [];
  for (let ordinal = 1; ordinal <= 40; ordinal++) {
    ids.push(
      await post(
        ordinal % 2 ? tokens.bea : tokens.cy,
        channels.general,
        `line ${ordinal}`,
      ),
    );
  }
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await expect(
    pageA.locator(".channel-view .new-divider"),
    "it opens on the New messages line",
  ).toContainText("New messages");
  await expect(rowByText(pageA, "line 1").first()).toBeInViewport();
  await expect(rowByText(pageA, "line 40")).not.toBeInViewport();
  await pageA.waitForTimeout(QUIET);
  expect(
    await reads.channel(channels.general),
    "opening it read nothing",
  ).toEqual([]);
  await expect(
    channelLink(pageA, "general"),
    "the row stays unread",
  ).toHaveClass(/unread/);

  await wheelToBottom(pageA, list(pageA));
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "at the bottom, one read naming the newest",
    })
    .toEqual([ids[39]]);
  await expect(channelLink(pageA, "general")).not.toHaveClass(/unread/);
});

test("opened around an older message, an arrival waits for Jump to latest", async ({
  browser,
}) => {
  const { tokens, ids, suffix, space, channels } = await seed();
  // More than two pages, so the page around the first leaves the newest
  // unloaded.
  const old = await postMany(tokens.ada, channels.general, 110);
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(
    pageA,
    tokens.ada,
    `/s/${space.id}/c/${channels.general}?m=${old[4]}`,
  );
  await pastGate(pageA);
  await expect(rowByText(pageA, "line 5").first()).toBeVisible();
  await expect(pill(pageA), "the newest is not loaded").toHaveText(
    "Jump to latest ↓",
  );
  await focus(pageA);

  const id = await post(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} news`,
  );
  await expect(badge(pageA, "general"), "the mention badges").toHaveText("1");
  await pageA.waitForTimeout(QUIET);
  expect(
    await reads.channel(channels.general),
    "nothing is read while newer rows are not loaded",
  ).toEqual([]);

  await pill(pageA).click();
  await expect(rowByText(pageA, "news")).toBeVisible();
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "Jump to latest reads it",
    })
    .toEqual([id]);
  await expect(badge(pageA, "general")).toHaveCount(0);
});

test("after a reconnect, the newest is read only once its row is drawn", async ({
  browser,
}) => {
  const { tokens, ids, suffix, channels } = await seed();
  await postMany(tokens.ada, channels.general, 5);
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  const socket = await droppableSocket(pageA);
  await signIn(pageA, tokens.ada);
  await expect(rowByText(pageA, "line 5")).toBeVisible();
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await focus(pageA);

  await socket.drop();
  const missed: string[] = [];
  for (const words of [
    "while you were away",
    `${mention(ids.ada, `ada${suffix}`)} are you back?`,
    "the plan changed",
    "see the doc",
  ]) {
    missed.push(await post(tokens.bea, channels.general, words));
  }
  const newest = missed[3];
  // The catch-up's rows are held until the channel's record, fetched
  // again on the same Ready, has answered: a record naming the newest
  // message before its row is drawn must not decide the read
  // (core/unreads newestToRead).
  let letRowsIn = () => {};
  const rowsHeld = new Promise<void>((resolve) => {
    letRowsIn = resolve;
  });
  await pageA.route(
    "**/stoop.chat.v1.ChatService/ListChanges",
    async (route) => {
      await rowsHeld;
      await route.continue();
    },
  );
  const catchUp = pageA.waitForRequest(/ChatService\/ListChanges/);
  const record = pageA.waitForResponse(/ChatService\/ListChannels/);
  await socket.restore();
  await catchUp;
  await record;
  await expect(
    badge(pageA, "general"),
    "the record has the mention waiting",
  ).toHaveText("1");
  await pageA.waitForTimeout(QUIET);
  expect(
    await reads.channel(channels.general),
    "nothing read before the rows came",
  ).toEqual([]);
  letRowsIn();

  await expect(
    pageA.locator(`#msg-${newest}`),
    "the newest is in view",
  ).toBeInViewport();
  await expect
    .poll(() => atListBottom(list(pageA)), {
      message: "the list is at its end",
    })
    .toBe(true);
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "the catch-up is read up to the newest",
    })
    .toContain(newest);
  const sent = (await reads.all()).filter(
    (read) =>
      read.proc === "MarkChannelRead" && read.place === channels.general,
  );
  expect(
    sent.filter((read) => !read.drawn),
    "every read left after the row it names was drawn",
  ).toEqual([]);
  await expect(badge(pageA, "general"), "the mention is read").toHaveCount(0);
  await expect(channelLink(pageA, "general")).not.toHaveClass(/unread/);
});

// A message taller than the view is followed to its end like any other
// (web.md → The message list). It is not, yet: the list follows part of
// the way, stops with the row's top in view and "Jump to latest" showing,
// and reads nothing (10 of 10 runs; a 15-line arrival is followed and
// read, a 25-line one is not; the same with thirty tall rows above it).
test("a tall arrival at the bottom is read, and so is each after it", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  await postMany(tokens.ada, channels.general, 5);
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await expect(rowByText(pageA, "line 5")).toBeVisible();
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await focus(pageA);

  const lines = Array.from(
    { length: 30 },
    (_item, ordinal) => `tall line ${ordinal + 1}`,
  );
  const tallId = await post(tokens.bea, channels.general, lines.join("\n"));
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "the tall one is read",
    })
    .toEqual([tallId]);
  const rowHeight = await pageA
    .locator(`#msg-${tallId}`)
    .evaluate((row) => row.getBoundingClientRect().height);
  const listHeight = await list(pageA).evaluate((el) => el.clientHeight);
  expect(rowHeight, "it is a tall row").toBeGreaterThan(listHeight / 2);

  const after: string[] = [];
  for (let ordinal = 1; ordinal <= 5; ordinal++) {
    after.push(await post(tokens.bea, channels.general, `after ${ordinal}`));
    await expect
      .poll(() => reads.channel(channels.general), {
        message: `arrival ${ordinal} after the tall one is read`,
      })
      .toEqual([tallId, ...after]);
  }
  await expect(channelLink(pageA, "general")).not.toHaveClass(/unread/);
  await expect(pill(pageA), "no pill is left showing").toHaveCount(0);
  await expect(pageA.locator(`#msg-${after[4]}`)).toBeInViewport();
});

test("a hidden window reads nothing until it is shown", async ({ browser }) => {
  const { tokens, channels } = await seed();
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await expect(pageA.locator(".channel-title")).toHaveText("general");
  await focus(pageA);

  await setHidden(pageA, true);
  const id = await post(tokens.bea, channels.general, "anyone home?");
  await expect(rowByText(pageA, "anyone home?")).toBeAttached();
  await expect(
    channelLink(pageA, "general"),
    "arrived while hidden: unread",
  ).toHaveClass(/unread/);
  await pageA.waitForTimeout(QUIET);
  expect(
    await reads.channel(channels.general),
    "nothing read while hidden",
  ).toEqual([]);

  await setHidden(pageA, false);
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "shown again at the bottom, it is read",
    })
    .toEqual([id]);
  await expect(channelLink(pageA, "general")).not.toHaveClass(/unread/);
});

// A read that fails at the bottom is sent again by itself, with nobody
// touching anything, and the row never goes bold.
test("a failed read goes again by itself", async ({ browser }) => {
  const { tokens, channels } = await seed();
  await postMany(tokens.ada, channels.general, 5);
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await signIn(pageA, tokens.ada);
  await expect(rowByText(pageA, "line 5")).toBeVisible();
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await recordRowClasses(pageA, "general");
  await focus(pageA);
  await pageA.route(
    "**/stoop.chat.v1.ChatService/MarkChannelRead",
    (route) => route.abort("failed"),
    { times: 1 },
  );
  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "the failed read, and the same read again",
    })
    .toEqual([id, id]);
  await pageA.waitForTimeout(QUIET);
  expect(
    (await rowClasses(pageA)).filter((classes) => /\bunread\b/.test(classes)),
    "#general's row never went bold",
  ).toEqual([]);
});

// A burst at the bottom, read as it lands: the earlier reads' events never
// take the marker back, so the row never goes bold.
test("a burst at the bottom never makes its row bold", async ({ browser }) => {
  const { tokens, channels } = await seed();
  await postMany(tokens.ada, channels.general, 5);
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  await pageA.route(
    "**/stoop.chat.v1.ChatService/MarkChannelRead",
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    },
  );
  await signIn(pageA, tokens.ada);
  await expect(rowByText(pageA, "line 5")).toBeVisible();
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await recordRowClasses(pageA, "general");
  await focus(pageA);
  const ids: string[] = [];
  for (let ordinal = 1; ordinal <= 6; ordinal++) {
    ids.push(await post(tokens.bea, channels.general, `burst ${ordinal}`));
  }
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "read up to the last",
    })
    .toContain(ids[5]);
  await pageA.waitForTimeout(QUIET);
  expect(
    (await rowClasses(pageA)).filter((classes) => /\bunread\b/.test(classes)),
    "#general's row never went bold",
  ).toEqual([]);
});

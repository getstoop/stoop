import type { Page } from "@playwright/test";
import {
  atListBottom,
  channelLink,
  droppableSocket,
  expect,
  focus,
  mention,
  pastGate,
  post,
  rowByText,
  seed,
  setHidden,
  signIn,
  test,
  watchReads,
} from "./lib";

// A space channel's read names the newest row its list draws at its
// newest end, and none is sent while newer rows are not loaded
// (docs/architecture/messaging.md → Reads and unreads). Opened around an
// older message, before a catch-up's rows are drawn, or hidden, nothing
// is read; at the bottom an arrival is read once, after its row is drawn.

const list = (p: Page) => p.locator(".channel-view .message-list");
const pill = (p: Page) => p.locator(".channel-view .jump-latest");
const badge = (p: Page, name: string) =>
  channelLink(p, name).locator(".channel-badge");

// A read that should not have been sent is checked after a pause, not
// polled: polling returns the moment nothing has happened yet
// (docs/agent-workflow.md → Assertions poll).
const QUIET = 1_000;

// Posts `count` messages as the token's account, oldest first; the ids.
async function postMany(
  token: string,
  channelId: string,
  count: number,
  words = (n: number) => `line ${n}`,
) {
  const ids: string[] = [];
  for (let n = 1; n <= count; n++) {
    ids.push(await post(token, channelId, words(n)));
  }
  return ids;
}

// Notes every class #name's row ever has from here on, so a flash of
// unread between two events is caught (reads.spec.ts does the same).
async function recordRowClasses(p: Page, name: string) {
  await p.evaluate((name) => {
    const seen: string[] = [];
    (window as unknown as { __rowClasses: string[] }).__rowClasses = seen;
    const link = [...document.querySelectorAll(".channel-link")].find((row) =>
      row.textContent?.includes(name),
    );
    if (!link) throw new Error(`no #${name} row`);
    seen.push(link.className);
    new MutationObserver(() => seen.push(link.className)).observe(link, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }, name);
}
const rowClasses = (p: Page) =>
  p.evaluate(
    () => (window as unknown as { __rowClasses: string[] }).__rowClasses,
  );

test("at the bottom, an arrival is read once and its row never goes bold", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  await postMany(tokens.ada, channels.general, 5);
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada);
  await expect(A.locator(".channel-title")).toHaveText("general");
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await recordRowClasses(A, "general");
  await focus(A);

  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect(rowByText(A, "are you there?")).toBeVisible();
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "one read, naming the arrival",
    })
    .toEqual([id]);
  await A.waitForTimeout(QUIET);
  expect(await reads.channel(channels.general), "and no second one").toEqual([
    id,
  ]);
  expect(
    (await rowClasses(A)).filter((c) => /\bunread\b/.test(c)),
    "#general's row never went bold",
  ).toEqual([]);
});

// The same in a channel with nothing in it yet.
test("in an empty channel, the first arrival never makes its row bold", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada);
  await expect(A.locator(".channel-title")).toHaveText("general");
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await recordRowClasses(A, "general");
  await focus(A);

  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect(rowByText(A, "are you there?")).toBeVisible();
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "one read, naming the arrival",
    })
    .toEqual([id]);
  await A.waitForTimeout(QUIET);
  expect(await reads.channel(channels.general), "and no second one").toEqual([
    id,
  ]);
  expect(
    (await rowClasses(A)).filter((c) => /\bunread\b/.test(c)),
    "#general's row never went bold",
  ).toEqual([]);
});

test("opened around an older message, an arrival waits for Jump to latest", async ({
  browser,
}) => {
  const { tokens, ids, suffix, space, channels } = await seed();
  // More than two pages, so the page around the first leaves the newest
  // unloaded.
  const old = await postMany(tokens.ada, channels.general, 110);
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(
    A,
    tokens.ada,
    `/s/${space.id}/c/${channels.general}?m=${old[4]}`,
  );
  await pastGate(A);
  await expect(rowByText(A, "line 5").first()).toBeVisible();
  await expect(pill(A), "the newest is not loaded").toHaveText(
    "Jump to latest ↓",
  );
  await focus(A);

  const id = await post(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} news`,
  );
  await expect(badge(A, "general"), "the mention badges").toHaveText("1");
  await A.waitForTimeout(QUIET);
  expect(
    await reads.channel(channels.general),
    "nothing is read while newer rows are not loaded",
  ).toEqual([]);

  await pill(A).click();
  await expect(rowByText(A, "news")).toBeVisible();
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "Jump to latest reads it",
    })
    .toEqual([id]);
  await expect(badge(A, "general")).toHaveCount(0);
});

test("after a reconnect, the newest is read only once its row is drawn", async ({
  browser,
}) => {
  const { tokens, ids, suffix, channels } = await seed();
  await postMany(tokens.ada, channels.general, 5);
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  const socket = await droppableSocket(A);
  await signIn(A, tokens.ada);
  await expect(rowByText(A, "line 5")).toBeVisible();
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await focus(A);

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
  await A.route("**/stoop.chat.v1.ChatService/ListChanges", async (route) => {
    await rowsHeld;
    await route.continue();
  });
  const catchUp = A.waitForRequest(/ChatService\/ListChanges/);
  const record = A.waitForResponse(/ChatService\/ListChannels/);
  await socket.restore();
  await catchUp;
  await record;
  await expect(
    badge(A, "general"),
    "the record has the mention waiting",
  ).toHaveText("1");
  await A.waitForTimeout(QUIET);
  expect(
    await reads.channel(channels.general),
    "nothing read before the rows came",
  ).toEqual([]);
  letRowsIn();

  await expect(
    A.locator(`#msg-${newest}`),
    "the newest is in view",
  ).toBeInViewport();
  await expect
    .poll(() => atListBottom(list(A)), { message: "the list is at its end" })
    .toBe(true);
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "the catch-up is read up to the newest",
    })
    .toContain(newest);
  const sent = (await reads.all()).filter(
    (r) => r.proc === "MarkChannelRead" && r.place === channels.general,
  );
  expect(
    sent.filter((r) => !r.drawn),
    "every read left after the row it names was drawn",
  ).toEqual([]);
  await expect(badge(A, "general"), "the mention is read").toHaveCount(0);
  await expect(channelLink(A, "general")).not.toHaveClass(/unread/);
});

test("a hidden window reads nothing until it is shown", async ({ browser }) => {
  const { tokens, channels } = await seed();
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await signIn(A, tokens.ada);
  await expect(A.locator(".channel-title")).toHaveText("general");
  await focus(A);

  await setHidden(A, true);
  const id = await post(tokens.bea, channels.general, "anyone home?");
  await expect(rowByText(A, "anyone home?")).toBeAttached();
  await expect(
    channelLink(A, "general"),
    "arrived while hidden: unread",
  ).toHaveClass(/unread/);
  await A.waitForTimeout(QUIET);
  expect(
    await reads.channel(channels.general),
    "nothing read while hidden",
  ).toEqual([]);

  await setHidden(A, false);
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "shown again at the bottom, it is read",
    })
    .toEqual([id]);
  await expect(channelLink(A, "general")).not.toHaveClass(/unread/);
});

// A burst at the bottom, read as it lands: the earlier reads' events never
// take the marker back, so the row never goes bold.
// fixme: an earlier read's ChannelRead takes the space marker back, so the
// row goes bold ("channel-link active unread", 5 of 5 runs); the fix
// (ChannelRead moves a space marker only forward) is not in this build.
test.fixme("a burst at the bottom never makes its row bold", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  await postMany(tokens.ada, channels.general, 5);
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  await A.route(
    "**/stoop.chat.v1.ChatService/MarkChannelRead",
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    },
  );
  await signIn(A, tokens.ada);
  await expect(rowByText(A, "line 5")).toBeVisible();
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await recordRowClasses(A, "general");
  await focus(A);
  const ids: string[] = [];
  for (let n = 1; n <= 6; n++) {
    ids.push(await post(tokens.bea, channels.general, `burst ${n}`));
  }
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "read up to the last",
    })
    .toContain(ids[5]);
  await A.waitForTimeout(QUIET);
  expect(
    (await rowClasses(A)).filter((c) => /\bunread\b/.test(c)),
    "#general's row never went bold",
  ).toEqual([]);
});

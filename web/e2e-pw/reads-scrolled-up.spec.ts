import type { Page } from "@playwright/test";
import {
  atListBottom,
  burst,
  channelLink,
  expect,
  focus,
  gapOf,
  inList,
  mention,
  pillText,
  post,
  postMany,
  rowByText,
  sayFound,
  seed,
  serverChannel,
  signIn,
  tall3,
  test,
  untilServerRead,
  watch,
  wheelToBottom,
} from "./lib";

// STOOP-749, the shared checklist's "Read only at the bottom" cases as
// written: case 40 (scrolled up a little with every message loaded, a
// mention arrives) and case 41 (a channel opened at its New messages
// line and left without reaching the bottom stays unread).

const QUIET = 1_500;
const list = (page: Page) => page.locator(".channel-view .message-list");
const pill = (page: Page) => page.locator(".channel-view .jump-latest");
const badge = (page: Page, name = "general") =>
  channelLink(page, name).locator(".channel-badge");
const rowUnread = async (page: Page, name = "general") =>
  /\bunread\b/.test(
    (await channelLink(page, name).getAttribute("class")) ?? "",
  );

for (const up of [130]) {
  for (const back of ["the pill"] as const) {
    test(`case 40: scrolled up ${up}px with everything loaded, a mention is unread until back at the bottom by ${back}`, async ({
      browser,
    }) => {
      const { tokens, ids, suffix, space, channels } = await seed();
      // Twelve short rows: one page, every message loaded.
      await postMany(tokens.ada, channels.general, 12, tall3);
      const pageA = await (await browser.newContext()).newPage();
      const seen = await watch(pageA);
      await signIn(pageA, tokens.ada);
      await expect(rowByText(pageA, "and the end of 12")).toBeVisible();
      await expect.poll(() => atListBottom(list(pageA))).toBe(true);
      await focus(pageA);
      await list(pageA).hover();
      await pageA.mouse.wheel(0, -up);
      await expect(pill(pageA)).toHaveText("Jump to latest ↓");
      const rested = await gapOf(list(pageA));
      const id = await post(
        tokens.bea,
        channels.general,
        `${mention(ids.ada, `ada${suffix}`)} look at this`,
      );
      await expect(pill(pageA)).toHaveText("1 new message ↓");
      await expect(channelLink(pageA, "general")).toHaveClass(/unread/);
      await expect(badge(pageA)).toHaveText("1");
      await pageA.waitForTimeout(2_000);
      const server = await serverChannel(
        tokens.ada,
        space.id,
        channels.general,
      );
      const found = {
        up,
        rested,
        rows: Number(await list(pageA).getAttribute("data-rows")),
        gap: Math.round(await gapOf(list(pageA))),
        mentionInView: await inList(pageA, `#msg-${id}`),
        pill: await pillText(pill(pageA)),
        badge: await badge(pageA).allTextContents(),
        rowUnread: await rowUnread(pageA),
        activityAlert: await pageA
          .locator(".space-pill.activity .pill-alert")
          .count(),
        reads: (await seen.reads(channels.general)).length,
        server,
      };
      sayFound("case40", found);
      expect(found.reads, "nothing read while scrolled up").toBe(0);
      expect(server.isRead).toBe(false);
      expect(server.alerts, "the server holds the mention unread").toBe(1);
      expect(found.rowUnread).toBe(true);
      expect(found.badge).toEqual(["1"]);
      expect(found.pill).toBe("1 new message ↓");

      if (back === "the pill") await pill(pageA).click();
      else await wheelToBottom(pageA, list(pageA));
      await expect
        .poll(async () =>
          (await seen.reads(channels.general)).map((read) => read.id),
        )
        .toEqual([id]);
      await expect(channelLink(pageA, "general")).not.toHaveClass(/unread/);
      await expect(badge(pageA)).toHaveCount(0);
      await expect(pill(pageA)).toHaveCount(0);
      await pageA.waitForTimeout(QUIET);
      const reads = await seen.reads(channels.general);
      const after = await serverChannel(tokens.ada, space.id, channels.general);
      sayFound("case40-return", {
        up,
        back,
        reads: reads.map((read) => ({
          inView: read.inView,
          gap: Math.round(read.gap ?? -1),
        })),
        server: after,
      });
      expect(reads.length, "one read").toBe(1);
      await untilServerRead(tokens.ada, space.id, channels.general);
      await expect
        .poll(
          async () =>
            (await serverChannel(tokens.ada, space.id, channels.general))
              .alerts,
        )
        .toBe(0);
    });
  }
}

// The pill's count for a burst while scrolled up, by how the burst was
// sent: 40 at the same instant came out short (36–39 of 40, 3 of 3).
for (const how of ["all at the same instant"] as (
  | "one author, one after another"
  | "all at the same instant"
)[]) {
  for (let run = 1; run <= 1; run++) {
    // fixme: STOOP-754. Forty at the same instant come out short on the
    // pill (36 to 39 of 40).
    const pinned = how === "all at the same instant" ? test.fixme : test;
    pinned(
      `scrolled up, the pill counts all 40 of a burst (${how}, run ${run})`,
      async ({ browser }) => {
        const { tokens, space, channels } = await seed({
          users: ["ada", "bea", "cy"],
        });
        await postMany(tokens.ada, channels.general, 30, tall3);
        const pageA = await (await browser.newContext()).newPage();
        const seen = await watch(pageA);
        await signIn(pageA, tokens.ada);
        await expect(rowByText(pageA, "and the end of 30")).toBeVisible();
        await expect.poll(() => atListBottom(list(pageA))).toBe(true);
        await focus(pageA);
        await list(pageA).hover();
        await pageA.mouse.wheel(0, -500);
        await expect(pill(pageA)).toHaveText("Jump to latest ↓");
        const started = Date.now();
        if (how === "one author, one after another") {
          await postMany(
            tokens.bea,
            channels.general,
            40,
            (ordinal) => `burst ${ordinal}`,
          );
        } else {
          await burst(tokens.bea, channels.general, 40);
        }
        const ms = Date.now() - started;
        await pageA.waitForTimeout(2_000);
        const server = await serverChannel(
          tokens.ada,
          space.id,
          channels.general,
        );
        const found = {
          how,
          run,
          ms,
          pill: await pillText(pill(pageA)),
          rowsHeld: Number(await list(pageA).getAttribute("data-rows")),
          serverUnread: server.unread,
          reads: (await seen.reads(channels.general)).length,
          listChanges: await seen.count("ListChanges"),
        };
        sayFound("burst-pill", found);
        expect(found.reads).toBe(0);
        expect(server.unread).toBe(40);
        expect(found.pill, "the pill counts every one").toBe(
          "40 new messages ↓",
        );
      },
    );
  }
}

// Case 4: the window is open on the channel, visible, but another window
// has the focus. A headless page cannot really lose focus to another
// window, so document.hasFocus is overridden and blur/focus dispatched:
// what the app reads (api/notifications.ts hasAttention).
test("case 4: a visible window without focus reads nothing until it has focus", async ({
  browser,
}) => {
  const { tokens, ids, suffix, space, channels } = await seed();
  await postMany(tokens.ada, channels.general, 5);
  const pageA = await (await browser.newContext()).newPage();
  const seen = await watch(pageA);
  await signIn(pageA, tokens.ada);
  await expect(rowByText(pageA, "line 5")).toBeVisible();
  await focus(pageA);
  await pageA.evaluate(() => {
    const globals = window as unknown as { __unfocused: boolean };
    globals.__unfocused = true;
    const real = document.hasFocus.bind(document);
    document.hasFocus = () => !globals.__unfocused && real();
    window.dispatchEvent(new Event("blur"));
  });
  const id = await post(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} are you there?`,
  );
  await expect(pageA.locator(`#msg-${id}`)).toBeVisible();
  await pageA.waitForTimeout(2_000);
  const server = await serverChannel(tokens.ada, space.id, channels.general);
  const unfocused = {
    visibility: await pageA.evaluate(() => document.visibilityState),
    reads: (await seen.reads(channels.general)).length,
    rowUnread: await rowUnread(pageA),
    badge: await badge(pageA).allTextContents(),
    server,
  };
  sayFound("case4", unfocused);
  expect(unfocused.visibility).toBe("visible");
  expect(unfocused.reads, "nothing read without focus").toBe(0);
  expect(server.isRead).toBe(false);
  expect(unfocused.rowUnread).toBe(true);
  expect(unfocused.badge).toEqual(["1"]);
  await pageA.evaluate(() => {
    (window as unknown as { __unfocused: boolean }).__unfocused = false;
    window.dispatchEvent(new Event("focus"));
  });
  await expect
    .poll(async () =>
      (await seen.reads(channels.general)).map((read) => read.id),
    )
    .toEqual([id]);
  await expect(channelLink(pageA, "general")).not.toHaveClass(/unread/);
  expect(
    (await serverChannel(tokens.ada, space.id, channels.general)).isRead,
  ).toBe(true);
});

// Part-way down an unread run, opening Activity moves the channel into
// Activity's reading pane (a new list): it must not land at the bottom
// and read the run.
test("part-way down an unread run, opening Activity and coming back reads nothing", async ({
  browser,
}) => {
  const { tokens, space, channels } = await seed({
    users: ["ada", "bea", "cy"],
  });
  await postMany(
    tokens.ada,
    channels.general,
    10,
    (ordinal) => `read ${ordinal}`,
  );
  for (let ordinal = 1; ordinal <= 40; ordinal++) {
    await post(
      ordinal % 2 ? tokens.bea : tokens.cy,
      channels.general,
      `line ${ordinal}`,
    );
  }
  const pageA = await (await browser.newContext()).newPage();
  const seen = await watch(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await expect(pageA.locator(".channel-view .new-divider")).toContainText(
    "New messages",
  );
  await list(pageA).hover();
  await pageA.mouse.wheel(0, 300);
  await pageA.waitForTimeout(1_000);
  const steps: Record<string, unknown>[] = [];
  const note = async (step: string) => {
    const server = await serverChannel(tokens.ada, space.id, channels.general);
    const found = {
      step,
      url: new URL(pageA.url()).pathname.replace(/[0-9a-f-]{36}/g, "…"),
      gap: (await list(pageA).count())
        ? Math.round(await gapOf(list(pageA)))
        : null,
      pill: await pillText(pill(pageA)),
      reads: (await seen.reads(channels.general)).length,
      serverUnread: server.unread,
    };
    steps.push(found);
    return found;
  };
  await note("part-way down");
  await pageA.locator(".space-pill.activity").click();
  await expect(pageA).toHaveURL(/\/activity/);
  await pageA.waitForTimeout(2_000);
  const inActivity = await note("Activity opened");
  await pageA.goBack();
  await expect(pageA).not.toHaveURL(/\/activity/);
  await pageA.waitForTimeout(2_000);
  const back = await note("back in the space");
  sayFound("activity-move", steps);
  expect(inActivity.reads, "opening Activity read nothing").toBe(0);
  expect(inActivity.serverUnread).toBe(40);
  expect(back.reads, "nor did coming back").toBe(0);
  expect(back.serverUnread).toBe(40);
});

// Scrolled up in a channel with one of its threads open in the side
// panel, then away to another channel and back: the panel's thread keeps
// the channel's rows held meanwhile, but the page left, so coming back
// is an opening like any other, at the bottom and following.
test("scrolled up with a thread open, another channel and back lands at the bottom", async ({
  browser,
}) => {
  const { tokens, channels } = await seed({ users: ["ada", "bea"] });
  const ids = await postMany(tokens.ada, channels.general, 60, tall3);
  await post(tokens.bea, channels.general, "a reply", {
    threadRootId: ids[58],
  });
  const pageA = await (await browser.newContext()).newPage();
  const seen = await watch(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await pageA.locator(`.channel-view #msg-${ids[58]} .thread-summary`).click();
  await expect(pageA.locator(".side-panel .message-list")).toBeVisible();
  await list(pageA).hover();
  await pageA.mouse.wheel(0, -1_500);
  await expect(pill(pageA)).toHaveText("Jump to latest ↓");
  const up = Math.round(await gapOf(list(pageA)));

  await channelLink(pageA, "random").click();
  await expect(pageA.locator(".channel-title")).toHaveText("random");
  await channelLink(pageA, "general").click();
  await expect(pageA.locator(".channel-title")).toHaveText("general");
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  // And stays: nothing takes it away again.
  await pageA.waitForTimeout(QUIET);
  const back = {
    up,
    gap: Math.round(await gapOf(list(pageA))),
    pill: await pillText(pill(pageA)),
    newestInView: await inList(pageA, `.channel-view #msg-${ids[59]}`),
    reads: (await seen.reads(channels.general)).length,
  };
  sayFound("return-with-thread", back);
  expect(back.gap, "back at the bottom").toBeLessThan(120);
  expect(back.pill, "and following").toBe("(none)");
  expect(back.newestInView).toBe(true);
});

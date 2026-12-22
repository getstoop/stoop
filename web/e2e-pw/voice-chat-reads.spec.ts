import type { Browser, Page } from "@playwright/test";
import {
  expect,
  focus,
  gapOf,
  hasVoice,
  inList,
  pastGate,
  pillText,
  post,
  postMany,
  rpc,
  sayFound,
  seed,
  serverChannel,
  signIn,
  test,
  untilServerRead,
  voiceRoom,
  watch,
  wheelToBottom,
} from "./lib";

// A voice room's chat follows the rule of a
// text channel. It opens at its New messages line and stays unread until
// its bottom; an arrival at the bottom is read, one further up is not
// and the pill counts it. The chat is in the side panel on a wide
// window and under the stage on a narrow one; changing between them
// part-way reads nothing that is not at the bottom.

const WIDE = { width: 1400, height: 800 };
const NARROW = { width: 700, height: 800 };
// Wherever the chat is: the side panel, or the page under the stage.
const chat = (page: Page) =>
  page.locator(".side-panel .message-list, .channel-view .message-list");
const chatPill = (page: Page) =>
  page.locator(".side-panel .jump-latest, .channel-view .jump-latest");
const where = async (page: Page) =>
  (await page.locator(".side-panel .message-list").count())
    ? "panel"
    : (await page.locator(".channel-view .message-list").count())
      ? "page"
      : "nowhere";
const row = (page: Page) =>
  voiceRoom(page, "lounge").locator(".channel-link.voice");
const rowUnread = async (page: Page) =>
  /\bunread\b/.test((await row(page).getAttribute("class")) ?? "");

async function room(unread: number) {
  const seeded = await seed({
    users: ["ada", "bea", "cy"],
    channels: ["general"],
  });
  const { tokens, space } = seeded;
  const { channel } = await rpc<{ channel: { id: string } }>(
    "chat.v1.ChatService/CreateChannel",
    { spaceId: space.id, name: "lounge", kind: "CHANNEL_KIND_VOICE" },
    tokens.ada,
  );
  await postMany(tokens.ada, channel.id, 25, (ordinal) => `read ${ordinal}`);
  const sent: string[] = [];
  for (let ordinal = 1; ordinal <= unread; ordinal++) {
    sent.push(
      await post(
        ordinal % 2 ? tokens.bea : tokens.cy,
        channel.id,
        `unread ${ordinal}`,
      ),
    );
  }
  return { ...seeded, roomId: channel.id, sent };
}

async function openRoom(
  browser: Browser,
  token: string,
  viewport: { width: number; height: number },
  path: string,
) {
  const pageA = await (
    await browser.newContext({
      viewport,
      permissions: ["camera", "microphone"],
    })
  ).newPage();
  const seen = await watch(pageA);
  if (viewport.width <= 768) {
    // The channel list is a drawer on a narrow window: go by the room's
    // own address.
    await signIn(pageA, token, path);
    await pastGate(pageA);
  } else {
    await signIn(pageA, token);
    await row(pageA).click();
  }
  await expect(pageA.locator(".voice-stage")).toBeVisible();
  await expect(chat(pageA)).toBeVisible();
  await focus(pageA);
  return { pageA, seen };
}

const state = async (
  page: Page,
  seen: Awaited<ReturnType<typeof watch>>,
  token: string,
  spaceId: string,
  roomId: string,
) => {
  const server = await serverChannel(token, spaceId, roomId);
  return {
    where: await where(page),
    gap: Math.round(await gapOf(chat(page))),
    newLineInView: await inList(
      page,
      ".side-panel .new-divider, .channel-view .new-divider",
    ),
    pill: await pillText(chatPill(page)),
    reads: (await seen.reads(roomId)).length,
    rowUnread: await rowUnread(page).catch(() => null),
    serverUnread: server.unread,
    serverRead: server.isRead,
  };
};

// Found by the test above: part-way down an unread run, moving the chat
// between the side panel and the page (the window crossing 768px wide)
// puts the new list at its bottom and reads the whole run.
for (const [from, to] of [
  [WIDE, NARROW],
  [NARROW, WIDE],
] as const) {
  for (let run = 1; run <= 1; run++) {
    test(`part-way down 40 unread, the chat moving from ${from.width}px to ${to.width}px wide stays unread (run ${run})`, async ({
      browser,
      request,
    }) => {
      test.skip(!(await hasVoice(request)), "no LiveKit on this instance");
      test.setTimeout(120_000);
      const { tokens, space, roomId } = await room(40);
      const { pageA, seen } = await openRoom(
        browser,
        tokens.ada,
        from,
        `/s/${space.id}/c/${roomId}`,
      );
      await expect(
        pageA.locator(".side-panel .new-divider, .channel-view .new-divider"),
      ).toContainText("New messages");
      await pageA.waitForTimeout(1_500);
      await chat(pageA).hover();
      await pageA.mouse.wheel(0, 300);
      await pageA.waitForTimeout(500);
      const before = await state(pageA, seen, tokens.ada, space.id, roomId);
      await pageA.setViewportSize(to);
      await expect(
        pageA.locator(
          to === WIDE
            ? ".side-panel .message-list"
            : ".channel-view .message-list",
        ),
      ).toBeVisible();
      await focus(pageA);
      await pageA.waitForTimeout(2_000);
      const after = await state(pageA, seen, tokens.ada, space.id, roomId);
      sayFound("voice-move", {
        from: from.width,
        to: to.width,
        run,
        before,
        after,
      });
      expect(before.reads, "part-way down, nothing read").toBe(0);
      expect(before.gap).toBeGreaterThan(120);
      expect(
        after.reads,
        "the chat moving did not read the run the reader had not reached the end of",
      ).toBe(0);
      expect(after.serverUnread).toBe(40);
      expect(after.gap, "nor take the reader to the bottom").toBeGreaterThan(
        120,
      );

      // The list that took over still reads its bottom: on to the end,
      // and the run is read once.
      await wheelToBottom(pageA, chat(pageA));
      await untilServerRead(tokens.ada, space.id, roomId);
      expect((await seen.reads(roomId)).length, "one read").toBe(1);
    });
  }
}

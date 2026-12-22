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
const chat = (p: Page) =>
  p.locator(".side-panel .message-list, .channel-view .message-list");
const chatPill = (p: Page) =>
  p.locator(".side-panel .jump-latest, .channel-view .jump-latest");
const where = async (p: Page) =>
  (await p.locator(".side-panel .message-list").count())
    ? "panel"
    : (await p.locator(".channel-view .message-list").count())
      ? "page"
      : "nowhere";
const row = (p: Page) => voiceRoom(p, "lounge").locator(".channel-link.voice");
const rowUnread = async (p: Page) =>
  /\bunread\b/.test((await row(p).getAttribute("class")) ?? "");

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
  await postMany(tokens.ada, channel.id, 25, (n) => `read ${n}`);
  const sent: string[] = [];
  for (let n = 1; n <= unread; n++) {
    sent.push(
      await post(n % 2 ? tokens.bea : tokens.cy, channel.id, `unread ${n}`),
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
  const A = await (
    await browser.newContext({
      viewport,
      permissions: ["camera", "microphone"],
    })
  ).newPage();
  const seen = await watch(A);
  if (viewport.width <= 768) {
    // The channel list is a drawer on a narrow window: go by the room's
    // own address.
    await signIn(A, token, path);
    await pastGate(A);
  } else {
    await signIn(A, token);
    await row(A).click();
  }
  await expect(A.locator(".voice-stage")).toBeVisible();
  await expect(chat(A)).toBeVisible();
  await focus(A);
  return { A, seen };
}

const state = async (
  p: Page,
  seen: Awaited<ReturnType<typeof watch>>,
  token: string,
  spaceId: string,
  roomId: string,
) => {
  const server = await serverChannel(token, spaceId, roomId);
  return {
    where: await where(p),
    gap: Math.round(await gapOf(chat(p))),
    newLineInView: await inList(
      p,
      ".side-panel .new-divider, .channel-view .new-divider",
    ),
    pill: await pillText(chatPill(p)),
    reads: (await seen.reads(roomId)).length,
    rowUnread: await rowUnread(p).catch(() => null),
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
      const { A, seen } = await openRoom(
        browser,
        tokens.ada,
        from,
        `/s/${space.id}/c/${roomId}`,
      );
      await expect(
        A.locator(".side-panel .new-divider, .channel-view .new-divider"),
      ).toContainText("New messages");
      await A.waitForTimeout(1_500);
      await chat(A).hover();
      await A.mouse.wheel(0, 300);
      await A.waitForTimeout(500);
      const before = await state(A, seen, tokens.ada, space.id, roomId);
      await A.setViewportSize(to);
      await expect(
        A.locator(
          to === WIDE
            ? ".side-panel .message-list"
            : ".channel-view .message-list",
        ),
      ).toBeVisible();
      await focus(A);
      await A.waitForTimeout(2_000);
      const after = await state(A, seen, tokens.ada, space.id, roomId);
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
      await wheelToBottom(A, chat(A));
      await untilServerRead(tokens.ada, space.id, roomId);
      expect((await seen.reads(roomId)).length, "one read").toBe(1);
    });
  }
}

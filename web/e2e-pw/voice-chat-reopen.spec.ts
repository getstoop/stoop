import type { APIRequestContext, Browser, Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  COMPOSER,
  expect,
  focus,
  hasVoice,
  pastGate,
  rowByText,
  seed,
  signIn,
  test,
  voiceRoom,
} from "./lib";

// A voice room's chat that comes back on screen, hidden before, replaced by
// a thread or covered by a full-screen stage, is the channel opened again:
// it lands on the "New messages" line at the marker as it is then, or at
// the bottom, reads the room, and its pill counts nothing it has read
// (docs/architecture/web.md → When a channel is read). Voice needs a
// LiveKit, so the spec skips itself without one; nobody joins.
const WIDE = { width: 1400, height: 800 };
const PHONE = { width: 390, height: 800 };

async function rpc(token: string, proc: string, body: object) {
  const res = await fetch(`${BASE}/stoop.chat.v1.ChatService/${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${proc}: HTTP ${res.status}`);
  return res.json();
}

// A room with `read` messages of Ada's that Bea has read, and `unread` she
// has not.
async function seedRoom(
  request: APIRequestContext,
  read = 60,
  unread = 0,
  privateRoom = false,
) {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );
  const { tokens, ids, suffix, space } = await seed();
  const { channel } = await rpc(tokens.ada, "CreateChannel", {
    spaceId: space.id,
    name: "lounge",
    kind: "CHANNEL_KIND_VOICE",
    private: privateRoom,
  });
  const channelId: string = channel.id;
  if (privateRoom)
    await rpc(tokens.ada, "AddChannelMembers", {
      channelId,
      userIds: [ids.bea],
    });
  const post = async (content: string): Promise<string> => {
    const { message } = await rpc(tokens.ada, "SendMessage", {
      channelId,
      content,
    });
    return message.id;
  };
  const messageIds: string[] = [];
  for (let number = 1; number <= read + unread; number++)
    messageIds.push(await post(`message ${number}`));
  const mark = (messageId: string) =>
    rpc(tokens.bea, "MarkChannelRead", { channelId, messageId });
  await mark(messageIds[read - 1]);
  const marker = async (): Promise<string> => {
    const { channels } = await rpc(tokens.bea, "ListChannels", {
      spaceId: space.id,
    });
    return channels.find((row: { id: string }) => row.id === channelId)
      .lastReadMessageId;
  };
  return {
    tokens,
    mention: `<@u:${ids.bea}:bea${suffix}>`,
    channelId,
    messageIds,
    post,
    mark,
    marker,
    path: `/s/${space.id}/c/${channelId}`,
  };
}

async function openPage(
  browser: Browser,
  token: string,
  path: string,
  { viewport = WIDE, hidden = false } = {},
) {
  const context = await browser.newContext({ viewport });
  if (hidden)
    await context.addInitScript(() =>
      localStorage.setItem("stoop.voiceChatHidden", "1"),
    );
  const page = await context.newPage();
  await signIn(page, token, path);
  await pastGate(page);
  await focus(page);
  await expect(page.locator(".voice-stage")).toBeVisible();
  return page;
}

// Two digits, so no row's text is the start of another's.
const two = (number: number) => String(number).padStart(2, "0");
const list = (page: Page) => page.locator(".message-list");
const line = (page: Page) => page.locator(".new-divider");
const pill = (page: Page) => page.locator(".jump-latest");
const room = (page: Page) => voiceRoom(page).locator(".channel-link.voice");
const chatButton = (page: Page, name: "Hide chat" | "Show chat") =>
  page.locator(`.stage-bar [aria-label^="${name}"]`);
const scrollUp = (page: Page) =>
  list(page).evaluate((element) => {
    element.scrollTop = element.scrollHeight / 3;
  });
// The panel slides in when it opens. A hover that finds its row still
// moving tries again by scrolling the row to the list's bottom edge, where
// the "Jump to latest" pill comes up under the pointer and takes the hover
// from the row, and with it the row's actions.
const panelAtRest = (page: Page) =>
  expect
    .poll(
      () =>
        page
          .locator(".side-panel")
          .evaluate((element) => element.getAnimations().length),
      { message: "the side panel has slid in" },
    )
    .toBe(0);
const fromBottom = (page: Page) =>
  list(page).evaluate(
    (element) =>
      element.scrollHeight - element.scrollTop - element.clientHeight,
  );

// The ways the chat leaves the screen while the reader stays in the room,
// each with its way back.
interface Way {
  name: string;
  leave: (page: Page) => Promise<void>;
  comeBack: (page: Page) => Promise<void>;
}
const hiding: Way = {
  name: "hidden",
  leave: async (page) => {
    await chatButton(page, "Hide chat").click();
    await expect(list(page)).toHaveCount(0);
  },
  comeBack: (page) => chatButton(page, "Show chat").click(),
};
const threading: Way = {
  name: "replaced by a thread",
  leave: async (page) => {
    await panelAtRest(page);
    // The one across the middle, so that reaching for it scrolls nothing.
    const id = await list(page).evaluate((element) => {
      const box = element.getBoundingClientRect();
      const middle = box.top + box.height / 2;
      const rows = [...element.querySelectorAll('.message[id^="msg-"]')];
      return rows.find((row) => row.getBoundingClientRect().bottom > middle)
        ?.id;
    });
    const row = page.locator(`#${id}`);
    await row.hover();
    await row.locator('.message-action[aria-label="Reply in thread"]').click();
    await expect(page.locator(".side-panel-title")).toHaveText("Thread");
  },
  comeBack: async (page) => {
    await page.locator(".side-panel-close").click();
    await expect(page.locator(".side-panel-title")).toHaveText("Chat");
  },
};
const isFull = (page: Page) =>
  page.evaluate(() => !!document.fullscreenElement);
const covering: Way = {
  name: "covered by a full-screen stage",
  leave: async (page) => {
    // Until the app has heard of it, not only until it is so: nothing it
    // draws says so when the chat was hidden already. Its listeners were
    // there first, and what they change is drawn before the timer runs.
    const heard = await page.evaluateHandle(() => ({
      change: new Promise<void>((resolve) => {
        document.addEventListener(
          "fullscreenchange",
          () => setTimeout(resolve),
          { once: true },
        );
      }),
    }));
    await page.locator('.stage-bar [aria-label="Full screen"]').click();
    await heard.evaluate(({ change }) => change);
    expect(await isFull(page)).toBe(true);
  },
  comeBack: async (page) => {
    await page.evaluate(() => document.exitFullscreen());
    await expect.poll(() => isFull(page)).toBe(false);
  },
};
const ways = [hiding, threading, covering];

for (const { name, leave, comeBack } of ways) {
  test(`arrivals while the chat is ${name} are at the new line when it is back`, async ({
    browser,
    request,
  }) => {
    const { tokens, messageIds, post, marker, path } = await seedRoom(request);
    const page = await openPage(browser, tokens.bea, path);
    await expect(rowByText(page, "message 60")).toBeInViewport();

    // Twice: the second time the line of the first is behind the reader.
    let last = messageIds[59];
    for (const round of ["first", "second"]) {
      await leave(page);
      const before = last;
      for (let number = 1; number <= 30; number++)
        last = await post(`${round} ${two(number)}`);
      await expect(room(page)).toHaveClass(/\bunread\b/);
      // Staying unread needs time to pass.
      await page.waitForTimeout(500);
      expect(await marker(), "nothing off screen is read").toBe(before);

      await comeBack(page);
      await expect(line(page)).toBeInViewport();
      await expect(rowByText(page, `${round} 01`)).toBeInViewport();
      await expect(rowByText(page, `${round} 30`)).not.toBeInViewport();
      await expect.poll(marker).toBe(last);
      await expect(room(page)).not.toHaveClass(/\bunread\b/);
      await expect(pill(page)).toHaveText("Jump to latest ↓");
    }

    // The ordinary rule from here: out of view, counted and unread.
    const seen = last;
    last = await post("after it");
    await expect(pill(page)).toHaveText("1 new message ↓");
    await expect(room(page)).toHaveClass(/\bunread\b/);
    expect(await marker()).toBe(seen);
    await pill(page).click();
    await expect.poll(marker).toBe(last);
  });

  test(`a chat scrolled up with new messages, then ${name}, comes back at them`, async ({
    browser,
    request,
  }) => {
    const { tokens, messageIds, post, marker, path } = await seedRoom(request);
    const page = await openPage(browser, tokens.bea, path);
    await expect(rowByText(page, "message 60")).toBeInViewport();
    await scrollUp(page);
    await expect(pill(page)).toHaveText("Jump to latest ↓");
    let last = "";
    for (let number = 1; number <= 3; number++)
      last = await post(`new ${number}`);
    await expect(pill(page)).toHaveText("3 new messages ↓");
    expect(await marker()).toBe(messageIds[59]);

    await leave(page);
    await page.waitForTimeout(500);
    expect(await marker()).toBe(messageIds[59]);
    await comeBack(page);
    await expect(line(page)).toBeInViewport();
    await expect(rowByText(page, "new 1")).toBeInViewport();
    await expect.poll(marker).toBe(last);
    await expect(room(page)).not.toHaveClass(/\bunread\b/);
    await expect(page.locator(".jump-latest.unseen")).toHaveCount(0);
  });

  test(`with nothing unread, a chat ${name} comes back at the bottom`, async ({
    browser,
    request,
  }) => {
    const { tokens, post, marker, path } = await seedRoom(request);
    const page = await openPage(browser, tokens.bea, path);
    await expect(rowByText(page, "message 60")).toBeInViewport();
    await scrollUp(page);
    await expect(pill(page)).toHaveText("Jump to latest ↓");

    await leave(page);
    await comeBack(page);
    await expect(rowByText(page, "message 60")).toBeInViewport();
    await expect.poll(() => fromBottom(page)).toBeLessThan(5);
    await expect(line(page)).toHaveCount(0);
    await expect(pill(page)).toHaveCount(0);

    const last = await post("at the bottom");
    await expect(rowByText(page, "at the bottom")).toBeInViewport();
    await expect.poll(marker).toBe(last);
  });
}

test("a chat back without the window's attention is read once it has it", async ({
  browser,
  request,
}) => {
  const { tokens, messageIds, post, marker, path } = await seedRoom(request);
  const page = await openPage(browser, tokens.bea, path);
  await expect(rowByText(page, "message 60")).toBeInViewport();
  await covering.leave(page);
  const last = await post("while covered");
  await page.evaluate(() => {
    document.hasFocus = () => false;
  });
  await covering.comeBack(page);
  await expect(line(page)).toBeInViewport();
  await page.waitForTimeout(700);
  expect(await marker()).toBe(messageIds[59]);
  await expect(room(page)).toHaveClass(/\bunread\b/);
  await page.evaluate(() => {
    document.hasFocus = () => true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect.poll(marker).toBe(last);
  await expect(room(page)).not.toHaveClass(/\bunread\b/);
});

test("a chat whose window stops short of the newest is opened afresh", async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const { tokens, messageIds, post, marker, path } = await seedRoom(
    request,
    30,
    120,
  );
  const page = await openPage(browser, tokens.bea, path);
  await expect(line(page)).toBeInViewport();
  await expect.poll(marker, "opening reads it all").toBe(messageIds[149]);
  expect(Number(await list(page).getAttribute("data-rows"))).toBeLessThan(100);

  await hiding.leave(page);
  let last = "";
  for (let number = 1; number <= 3; number++)
    last = await post(`beyond ${number}`);
  await hiding.comeBack(page);
  await expect(line(page)).toBeInViewport();
  await expect(rowByText(page, "beyond 1")).toBeInViewport();
  await expect.poll(marker).toBe(last);
  await expect(room(page)).not.toHaveClass(/\bunread\b/);
  await expect(page.locator(".jump-latest.unseen")).toHaveCount(0);

  // Nothing new: the bottom of the newest page.
  await hiding.leave(page);
  await hiding.comeBack(page);
  await expect(rowByText(page, "beyond 3")).toBeInViewport();
  await expect(line(page)).toHaveCount(0);
});

test("a chat hidden on arrival opens when shown, however much is unread", async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const { tokens, messageIds, post, mark, marker, path } = await seedRoom(
    request,
    30,
    120,
  );
  const page = await openPage(browser, tokens.bea, path, { hidden: true });
  await expect(list(page)).toHaveCount(0);
  const last = await post("while hidden");
  // Read further on another device meanwhile: the line is where she is now.
  await mark(messageIds[39]);
  await expect(room(page)).toHaveClass(/\bunread\b/);
  await page.waitForTimeout(700);
  expect(await marker()).toBe(messageIds[39]);

  await hiding.comeBack(page);
  await expect(line(page)).toBeInViewport();
  await expect(rowByText(page, "message 41")).toBeInViewport();
  await expect.poll(marker).toBe(last);
  await expect(page.locator(".jump-latest.unseen")).toHaveCount(0);
});

test("a chat hidden before full screen stays away until it is shown", async ({
  browser,
  request,
}) => {
  const { tokens, messageIds, post, marker, path } = await seedRoom(request);
  const page = await openPage(browser, tokens.bea, path);
  await expect(rowByText(page, "message 60")).toBeInViewport();
  await hiding.leave(page);
  await covering.leave(page);
  const last = await post("while covered");
  await covering.comeBack(page);
  await expect(list(page)).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await marker()).toBe(messageIds[59]);

  await covering.leave(page);
  await hiding.comeBack(page);
  await expect.poll(() => isFull(page)).toBe(false);
  await expect(line(page)).toBeInViewport();
  await expect(rowByText(page, "while covered")).toBeInViewport();
  await expect.poll(marker).toBe(last);
});

for (const { name, leave, comeBack } of [hiding, covering]) {
  test(`on a phone, the chat under the stage comes back the same, ${name}`, async ({
    browser,
    request,
  }) => {
    const { tokens, messageIds, post, marker, path } = await seedRoom(request);
    const page = await openPage(browser, tokens.bea, path, { viewport: PHONE });
    await expect(rowByText(page, "message 60")).toBeInViewport();
    await scrollUp(page);
    await expect(pill(page)).toHaveText("Jump to latest ↓");
    await leave(page);
    let last = "";
    for (let number = 1; number <= 30; number++)
      last = await post(`new ${two(number)}`);
    await page.waitForTimeout(500);
    expect(await marker()).toBe(messageIds[59]);
    await comeBack(page);
    await expect(
      page.locator(".channel-view .message-list .new-divider"),
    ).toBeInViewport();
    await expect(rowByText(page, "new 01")).toBeInViewport();
    await expect.poll(marker).toBe(last);
    await expect(pill(page)).toHaveText("Jump to latest ↓");
  });
}

for (const { layout, viewport, way } of [
  { layout: "beside the stage", viewport: WIDE, way: covering },
  { layout: "under the stage", viewport: PHONE, way: covering },
  { layout: "under the stage", viewport: PHONE, way: hiding },
]) {
  test(`an edit open in a chat ${layout} goes when it is ${way.name}`, async ({
    browser,
    request,
  }) => {
    const { tokens, channelId, post, mark, marker, path } = await seedRoom(
      request,
      10,
    );
    await rpc(tokens.bea, "SendMessage", { channelId, content: "mine" });
    let last = "";
    for (let number = 1; number <= 35; number++)
      last = await post(`later ${two(number)}`);
    // All read, so the window is the newest page and stays, her row in it.
    await mark(last);
    const page = await openPage(browser, tokens.bea, path, { viewport });
    await expect(rowByText(page, "later 35")).toBeInViewport();
    // ArrowUp edits her last message, far above, and brings it on screen.
    await page.locator(COMPOSER).click();
    await page.keyboard.press("ArrowUp");
    const editor = page.locator(".message-editor");
    await expect(editor).toBeInViewport();
    await page.keyboard.type(" and more");

    await way.leave(page);
    for (let number = 1; number <= 3; number++)
      last = await post(`new ${number}`);
    await way.comeBack(page);
    await expect(line(page)).toBeInViewport();
    await expect(rowByText(page, "new 1")).toBeInViewport();
    // An editor that came back would mount, and scroll to its row, late.
    await page.waitForTimeout(500);
    await expect(editor).toHaveCount(0);
    await expect(line(page)).toBeInViewport();
    await expect.poll(marker).toBe(last);
  });
}

// Widening or narrowing the window past the breakpoint moves a chat between
// the page and the side panel. It never left the screen, so the channel is
// not opened again: the line it opened on stays, and no page is asked for.
const inPanel = (page: Page) => page.locator(".side-panel .message-list");
const underStage = (page: Page) => page.locator(".channel-view .message-list");
for (const { size, unread } of [
  { size: "a window with the newest message", unread: 3 },
  { size: "a window short of the newest message", unread: 120 },
]) {
  for (const from of [PHONE, WIDE]) {
    const change =
      from === PHONE ? "widened and narrowed" : "narrowed and widened";
    test(`a chat on ${size} is not opened again when ${change}`, async ({
      browser,
      request,
    }) => {
      test.setTimeout(120_000);
      const { tokens, messageIds, marker, path } = await seedRoom(
        request,
        60,
        unread,
      );
      const page = await openPage(browser, tokens.bea, path, {
        viewport: from,
      });
      await expect(line(page)).toBeInViewport();
      await expect.poll(marker).toBe(messageIds[59 + unread]);
      // A list that lands near its top may page back, as ever.
      const openings: string[] = [];
      page.on("request", (sent) => {
        if (!sent.url().includes("ChatService/ListMessages")) return;
        const asked = sent.postData() ?? "";
        if (!asked.includes("beforeId")) openings.push(asked);
      });

      for (const viewport of from === PHONE ? [WIDE, PHONE] : [PHONE, WIDE]) {
        await page.setViewportSize(viewport);
        const [here, gone] =
          viewport === WIDE
            ? [inPanel(page), underStage(page)]
            : [underStage(page), inPanel(page)];
        await expect(here).toHaveCount(1);
        await expect(gone).toHaveCount(0);
        // Not opening again needs time to pass.
        await page.waitForTimeout(500);
        await expect(line(page), "the line it opened on").toBeInViewport();
        await expect(room(page)).not.toHaveClass(/\bunread\b/);
      }
      expect(openings, "no page is asked for").toEqual([]);
    });
  }
}

test("a chat hidden while the window is widened opens again when it is back", async ({
  browser,
  request,
}) => {
  const { tokens, messageIds, post, marker, path } = await seedRoom(request);
  const page = await openPage(browser, tokens.bea, path, { viewport: PHONE });
  await expect(rowByText(page, "message 60")).toBeInViewport();
  await scrollUp(page);
  await hiding.leave(page);
  const last = await post("while away");
  for (const viewport of [WIDE, PHONE, WIDE]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(400);
    await expect(list(page)).toHaveCount(0);
    expect(await marker()).toBe(messageIds[59]);
  }
  await hiding.comeBack(page);
  await expect(inPanel(page)).toHaveCount(1);
  await expect(line(page)).toBeInViewport();
  await expect(rowByText(page, "while away")).toBeInViewport();
  await expect.poll(marker).toBe(last);
});

test("inside Activity, the room's chat comes back the same", async ({
  browser,
  request,
}) => {
  const { tokens, post, marker, path } = await seedRoom(request);
  const page = await openPage(browser, tokens.bea, `/activity${path}`);
  await expect(page).toHaveURL(/\/activity\/s\//);
  await expect(rowByText(page, "message 60")).toBeInViewport();
  for (const { leave, comeBack } of ways) {
    await leave(page);
    const text = `new ${Math.random()}`;
    const last = await post(text);
    await comeBack(page);
    await expect(line(page)).toBeInViewport();
    await expect(rowByText(page, text)).toBeInViewport();
    await expect.poll(marker).toBe(last);
  }
});

// The room is opened beside the thread, so it is not being read until its
// chat takes the thread's place in the panel (web.md → When a channel is
// read).
test("a room opened by a thread's link is read once its chat is shown", async ({
  browser,
  request,
}) => {
  const seeded = await seedRoom(request, 5, 3);
  const { tokens, channelId, messageIds, marker, path } = seeded;
  const { message: reply } = await rpc(tokens.ada, "SendMessage", {
    channelId,
    threadRootId: messageIds[2],
    content: "in the thread",
  });
  const page = await openPage(
    browser,
    tokens.bea,
    `${path}?t=${messageIds[2]}&m=${reply.id}`,
  );
  await expect(page.locator(".side-panel")).toContainText("in the thread");
  // Staying unread needs time to pass.
  await page.waitForTimeout(1000);
  expect(await marker(), "unread beside the thread").toBe(messageIds[4]);

  await chatButton(page, "Show chat").click();
  await expect(page.locator(".side-panel-title")).toHaveText("Chat");
  await expect(rowByText(page, "message 8")).toBeInViewport();
  await expect.poll(marker).toBe(messageIds[7]);
  const late = await seeded.post("one more");
  await expect.poll(marker, "and what lands in it").toBe(late);
});

// A private room, whose header has People: the chat comes over that rather
// than over the thread, and is read all the same.
test("a room opened by a thread's link is read once its chat replaces People", async ({
  browser,
  request,
}) => {
  const seeded = await seedRoom(request, 5, 3, true);
  const { tokens, mention, channelId, messageIds, marker, path } = seeded;
  const { message: reply } = await rpc(tokens.ada, "SendMessage", {
    channelId,
    threadRootId: messageIds[2],
    content: "in the thread",
  });
  const page = await openPage(
    browser,
    tokens.bea,
    `${path}?t=${messageIds[2]}&m=${reply.id}`,
  );
  // Headless Chrome shows no native notifications: record what is asked for.
  await page.evaluate(() => {
    const bodies: string[] = [];
    class FakeNotification {
      static permission = "granted";
      constructor(_title: string, options?: { body?: string }) {
        bodies.push(options?.body ?? "");
      }
      close() {}
    }
    Object.assign(window, {
      Notification: FakeNotification,
      __bodies: bodies,
    });
  });
  const banners = () =>
    page.evaluate(() => (window as unknown as { __bodies: string[] }).__bodies);
  const title = page.locator(".side-panel-title");
  await expect(page.locator(".side-panel")).toContainText("in the thread");
  await page.locator(".people-button").click();
  await expect(title).toHaveText(/People/);
  const unseen = await seeded.post(`${mention} beside People`);
  await expect.poll(banners).toHaveLength(1);
  expect(await marker(), "People is not the room").toBe(messageIds[4]);

  await chatButton(page, "Show chat").click();
  await expect(title).toHaveText("Chat");
  await expect(rowByText(page, "beside People")).toBeInViewport();
  await expect.poll(marker).toBe(unseen);
  const seen = await seeded.post(`${mention} in the chat`);
  await expect(rowByText(page, "in the chat")).toBeInViewport();
  await expect.poll(marker).toBe(seen);
  // Staying quiet needs time to pass.
  await page.waitForTimeout(700);
  expect(await banners(), "seen as it landed").toHaveLength(1);
});

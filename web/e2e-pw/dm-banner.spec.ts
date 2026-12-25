import type { Browser } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  channelLink,
  expect,
  focus,
  pastGate,
  reminderTimeComes,
  rowByText,
  seed,
  signIn,
  test,
} from "./lib";

declare global {
  interface Window {
    __bodies: string[];
  }
}

// A message seen as it lands in the direct message or the space's channel on
// screen raises no desktop banner, whatever its kind; one landing out of
// view does. A reply in a thread goes by its thread's view instead, and one
// also sent to the conversation or the channel by either
// (docs/architecture/messaging.md → One item per message).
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

// Headless Chrome can't show native notifications; stub the API and
// record the body of each banner asked for.
async function openPage(
  browser: Browser,
  token: string,
  path: string,
  width = 1100,
) {
  const context = await browser.newContext({
    viewport: { width, height: 700 },
    permissions: ["notifications"],
  });
  await context.addInitScript(() => {
    window.__bodies = [];
    class FakeNotification {
      static permission = "granted";
      constructor(_title: string, options?: { body?: string }) {
        window.__bodies.push(options?.body ?? "");
      }
      close() {}
    }
    Object.defineProperty(window, "Notification", { value: FakeNotification });
  });
  const page = await context.newPage();
  await signIn(page, token, path);
  await pastGate(page);
  await focus(page);
  return { page, banners: () => page.evaluate(() => window.__bodies) };
}

test("a DM on screen alerts only for what lands out of view", async ({
  browser,
}) => {
  const { tokens, ids, suffix } = await seed();
  const { directMessage } = await rpc(tokens.ada, "OpenDirectMessage", {
    userIds: [ids.bea],
  });
  const channelId = directMessage.channel.id;
  const post = (content: string, replyToMessageId = "") =>
    rpc(tokens.ada, "SendMessage", { channelId, content, replyToMessageId });
  const { message: own } = await rpc(tokens.bea, "SendMessage", {
    channelId,
    content: "what bea said",
  });
  for (let number = 1; number < 60; number++) await post(`message ${number}`);
  // All read, so the conversation opens at the bottom.
  const { message: last } = await post("message 60");
  await rpc(tokens.bea, "MarkChannelRead", { channelId, messageId: last.id });
  const { page, banners } = await openPage(
    browser,
    tokens.bea,
    `/dm/${channelId}`,
  );
  await expect(rowByText(page, "message 60")).toBeInViewport();

  // At the bottom: seen as they land.
  await post("a plain one");
  await post(`<@u:${ids.bea}:bea${suffix}> a mention`);
  await post("a reply", own.id);
  await expect(rowByText(page, "a reply")).toBeInViewport();
  // Staying quiet needs time to pass.
  await page.waitForTimeout(700);
  expect(await banners(), "nothing at the bottom").toEqual([]);

  // Scrolled up: out of view.
  await page.locator(".message-list").evaluate((list) => {
    list.scrollTop = list.scrollHeight / 2;
  });
  await expect(page.locator(".jump-latest")).toHaveText("Jump to latest ↓");
  await post("a plain one below");
  await expect.poll(banners).toEqual(["a plain one below"]);
  await post(`<@u:${ids.bea}:bea${suffix}> a mention below`);
  await expect.poll(banners).toHaveLength(2);
});

test("a reply in a DM's thread alerts unless read in the open thread", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const { directMessage } = await rpc(tokens.ada, "OpenDirectMessage", {
    userIds: [ids.bea],
  });
  const channelId = directMessage.channel.id;
  // Ada's own thread, which Bea has no part in.
  const { message: root } = await rpc(tokens.ada, "SendMessage", {
    channelId,
    content: "who has a ladder?",
  });
  const reply = (content: string) =>
    rpc(tokens.ada, "SendMessage", {
      channelId,
      threadRootId: root.id,
      content,
    });
  for (let number = 1; number < 40; number++) await reply(`reply ${number}`);
  // All read, so the thread opens at the bottom.
  const { message: last } = await reply("reply 40");
  await rpc(tokens.bea, "MarkThreadRead", {
    messageId: root.id,
    replyId: last.id,
  });
  const { page, banners } = await openPage(
    browser,
    tokens.bea,
    `/dm/${channelId}`,
  );
  await expect(rowByText(page, "who has a ladder?")).toBeInViewport();

  await reply("with the thread closed");
  await expect.poll(banners).toEqual(["with the thread closed"]);

  await page.locator(".channel-view .thread-summary").click();
  const thread = page.locator(".side-panel .message-list");
  await expect(thread.getByText("with the thread closed")).toBeInViewport();
  await reply("seen as it lands");
  await expect(thread.getByText("seen as it lands")).toBeInViewport();
  // Staying quiet needs time to pass.
  await page.waitForTimeout(700);
  expect(await banners(), "nothing at the bottom").toHaveLength(1);

  await thread.evaluate((list) => {
    list.scrollTop = 0;
  });
  await expect(page.locator(".side-panel .jump-latest")).toBeVisible();
  await reply("out of view");
  await expect.poll(banners).toEqual(["with the thread closed", "out of view"]);
});

test("a reply also sent to the DM alerts only out of view there", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const { directMessage } = await rpc(tokens.ada, "OpenDirectMessage", {
    userIds: [ids.bea],
  });
  const channelId = directMessage.channel.id;
  const post = async (content: string, more: object = {}) => {
    const { message } = await rpc(tokens.ada, "SendMessage", {
      channelId,
      content,
      ...more,
    });
    return message;
  };
  // Ada's own thread, which Bea has no part in and never opens.
  const root = await post("who has a ladder?");
  const alsoSent = { threadRootId: root.id, alsoSendToChannel: true };
  for (let number = 1; number < 60; number++) await post(`message ${number}`);
  // All read, so the conversation opens at the bottom.
  const last = await post("message 60");
  await rpc(tokens.bea, "MarkChannelRead", { channelId, messageId: last.id });
  const { page, banners } = await openPage(
    browser,
    tokens.bea,
    `/dm/${channelId}`,
  );
  await expect(rowByText(page, "message 60")).toBeInViewport();

  await post("found one, all", alsoSent);
  await expect(rowByText(page, "found one, all")).toBeInViewport();
  // Staying quiet needs time to pass.
  await page.waitForTimeout(700);
  expect(await banners(), "nothing at the bottom").toEqual([]);

  await page.locator(".message-list").evaluate((list) => {
    list.scrollTop = list.scrollHeight / 2;
  });
  await expect(page.locator(".jump-latest")).toHaveText("Jump to latest ↓");
  await post("it is in the shed", alsoSent);
  await expect.poll(banners).toEqual(["it is in the shed"]);
});

// On a narrow screen the side panel covers the page, so what lands in the
// channel under it is out of view; on a wide one it stands beside it
// (docs/architecture/web.md → When a channel is read).
for (const { width, covered } of [
  { width: 600, covered: true },
  { width: 1300, covered: false },
]) {
  const outcome = covered ? "unread until it closes" : "read as it lands";
  test(`a DM's message with a thread open, ${width}px wide: ${outcome}`, async ({
    browser,
  }) => {
    const { tokens, ids } = await seed();
    const { directMessage } = await rpc(tokens.ada, "OpenDirectMessage", {
      userIds: [ids.bea],
    });
    const channelId = directMessage.channel.id;
    const post = async (content: string, threadRootId = "") => {
      const { message } = await rpc(tokens.ada, "SendMessage", {
        channelId,
        content,
        threadRootId,
      });
      return message;
    };
    const root = await post("who has a ladder?");
    await post("the first reply", root.id);
    // Bea's marker as the server has it.
    const marker = async () => {
      const { directMessages } = await rpc(
        tokens.bea,
        "ListDirectMessages",
        {},
      );
      return directMessages[0].channel.lastReadMessageId;
    };
    const { page, banners } = await openPage(
      browser,
      tokens.bea,
      `/dm/${channelId}`,
      width,
    );
    await expect.poll(marker).toBe(root.id);
    await page.locator(".channel-view .thread-summary").click();
    const panel = page.locator(".side-panel");
    await expect(panel.getByText("the first reply")).toBeInViewport();

    const landed = await post("in the conversation");
    if (covered) {
      await expect.poll(banners).toEqual(["in the conversation"]);
      // Staying unread needs time to pass.
      await page.waitForTimeout(700);
      expect(await marker(), "not read under the panel").toBe(root.id);
    } else {
      await expect.poll(marker).toBe(landed.id);
      // Staying quiet needs time to pass.
      await page.waitForTimeout(700);
      expect(await banners(), "seen beside the panel").toEqual([]);
    }

    // The thread keeps its own rule.
    const before = await banners();
    await post("in the thread", root.id);
    await expect(panel.getByText("in the thread")).toBeInViewport();
    await page.waitForTimeout(700);
    expect(await banners(), "seen in the thread").toEqual(before);

    await panel
      .getByRole("button", { name: covered ? "Back" : "Close" })
      .click();
    await expect(rowByText(page, "in the conversation")).toBeInViewport();
    await expect.poll(marker).toBe(landed.id);
  });
}

test("a mention in a channel under the side panel alerts, and counts until it closes", async ({
  browser,
}) => {
  const { tokens, ids, suffix, space, channels } = await seed();
  const channelId = channels.general;
  const { message: root } = await rpc(tokens.bea, "SendMessage", {
    channelId,
    content: "who has a ladder?",
  });
  await rpc(tokens.ada, "SendMessage", {
    channelId,
    threadRootId: root.id,
    content: "the first reply",
  });
  const { page, banners } = await openPage(
    browser,
    tokens.bea,
    `/s/${space.id}/c/${channelId}`,
    600,
  );
  await page.locator(".channel-view .thread-summary").click();
  const panel = page.locator(".side-panel");
  await expect(panel.getByText("the first reply")).toBeInViewport();

  await rpc(tokens.ada, "SendMessage", {
    channelId,
    content: `<@u:${ids.bea}:bea${suffix}> in the channel`,
  });
  await expect
    .poll(banners)
    .toEqual([expect.stringContaining("in the channel")]);
  // In the drawer, off screen but drawn.
  const badge = channelLink(page, "general").locator(".channel-badge");
  await expect(badge).toHaveText("1");
  // Staying unread needs time to pass.
  await page.waitForTimeout(700);
  await expect(badge).toHaveText("1");

  await panel.getByRole("button", { name: "Back" }).click();
  await expect(badge).toHaveCount(0);
});

test("a reply also sent to a space's channel is seen, and read, there", async ({
  browser,
}) => {
  const { tokens, ids, suffix, space, channels } = await seed();
  const channelId = channels.general;
  // Bea's own thread, which she never opens.
  const { message: root } = await rpc(tokens.bea, "SendMessage", {
    channelId,
    content: "who has a ladder?",
  });
  const alsoSend = (content: string) =>
    rpc(tokens.ada, "SendMessage", {
      channelId,
      content,
      threadRootId: root.id,
      alsoSendToChannel: true,
    });
  const { page, banners } = await openPage(
    browser,
    tokens.bea,
    `/s/${space.id}/c/${channelId}`,
  );
  await expect(rowByText(page, "who has a ladder?")).toBeInViewport();
  // A plain reply in a thread shows on the rail as the white dot.
  const activityDot = page.locator(
    ".space-pill.activity .pill-dot, .space-pill.activity .pill-alert",
  );

  await alsoSend("found one, all");
  await alsoSend(`<@u:${ids.bea}:bea${suffix}> come and get it`);
  await expect(rowByText(page, "come and get it")).toBeInViewport();
  // Staying quiet needs time to pass.
  await page.waitForTimeout(1000);
  expect(await banners(), "nothing at the bottom").toEqual([]);
  await expect(activityDot, "no unread thread card").toHaveCount(0);

  await channelLink(page, "random").click();
  await expect(page).toHaveURL(new RegExp(channels.random));
  await alsoSend("it is in the shed");
  await expect.poll(banners).toEqual(["it is in the shed"]);
  await expect(activityDot, "the thread's card is new").toHaveCount(1);

  await channelLink(page, "general").click();
  await expect(rowByText(page, "it is in the shed")).toBeInViewport();
  await expect(activityDot, "read in the channel").toHaveCount(0);
});

// Beside a thread a link opened, the channel is not being read though its
// list is on screen (web.md, When a channel is read).
test("a mention in a channel beside a linked thread alerts", async ({
  browser,
}) => {
  const { tokens, ids, suffix, space, channels } = await seed();
  const channelId = channels.general;
  const { message: root } = await rpc(tokens.bea, "SendMessage", {
    channelId,
    content: "who has a ladder?",
  });
  const { message: reply } = await rpc(tokens.ada, "SendMessage", {
    channelId,
    threadRootId: root.id,
    content: "the first reply",
  });
  await rpc(tokens.bea, "MarkChannelRead", { channelId, messageId: root.id });
  const { page, banners } = await openPage(
    browser,
    tokens.bea,
    `/s/${space.id}/c/${channelId}?t=${root.id}&m=${reply.id}`,
  );
  await expect(page.locator(".side-panel")).toContainText("the first reply");
  await expect(rowByText(page, "who has a ladder?").first()).toBeInViewport();

  await rpc(tokens.ada, "SendMessage", {
    channelId,
    content: `<@u:${ids.bea}:bea${suffix}> in the channel`,
  });
  await expect(rowByText(page, "in the channel")).toBeInViewport();
  await expect.poll(banners).toHaveLength(1);
  // Staying unread needs time to pass.
  await page.waitForTimeout(700);
  const { channels: listed } = await rpc(tokens.bea, "ListChannels", {
    spaceId: space.id,
  });
  expect(
    listed.find((one: { id: string }) => one.id === channelId)
      .lastReadMessageId,
  ).toBe(root.id);
});

// Leaving closes the panel on a narrow screen, with the page it covered
// never seen since: that is not reading it.
test("a channel left from the panel over it stays unread", async ({
  browser,
}) => {
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const { message: root } = await rpc(tokens.bea, "SendMessage", {
    channelId,
    content: "who has a ladder?",
  });
  await rpc(tokens.ada, "SendMessage", {
    channelId,
    threadRootId: root.id,
    content: `ask in <#${channels.random}:random>`,
  });
  const { page } = await openPage(
    browser,
    tokens.bea,
    `/s/${space.id}/c/${channelId}`,
    390,
  );
  await page.locator(".channel-view .thread-summary").click();
  const panel = page.locator(".side-panel");
  const pill = panel.getByRole("link", { name: "random" });
  await expect(pill).toBeInViewport();

  await rpc(tokens.ada, "SendMessage", { channelId, content: "underneath" });
  const row = channelLink(page, "general");
  await expect(row).toHaveClass(/unread/);
  await pill.click();
  await expect(page).toHaveURL(new RegExp(`/c/${channels.random}$`));
  await expect(panel, "leaving closes it").toHaveCount(0);
  // Staying unread needs time to pass.
  await page.waitForTimeout(700);
  await expect(row).toHaveClass(/unread/);
  const { channels: listed } = await rpc(tokens.bea, "ListChannels", {
    spaceId: space.id,
  });
  expect(
    listed.find((one: { id: string }) => one.id === channelId)
      .lastReadMessageId,
    "the server has it unread too",
  ).toBe(root.id);
});

test("a reminder in your notes alerts only out of view", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const { directMessage } = await rpc(tokens.bea, "OpenDirectMessage", {
    userIds: [ids.bea],
  });
  const channelId = directMessage.channel.id;
  for (let number = 1; number <= 60; number++) {
    await rpc(tokens.bea, "SendMessage", {
      channelId,
      content: `note ${number}`,
    });
  }
  const { page, banners } = await openPage(
    browser,
    tokens.bea,
    `/dm/${channelId}`,
  );
  await expect(rowByText(page, "note 60")).toBeInViewport();
  const remind = async (text: string) => {
    await rpc(tokens.bea, "CreateReminder", {
      channelId,
      text,
      preset: "REMINDER_PRESET_IN_20_MINUTES",
    });
    await reminderTimeComes();
  };

  await remind("water the plants");
  await expect(
    page.locator(".message-list").getByText("water the plants"),
  ).toBeInViewport({ timeout: 20_000 });
  await page.waitForTimeout(700);
  expect(await banners(), "nothing at the bottom").toEqual([]);

  await page.locator(".message-list").evaluate((list) => {
    list.scrollTop = list.scrollHeight / 2;
  });
  await expect(page.locator(".jump-latest")).toHaveText("Jump to latest ↓");
  await remind("feed the cat");
  await expect
    .poll(banners, { timeout: 20_000 })
    .toEqual([expect.stringContaining("feed the cat")]);
});

test("a mention in a space's channel alerts unless seen as it lands", async ({
  browser,
}) => {
  const { tokens, ids, suffix, space, channels } = await seed();
  const post = async (content: string, channelId = channels.general) => {
    const { message } = await rpc(tokens.ada, "SendMessage", {
      channelId,
      content,
    });
    return message;
  };
  const mention = (text: string, channelId?: string) =>
    post(`<@u:${ids.bea}:bea${suffix}> ${text}`, channelId);
  for (let number = 1; number < 60; number++) await post(`message ${number}`);
  // All read, so the channel opens at the bottom.
  const last = await post("message 60");
  await rpc(tokens.bea, "MarkChannelRead", {
    channelId: channels.general,
    messageId: last.id,
  });
  const { page, banners } = await openPage(
    browser,
    tokens.bea,
    `/s/${space.id}/c/${channels.general}`,
  );
  await expect(rowByText(page, "message 60")).toBeInViewport();

  await mention("at the bottom");
  await expect(rowByText(page, "at the bottom")).toBeInViewport();
  // Staying quiet needs time to pass.
  await page.waitForTimeout(700);
  expect(await banners(), "nothing at the bottom").toEqual([]);

  await mention("in another channel", channels.random);
  await expect
    .poll(banners)
    .toEqual([expect.stringContaining("in another channel")]);

  await page.locator(".message-list").evaluate((list) => {
    list.scrollTop = list.scrollHeight / 2;
  });
  await expect(page.locator(".jump-latest")).toHaveText("Jump to latest ↓");
  await mention("out of view");
  await expect
    .poll(banners)
    .toEqual([
      expect.stringContaining("in another channel"),
      expect.stringContaining("out of view"),
    ]);
});

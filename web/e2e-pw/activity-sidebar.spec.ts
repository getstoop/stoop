import type { Page } from "@playwright/test";
import {
  COMPOSER,
  channelLink,
  expect,
  focus,
  moreAction,
  reload,
  rowByText,
  seed,
  signIn,
  test,
} from "./lib";

// The Activity sidebar (STOOP-711): cards, not one row per message. A
// conversation is one card; a thread is one card, with an @ when a reply
// names you, and red without one in a conversation; mentions from one
// person in one channel stack and expand in place; Mark all read clears only the open tab; a muted channel leaves
// no card. Reactions (STOOP-718) lists the reader's reacted-to messages,
// one card each, with no read state. The sections, links and the rail link's rules are
// routes/Activity/cards.test.ts.

const BASE = process.env.STOOP_E2E_BASE_URL ?? "http://localhost:8091";

// A call as the token's account, for what seed() does not make.
async function rpc(proc: string, body: unknown, token: string) {
  const res = await fetch(`${BASE}/stoop.${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const out = await res.json();
  if (!res.ok) throw new Error(`${proc}: ${res.status} ${JSON.stringify(out)}`);
  return out;
}

const send = (
  token: string,
  channelId: string,
  content: string,
  threadRootId = "",
): Promise<{ message: { id: string } }> =>
  rpc(
    "chat.v1.ChatService/SendMessage",
    { channelId, content, threadRootId },
    token,
  );

// A mention as the composer stores it: a token, not the typed text.
const mention = (id: string, handle: string) => `<@u:${id}:${handle}>`;

// The rail's dot: red for something for you, white for an unread thread.
const redDot = (p: Page) => p.locator(".space-pill.activity .pill-alert");
const whiteDot = (p: Page) => p.locator(".space-pill.activity .pill-dot");
const tab = (p: Page, name: string) =>
  p.locator(".activity-tabs").getByRole("tab", { name });
const section = (p: Page, name: string) =>
  p.locator(`.activity-list section[aria-label="${name}"]`);
const cards = (p: Page) => p.locator(".activity-list .activity-card");

test("a DM is one card under Direct messages, read by its button", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const context = await browser.newContext();
  const A = await context.newPage();
  await signIn(A, tokens.ada, "/activity");
  // A second tab of A's, away from Activity, follows the read.
  const other = await context.newPage();
  await signIn(other, tokens.ada);
  const dmsBadge = (p: Page) => p.locator(".space-pill.dms .pill-badge");

  const { directMessage } = await rpc(
    "chat.v1.ChatService/OpenDirectMessage",
    { userIds: [ids.ada] },
    tokens.bea,
  );
  for (const words of ["are you around?", "got a minute?", "it's quick"]) {
    await send(tokens.bea, directMessage.channel.id, words);
  }

  // One card for the conversation, a stack of its three messages.
  const dms = section(A, "Direct messages");
  const stack = dms.locator(".activity-stack");
  await expect(stack, "one card for the conversation").toHaveCount(1);
  const head = stack.locator(".activity-stack-head");
  await expect(head.locator(".activity-line")).toContainText("it's quick");
  await expect(head.locator(".activity-new")).toHaveText("3 new");
  await expect(head.locator(".activity-new")).toHaveClass(/alert/);
  await expect(
    redDot(A),
    "the rail's red dot, in view while Activity is open",
  ).toBeVisible();
  await expect(tab(A, "For you").locator(".text-tab-dot.alert")).toHaveCount(1);
  await expect(dmsBadge(A), "the Messages badge counts them").toHaveText("3");
  await expect(dmsBadge(other)).toHaveText("3");

  // It unfolds to its messages and a link to the conversation.
  await head.click();
  await expect(stack.locator(".activity-stack-item")).toHaveText([
    /it's quick/,
    /got a minute\?/,
    /are you around\?/,
  ]);
  await expect(stack.locator(".activity-stack-place")).toHaveText(
    "Go to direct message",
  );

  // Its section's button reads it, and goes with it.
  await dms.getByRole("button", { name: "Mark direct messages read" }).click();
  await expect(section(A, "Seen").locator(".activity-stack")).toHaveCount(1);
  await expect(section(A, "Direct messages")).toHaveCount(0);
  await expect(
    A.locator(
      ".space-pill.activity .pill-dot, .space-pill.activity .pill-alert",
    ),
  ).toHaveCount(0);
  // Reading the direct messages in Activity reads the conversation too,
  // in every tab.
  await expect(dmsBadge(A), "the Messages badge clears").toHaveCount(0);
  await expect(dmsBadge(other), "in the other tab too").toHaveCount(0);
  // A message after the read is unread again.
  await send(tokens.bea, directMessage.channel.id, "one more thing");
  await expect(dmsBadge(A)).toHaveText("1");
});

test("a thread is one card, with an @ when a reply names you", async ({
  browser,
}) => {
  const { suffix, tokens, ids, channels } = await seed({
    users: ["ada", "bea", "cy"],
  });
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/activity?tab=threads");

  const { message: root } = await send(
    tokens.ada,
    channels.general,
    "who has a ladder?",
  );
  await send(tokens.bea, channels.general, "I do", root.id);
  await send(tokens.cy, channels.general, "me too", root.id);

  // Plain replies: one card, a neutral count, and white dots on the tab
  // and the rail.
  const thread = section(A, "New").locator(".activity-stack");
  await expect(thread, "one card for two replies").toHaveCount(1);
  await expect(thread.locator(".activity-card-title")).toHaveText(
    "who has a ladder?",
  );
  const chip = thread.locator(".activity-new");
  await expect(chip).toHaveText("2 new");
  await expect(chip, "neutral without an @").not.toHaveClass(/alert/);
  const threadsDot = tab(A, "Threads").locator(".text-tab-dot");
  await expect(threadsDot).toHaveCount(1);
  await expect(threadsDot).not.toHaveClass(/alert/);
  await expect(whiteDot(A)).toHaveCount(1);

  // A reply naming her: the @, and red.
  await send(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} come get it`,
    root.id,
  );
  await expect(chip, "@ and the count").toHaveText(/@\s*·\s*3 new/);
  await expect(chip).toHaveClass(/alert/);
  await expect(threadsDot).toHaveClass(/alert/);

  // The mention inside the thread is on the thread's card, not in For you.
  await expect(redDot(A)).toHaveCount(1);
  await expect(
    whiteDot(A),
    "the red dot takes the white one's place",
  ).toHaveCount(0);
  await expect(tab(A, "For you").locator(".text-tab-dot")).toHaveCount(0);
  await tab(A, "For you").click();
  await expect(A).toHaveURL(/\/activity$/);
  await expect(cards(A)).toHaveCount(0);

  // Unfolded, its link moves the timeline to the root and the thread to
  // the side panel; the sidebar stays and lights the card.
  await tab(A, "Threads").click();
  await thread.locator(".activity-stack-head").click();
  await expect(thread.locator(".activity-stack-item")).toHaveCount(3);
  await thread.getByRole("link", { name: "Go to thread" }).click();
  await expect(A).toHaveURL(
    new RegExp(`/activity/s/[^/]+/c/${channels.general}`),
  );
  await expect(A.locator(".side-panel"), "the thread opens").toContainText(
    "come get it",
  );
  await expect(A.locator(".activity-card.open")).toHaveCount(1);
});

// Red, as the conversation's own card is, with no @ when nobody is named.
test("a thread in a DM is its own card under Threads", async ({ browser }) => {
  const { tokens, ids } = await seed();
  const A = await (await browser.newContext()).newPage();
  const { directMessage } = await rpc(
    "chat.v1.ChatService/OpenDirectMessage",
    { userIds: [ids.ada] },
    tokens.bea,
  );
  const dm = directMessage.channel.id;
  const root = await send(tokens.ada, dm, "saturday?");
  await send(tokens.bea, dm, "yes", root.message.id);
  await send(tokens.bea, dm, "hello");
  await signIn(A, tokens.ada, "/activity");

  // For you has the conversation's own message alone, and reading it
  // leaves the thread new.
  await expect(cards(A)).toHaveCount(1);
  await expect(cards(A)).toContainText("hello");
  await cards(A).click();
  await expect(rowByText(A, "hello")).toBeVisible();
  await expect(tab(A, "For you").locator(".text-tab-dot")).toHaveCount(0);
  await expect(tab(A, "Threads").locator(".text-tab-dot.alert")).toHaveCount(1);

  await tab(A, "Threads").click();
  const card = section(A, "New").locator(".activity-card");
  await expect(card.locator(".activity-card-title")).toHaveText("saturday?");
  await expect(card.locator(".activity-place")).toHaveText("Direct message");
  await expect(card.locator(".activity-new.alert")).toHaveText("1 new");
  await card.click();
  await expect(A).toHaveURL(new RegExp(`/activity/dm/${dm}`));
  await expect(A.locator(".side-panel"), "the thread opens").toContainText(
    "yes",
  );
  await expect(tab(A, "Threads").locator(".text-tab-dot")).toHaveCount(0);
});

// A conversation with a thread at its start, read past it, then more
// unread than a window around the root holds, so only a landing at the New
// messages line reads it. The thread has one unread reply, sent to the
// conversation too.
async function threadFarAboveUnread(
  tokens: Record<string, string>,
  channelId: string,
) {
  const { message: root } = await send(tokens.ada, channelId, "saturday?");
  let last = root;
  for (let number = 1; number <= 60; number++) {
    ({ message: last } = await send(tokens.bea, channelId, `read ${number}`));
  }
  await rpc(
    "chat.v1.ChatService/MarkChannelRead",
    { channelId, messageId: last.id },
    tokens.ada,
  );
  for (let number = 1; number <= 60; number++) {
    await send(tokens.bea, channelId, `unread ${number}`);
  }
  await rpc(
    "chat.v1.ChatService/SendMessage",
    {
      channelId,
      content: "yes, at ten",
      threadRootId: root.id,
      alsoSendToChannel: true,
    },
    tokens.bea,
  );
  return { rootId: root.id, markerId: last.id };
}

// The thread is in the side panel, the conversation beside it is at the
// thread's root, and its read marker has not moved.
async function expectLandedAtRoot(
  page: Page,
  rootId: string,
  marker: () => Promise<string>,
  markerId: string,
  { line = false } = {},
) {
  await expect(page.locator(".side-panel"), "the thread opens").toContainText(
    "yes, at ten",
  );
  const root = page.locator(`.channel-view #msg-${rootId}`);
  await expect(root, "the conversation lands at the root").toBeInViewport();
  // Staying there, and unread, needs time to pass.
  await page.waitForTimeout(1500);
  await expect(root).toBeInViewport();
  // Its window holds the New messages line only when the root is near it.
  await expect(page.locator(".channel-view .new-divider")).toHaveCount(
    line ? 1 : 0,
  );
  expect(await marker(), "the conversation stays unread").toBe(markerId);
}

test("a thread card opens a channel at the root and leaves it unread", async ({
  browser,
}) => {
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const { rootId, markerId } = await threadFarAboveUnread(tokens, channelId);
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/activity?tab=threads");
  await focus(A);
  await section(A, "New").locator(".activity-card").click();
  await expectLandedAtRoot(
    A,
    rootId,
    async () => {
      const { channels: list } = await rpc(
        "chat.v1.ChatService/ListChannels",
        { spaceId: space.id },
        tokens.ada,
      );
      return list.find((channel: { id: string }) => channel.id === channelId)
        .lastReadMessageId;
    },
    markerId,
  );
});

test("a reply also sent to a DM opens it at the root and leaves it unread", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const { directMessage } = await rpc(
    "chat.v1.ChatService/OpenDirectMessage",
    { userIds: [ids.ada] },
    tokens.bea,
  );
  const channelId = directMessage.channel.id;
  const { rootId, markerId } = await threadFarAboveUnread(tokens, channelId);
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/activity");
  await focus(A);
  const stack = section(A, "Direct messages").locator(".activity-stack");
  await stack.locator(".activity-stack-head").click();
  await stack
    .locator(".activity-stack-item", { hasText: "yes, at ten" })
    .click();
  await expectLandedAtRoot(
    A,
    rootId,
    async () => {
      const { directMessages } = await rpc(
        "chat.v1.ChatService/ListDirectMessages",
        {},
        tokens.ada,
      );
      return directMessages.find(
        (dm: { channel: { id: string } }) => dm.channel.id === channelId,
      ).channel.lastReadMessageId;
    },
    markerId,
  );
});

test("on a phone, Back from a card's thread shows the channel at the root", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  const { rootId } = await threadFarAboveUnread(tokens, channels.general);
  const A = await (
    await browser.newContext({
      viewport: { width: 390, height: 800 },
      isMobile: true,
      hasTouch: true,
    })
  ).newPage();
  await signIn(A, tokens.ada, "/activity?tab=threads");
  await A.locator(".menu-button").tap();
  await section(A, "New").locator(".activity-card").tap();
  await expect(A.locator(".side-panel")).toContainText("yes, at ten");
  // The entry the panel adds is what Back takes off.
  await A.waitForFunction(() => window.history.state?.stoopSidePanel);
  await A.goBack();
  await expect(A.locator(".side-panel"), "Back closes it").toHaveCount(0);
  await expect(A).toHaveURL(new RegExp(`/c/${channels.general}`));
  await expect(
    A.locator(`.channel-view #msg-${rootId}`),
    "the channel is at the root",
  ).toBeInViewport();
});

// The root and the unread messages in one page, so the page that lands on
// the root passes the marker: only the thread's link keeps it from being
// read (docs/architecture/web.md, When a channel is read).
for (const turn of ["closes the panel", "scrolls the channel"]) {
  test(`a channel beside a card's thread is read once the reader ${turn}`, async ({
    browser,
  }) => {
    const { tokens, space, channels } = await seed();
    const channelId = channels.general;
    const { message: root } = await send(tokens.ada, channelId, "saturday?");
    await rpc(
      "chat.v1.ChatService/MarkChannelRead",
      { channelId, messageId: root.id },
      tokens.ada,
    );
    let newest = root;
    for (let number = 1; number <= 30; number++) {
      ({ message: newest } = await send(
        tokens.bea,
        channelId,
        `unread ${number}`,
      ));
    }
    await send(tokens.bea, channelId, "yes, at ten", root.id);
    const channel = async () => {
      const { channels: list } = await rpc(
        "chat.v1.ChatService/ListChannels",
        { spaceId: space.id },
        tokens.ada,
      );
      return list.find((one: { id: string }) => one.id === channelId);
    };
    const page = await (await browser.newContext()).newPage();
    await signIn(page, tokens.ada, "/activity?tab=threads");
    await focus(page);
    await section(page, "New").locator(".activity-card").click();
    await expectLandedAtRoot(
      page,
      root.id,
      async () => (await channel()).lastReadMessageId,
      root.id,
      { line: true },
    );
    // The thread is read as ever.
    await expect(tab(page, "Threads").locator(".text-tab-dot")).toHaveCount(0);

    // Nor is one that lands meanwhile.
    await send(tokens.bea, channelId, "one more");
    await page.waitForTimeout(1000);
    expect((await channel()).lastReadMessageId, "still unread").toBe(root.id);

    if (turn === "closes the panel") {
      await page
        .locator(".side-panel")
        .getByRole("button", { name: "Close" })
        .click();
    } else {
      await page.locator(".channel-view .message-list").hover();
      await page.mouse.wheel(0, 100);
      await expect(page.locator(".side-panel")).toBeVisible();
    }
    // The usual rule from here: all there was on opening is read, and the
    // one that landed out of view waits for the bottom.
    await expect
      .poll(async () => (await channel()).lastReadMessageId)
      .toBe(newest.id);
  });
}

// The root far above the newest message, so the window stops short of it
// and what the reader does replaces the window with the newest page: from
// then what lands at the bottom is read as it lands.
const turns: Record<string, (page: Page) => Promise<void>> = {
  "posts in it": async (page) => {
    await page.locator(`.channel-view ${COMPOSER}`).click();
    await page.keyboard.type("on my way");
    await page.keyboard.press("Enter");
    await expect(rowByText(page, "on my way")).toBeInViewport();
  },
  "posts a poll in it": async (page) => {
    await moreAction(page, "Create a poll");
    const form = page.getByRole("dialog", { name: "Create a poll" });
    await form.getByRole("textbox", { name: "Question" }).fill("What day?");
    await form.getByRole("textbox", { name: "Option 1" }).fill("Friday");
    await form.getByRole("textbox", { name: "Option 2" }).fill("Sunday");
    await form.getByRole("button", { name: "Post poll" }).click();
    await expect(
      page.locator(".poll-row", { hasText: "What day?" }),
    ).toBeInViewport();
  },
  "jumps to the latest": async (page) => {
    await page.locator(".channel-view .jump-latest").click();
    await expect(rowByText(page, "unread 60")).toBeInViewport();
  },
};
for (const [name, turn] of Object.entries(turns)) {
  test(`a channel beside a far thread is read once the reader ${name}`, async ({
    browser,
  }) => {
    const { tokens, space, channels } = await seed();
    const channelId = channels.general;
    const { rootId, markerId } = await threadFarAboveUnread(tokens, channelId);
    const marker = async () => {
      const { channels: list } = await rpc(
        "chat.v1.ChatService/ListChannels",
        { spaceId: space.id },
        tokens.ada,
      );
      return list.find((one: { id: string }) => one.id === channelId)
        .lastReadMessageId;
    };
    const page = await (await browser.newContext()).newPage();
    await signIn(page, tokens.ada, "/activity?tab=threads");
    await focus(page);
    await section(page, "New").locator(".activity-card").click();
    await expectLandedAtRoot(page, rootId, marker, markerId);

    await turn(page);
    const { message: late } = await send(tokens.bea, channelId, "one more");
    await expect(rowByText(page, "one more")).toBeInViewport();
    await expect.poll(marker, "read as it lands").toBe(late.id);
  });
}

test("on a phone, leaving from a card's thread leaves its channel unread", async ({
  browser,
}) => {
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const { message: root } = await send(tokens.ada, channelId, "saturday?");
  await rpc(
    "chat.v1.ChatService/MarkChannelRead",
    { channelId, messageId: root.id },
    tokens.ada,
  );
  await send(tokens.bea, channelId, "unread");
  await send(
    tokens.bea,
    channelId,
    `ask in <#${channels.random}:random>`,
    root.id,
  );
  const page = await (
    await browser.newContext({
      viewport: { width: 390, height: 800 },
      isMobile: true,
      hasTouch: true,
    })
  ).newPage();
  await signIn(page, tokens.ada, "/activity?tab=threads");
  await page.locator(".menu-button").tap();
  await section(page, "New").locator(".activity-card").tap();
  await page.locator(".side-panel").getByRole("link", { name: "random" }).tap();
  await expect(page).toHaveURL(new RegExp(`/c/${channels.random}$`));
  await expect(page.locator(".side-panel")).toHaveCount(0);
  // Staying unread needs time to pass.
  await page.waitForTimeout(1000);
  const { channels: list } = await rpc(
    "chat.v1.ChatService/ListChannels",
    { spaceId: space.id },
    tokens.ada,
  );
  expect(
    list.find((one: { id: string }) => one.id === channelId).lastReadMessageId,
  ).toBe(root.id);
});

// The channel's list is at the bottom of what it holds, where one that
// lands would be read, counted or not and announced as seen.
test("a DM that lands beside a linked thread counts as unread", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const { directMessage } = await rpc(
    "chat.v1.ChatService/OpenDirectMessage",
    { userIds: [ids.ada] },
    tokens.bea,
  );
  const channelId = directMessage.channel.id;
  const { message: root } = await send(tokens.ada, channelId, "saturday?");
  await send(tokens.bea, channelId, "yes, at ten", root.id);
  const page = await (await browser.newContext()).newPage();
  await signIn(page, tokens.ada, "/activity?tab=threads");
  await focus(page);
  await section(page, "New").locator(".activity-card").click();
  await expect(page.locator(".side-panel")).toContainText("yes, at ten");
  await expect(rowByText(page, "saturday?").first()).toBeVisible();

  await send(tokens.bea, channelId, "one more");
  const badge = page.locator(".space-pill.dms .pill-badge");
  await expect(badge).toHaveText("1");
  // Staying unread needs time to pass.
  await page.waitForTimeout(1000);
  await expect(badge).toHaveText("1");
  await page
    .locator(".side-panel")
    .getByRole("button", { name: "Close" })
    .click();
  await expect(badge).toHaveCount(0);
});

// The line under the root agrees with the card (STOOP-725): its count
// turns into the card's red "@ · N new" when a reply names you, live and
// from the server, and says so to a screen reader.
test("a thread's line is at you when its card is", async ({ browser }) => {
  const { suffix, tokens, ids, channels } = await seed({
    channels: ["general"],
  });
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await A.locator(".channel-view .composer .rich-editor-content").waitFor();
  const { message: root } = await send(
    tokens.ada,
    channels.general,
    "who has a ladder?",
  );
  await send(tokens.bea, channels.general, "I do", root.id);

  const line = A.locator(".channel-view .thread-summary");
  const count = line.locator(".thread-new");
  await expect(count, "a plain reply").toHaveText(/1 new/i);
  await expect(count, "is not at her").not.toHaveClass(/alert/);
  await expect(line).toHaveAttribute(
    "aria-label",
    "1 reply, 1 new, open the thread",
  );

  await send(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} come get it`,
    root.id,
  );
  for (const how of ["live", "from the server"]) {
    if (how === "from the server") await reload(A);
    await expect(count, `@ and the count, ${how}`).toHaveText(/@\s*·\s*2 new/);
    await expect(count, `red, ${how}`).toHaveClass(/alert/);
    await expect(line).toHaveAttribute(
      "aria-label",
      "2 replies, 2 new, mentions you, open the thread",
    );
  }
});

test("two mentions from one person stack and expand", async ({ browser }) => {
  const { suffix, tokens, ids, channels } = await seed();
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/activity");

  const me = mention(ids.ada, `ada${suffix}`);
  await send(tokens.bea, channels.general, `${me} first question`);
  await send(tokens.bea, channels.general, `${me} second question`);

  const stack = section(A, "Mentions and replies").locator(".activity-stack");
  await expect(stack, "one stack for both").toHaveCount(1);
  const head = stack.locator(".activity-stack-head");
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(head.locator(".activity-new")).toHaveText("2");
  await expect(head.locator(".activity-new"), "red while new").toHaveClass(
    /alert/,
  );
  await expect(head.locator(".activity-line")).toContainText("second question");
  await expect(redDot(A)).toHaveCount(1);

  await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  const items = stack.locator(".activity-stack-item");
  await expect(items, "both, newest first").toHaveText([
    /second question/,
    /first question/,
  ]);
  await expect(stack.locator(".activity-stack-place")).toHaveText(
    "Go to channel",
  );

  // An item opens the channel at its message, with the sidebar beside it.
  await items.first().click();
  await expect(A).toHaveURL(
    new RegExp(`/activity/s/[^/]+/c/${channels.general}`),
  );
  await expect(
    rowByText(A, "second question"),
    "the channel lands on it",
  ).toBeVisible();
  await expect(A.locator(".activity-sidebar")).toBeVisible();
  // The newest item read the stack: it moves to Seen, still open.
  await expect(section(A, "Seen").locator(".activity-stack")).toHaveCount(1);
  await expect(
    section(A, "Seen").locator(".activity-stack-head"),
    "the stack stays open across the move",
  ).toHaveAttribute("aria-expanded", "true");
  await expect(
    A.locator(
      ".space-pill.activity .pill-dot, .space-pill.activity .pill-alert",
    ),
  ).toHaveCount(0);
});

test("Mark all read clears only the open tab", async ({ browser }) => {
  const { suffix, tokens, ids, channels } = await seed();
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/activity");

  await send(
    tokens.bea,
    channels.random,
    `${mention(ids.ada, `ada${suffix}`)} in random`,
  );
  const { message: root } = await send(
    tokens.ada,
    channels.general,
    "lunch plans?",
  );
  await send(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} tacos`,
    root.id,
  );
  await expect(redDot(A)).toHaveCount(1);
  await expect(tab(A, "For you").locator(".text-tab-dot.alert")).toHaveCount(1);
  await expect(tab(A, "Threads").locator(".text-tab-dot.alert")).toHaveCount(1);

  await tab(A, "Threads").click();
  await expect(A).toHaveURL(/tab=threads/);
  await A.getByRole("button", { name: "Mark all read" }).click();
  await expect(section(A, "Seen").locator(".activity-card")).toHaveCount(1);
  await expect(
    A.locator(".activity-caught-up"),
    "nothing new left in the tab",
  ).toHaveText("You're all caught up!");
  await expect(section(A, "New")).toHaveCount(0);
  await expect(tab(A, "Threads").locator(".text-tab-dot")).toHaveCount(0);
  await expect(redDot(A), "For you's mention still counts").toHaveCount(1);

  await tab(A, "For you").click();
  await expect(
    section(A, "Mentions and replies").locator(".activity-card"),
    "For you is untouched",
  ).toHaveCount(1);
});

test("a muted channel leaves no card", async ({ browser }) => {
  const { suffix, tokens, ids, channels } = await seed();
  await rpc(
    "chat.v1.ChatService/SetChannelMuted",
    { channelId: channels.random, muted: true },
    tokens.ada,
  );
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/activity");

  const me = mention(ids.ada, `ada${suffix}`);
  await send(tokens.bea, channels.random, `${me} in the muted one`);
  // One that does show, sent after, so its arrival says the muted one's
  // would have shown by now.
  await send(tokens.bea, channels.general, `${me} in general`);
  await expect(
    section(A, "Mentions and replies").locator(".activity-card"),
    "only the unmuted channel's",
  ).toHaveText([/in general/]);
  await expect(A.locator(".activity-list")).not.toContainText(
    "in the muted one",
  );
  await expect(redDot(A)).toHaveCount(1);
});

test("opening Activity keeps the place in the channel open", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  for (let n = 1; n <= 60; n++) {
    await send(tokens.bea, channels.general, `line ${n}`);
  }
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await channelLink(A, "general").click();
  // It opens on the unread line; read to the newest first, so the
  // channel alone would open at the bottom again.
  await A.getByRole("button", { name: /Jump to latest/ }).click();
  await expect(rowByText(A, "line 60")).toBeInViewport();

  // Read back a way, then open Activity from the rail.
  const list = A.locator(".channel-view .message-list");
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight / 3;
  });
  // The rows there are drawn a frame after the scroll.
  const atMiddle = () =>
    list.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const y = box.top + box.height / 2;
      const row = [...el.querySelectorAll<HTMLElement>('[id^="msg-"]')].find(
        (r) => {
          const rect = r.getBoundingClientRect();
          return rect.top <= y && rect.bottom > y;
        },
      );
      return row?.id ?? "";
    });
  await expect
    .poll(atMiddle, { message: "a row sits at the middle" })
    .not.toBe("");
  const middle = await atMiddle();
  // Note any row that flashes from here on.
  await A.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __flashed: string[] }).__flashed = seen;
    new MutationObserver((changes) => {
      for (const c of changes) {
        const el = c.target as HTMLElement;
        if (el.classList?.contains("flash")) seen.push(el.id);
      }
    }).observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
  });
  await A.locator(".space-pill.activity").click();
  await expect(A).toHaveURL(
    new RegExp(`/activity/s/[^/]+/c/${channels.general}`),
  );
  await expect(A.locator(".activity-sidebar")).toBeVisible();
  await expect(
    A.locator(`.channel-view #${middle}`),
    "the message read is still in view",
  ).toBeInViewport();
  // A place kept, not a link followed: nothing flashed.
  expect(
    await A.evaluate(
      () => (window as unknown as { __flashed: string[] }).__flashed,
    ),
  ).toEqual([]);
});

test("a long list scrolls under the heading and tabs", async ({ browser }) => {
  const { tokens, channels } = await seed();
  // Twenty-five threads with a reply each: twenty-five cards.
  for (let n = 1; n <= 25; n++) {
    const { message: root } = await send(
      tokens.ada,
      channels.general,
      `topic ${n}`,
    );
    await send(tokens.bea, channels.general, `reply ${n}`, root.id);
  }
  const A = await (
    await browser.newContext({ viewport: { width: 1280, height: 700 } })
  ).newPage();
  await signIn(A, tokens.ada, "/activity?tab=threads");
  const all = section(A, "New").locator(".activity-card");
  await expect(all).toHaveCount(25);

  // The last is below the fold; scrolling the list brings it in, and the
  // heading and tabs stay where they were.
  const last = all.last();
  await expect(last).not.toBeInViewport();
  await A.locator(".activity-list").hover();
  await A.mouse.wheel(0, 5000);
  await expect(last).toBeInViewport();
  await expect(
    A.getByRole("button", { name: "Mark all read" }),
  ).toBeInViewport();
  await expect(tab(A, "Threads")).toBeInViewport();
});

const react = (token: string, messageId: string, emoji: string) =>
  rpc("chat.v1.ChatService/ToggleReaction", { messageId, emoji }, token);

test("Reactions lists your reacted-to messages and opens them", async ({
  browser,
}) => {
  const { tokens, channels } = await seed({
    users: ["ada", "bea", "cid", "dan"],
  });
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/activity?tab=reactions");
  await expect(tab(A, "Reactions")).toHaveAttribute("aria-selected", "true");
  await expect(A.locator(".activity-caught-up")).toHaveText(
    "No reactions to your messages in the last 30 days.",
  );
  await expect(
    A.getByRole("button", { name: "Mark all read" }),
    "nothing to mark",
  ).toHaveCount(0);

  const words =
    "I'll order pizza for Friday at seven, and if anyone has a preference for toppings or needs something without cheese, say so here before Thursday night so I can get it all in one go.";
  const { message: pizza } = await send(tokens.ada, channels.general, words);
  const { message: root } = await send(tokens.bea, channels.general, "chairs?");
  const { message: reply } = await send(
    tokens.ada,
    channels.general,
    "I have four folding ones",
    root.id,
  );
  const emoji = ["👍", "🎉", "😂", "❤️", "👀", "🙌", "🔥", "✅"];
  for (const e of emoji) await react(tokens.bea, pizza.id, e);
  await react(tokens.cid, pizza.id, "👍");
  await react(tokens.dan, pizza.id, "👍");
  await react(tokens.cid, reply.id, "🙌");

  // No live updates: the list is fetched again as the tab opens.
  await tab(A, "For you").click();
  await tab(A, "Reactions").click();
  await expect(A).toHaveURL(/tab=reactions/);
  const cards = A.locator(".activity-list .activity-reaction");
  await expect(
    cards,
    "one card per message, newest reaction first",
  ).toHaveCount(2);
  await expect(cards.nth(0).locator(".activity-reaction-quote")).toHaveText(
    "I have four folding ones",
  );
  await expect(cards.nth(0).locator(".activity-card-title")).toHaveText(/^cid/);
  // The window taking focus while the page stayed in view fetches it too.
  await react(tokens.dan, reply.id, "🙌");
  await A.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(cards.nth(0).locator(".activity-card-title")).toHaveText(
    /^dan\d+ and cid\d+$/,
  );
  const busy = cards.nth(1);
  await expect(busy.locator(".activity-card-title")).toHaveText(
    /^dan\d+, cid\d+ and bea\d+$/,
  );
  await expect(busy.locator(".activity-place")).toContainText("general");
  await expect(
    busy.locator(".activity-reaction-chip"),
    "the most used first, ties newest first; six, then the kinds left",
  ).toHaveText(["👍3", "✅1", "🔥1", "🙌1", "👀1", "❤️1", "+2"]);
  // The server's excerpt of it, cut short with an ellipsis.
  await expect(busy.locator(".activity-reaction-quote")).toHaveText(
    /^I'll order pizza for Friday at seven, .*…$/,
  );
  await expect(tab(A, "Reactions").locator(".text-tab-dot")).toHaveCount(0);

  // A card opens at the message, as a mention does, the sidebar beside it.
  await busy.click();
  await expect(A).toHaveURL(
    new RegExp(`/activity/s/[^/]+/c/${channels.general}.*tab=reactions`),
  );
  await expect(rowByText(A, "toppings")).toBeVisible();
  await expect(A.locator(".activity-sidebar")).toBeVisible();
  await expect(busy).toHaveClass(/\bopen\b/);

  // A reply opens its thread in the side panel.
  await cards.nth(0).click();
  await expect(A.locator(".side-panel"), "the thread opens").toContainText(
    "I have four folding ones",
  );
  await expect(A.locator(".activity-reaction.open")).toHaveCount(1);
  await expect(cards.nth(0)).toHaveClass(/\bopen\b/);
});

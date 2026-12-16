import type { Page } from "@playwright/test";
import { channelLink, expect, rowByText, seed, signIn, test } from "./lib";

// The Activity sidebar (STOOP-711): cards, not one row per message. A DM
// is not in Activity; a thread is one card, with an @ when a reply names
// you; mentions from one person in one channel stack and expand in
// place; Mark all read clears only the open tab; a muted channel leaves
// no card. The sections, links and the rail link's rules are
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

const badge = (p: Page) => p.locator(".space-pill.activity .pill-badge");
const tab = (p: Page, name: string) =>
  p.locator(".activity-tabs").getByRole("tab", { name });
const section = (p: Page, name: string) =>
  p.locator(`.activity-list section[aria-label="${name}"]`);
const cards = (p: Page) => p.locator(".activity-list .activity-card");

test("a DM makes no Activity card and no count", async ({ browser }) => {
  const { suffix, tokens, ids, channels } = await seed();
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/activity");

  const { directMessage } = await rpc(
    "chat.v1.ChatService/OpenDirectMessage",
    { userIds: [ids.ada] },
    tokens.bea,
  );
  for (const words of ["are you around?", "got a minute?", "it's quick"]) {
    await send(tokens.bea, directMessage.channel.id, words);
  }
  // Something that does make a card, sent after, so its arrival says
  // the DM's would have shown by now.
  await send(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} after the DM`,
  );
  await expect(
    section(A, "Mentions and replies").locator(".activity-card"),
    "the mention arrives",
  ).toHaveCount(1);
  await expect(cards(A), "and nothing for the DM").toHaveCount(1);
  await expect(section(A, "Direct messages")).toHaveCount(0);
  await expect(badge(A), "the rail counts the one mention").toHaveText("1");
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

  // Plain replies: one card, a neutral count, and a dot (nothing to
  // count) on the tab and the rail.
  const thread = section(A, "New").locator(".activity-card");
  await expect(thread, "one card for two replies").toHaveCount(1);
  await expect(thread.locator(".activity-card-title")).toHaveText(
    "who has a ladder?",
  );
  const chip = thread.locator(".activity-new");
  await expect(chip).toHaveText("2 new");
  await expect(chip, "neutral without an @").not.toHaveClass(/at-you/);
  await expect(tab(A, "Threads").locator(".activity-tab-dot")).toHaveCount(1);
  await expect(tab(A, "Threads").locator(".channel-badge")).toHaveCount(0);
  await expect(A.locator(".space-pill.activity .pill-dot")).toHaveCount(1);
  await expect(badge(A)).toHaveCount(0);

  // A reply naming her: the @, red, and numbers instead of dots.
  await send(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} come get it`,
    root.id,
  );
  await expect(chip, "@ and the count").toHaveText(/@\s*·\s*3 new/);
  await expect(chip).toHaveClass(/at-you/);
  await expect(tab(A, "Threads"), "the tab counts the mention").toContainText(
    "1",
  );
  await expect(tab(A, "Threads").locator(".activity-tab-dot")).toHaveCount(0);

  // The mention inside the thread is on the thread's card, not in For you.
  await expect(badge(A), "the rail counts the mention").toHaveText("1");
  await expect(A.locator(".space-pill.activity .pill-dot")).toHaveCount(0);
  await tab(A, "For you").click();
  await expect(A).toHaveURL(/\/activity$/);
  await expect(cards(A)).toHaveCount(0);

  // Opening it moves the timeline to the root and the thread to the side
  // panel; the sidebar stays and lights the card.
  await tab(A, "Threads").click();
  await thread.click();
  await expect(A).toHaveURL(
    new RegExp(`/activity/s/[^/]+/c/${channels.general}`),
  );
  await expect(A.locator(".side-panel"), "the thread opens").toContainText(
    "come get it",
  );
  await expect(A.locator(".activity-card.open")).toHaveCount(1);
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
  await expect(head.locator(".activity-stack-chip")).toHaveText("2");
  await expect(head.locator(".activity-line")).toContainText("second question");
  await expect(badge(A), "the rail counts both mentions").toHaveText("2");

  await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  const items = stack.locator(".activity-stack-item");
  await expect(items, "both, newest first").toHaveText([
    /second question/,
    /first question/,
  ]);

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
  // The newest item read the stack: it moves to Seen.
  await expect(section(A, "Seen").locator(".activity-stack")).toHaveCount(1);
  await expect(badge(A)).toHaveCount(0);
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
  await expect(badge(A), "one unread in each tab").toHaveText("2");
  await expect(tab(A, "For you")).toContainText("1");
  await expect(tab(A, "Threads")).toContainText("1");

  await tab(A, "Threads").click();
  await expect(A).toHaveURL(/tab=threads/);
  await A.getByRole("button", { name: "Mark all read" }).click();
  await expect(section(A, "Seen").locator(".activity-card")).toHaveCount(1);
  await expect(
    A.locator(".activity-caught-up"),
    "nothing new left in the tab",
  ).toHaveText("You're all caught up!");
  await expect(section(A, "New")).toHaveCount(0);
  await expect(badge(A), "For you's mention still counts").toHaveText("1");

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
  await expect(badge(A)).toHaveText("1");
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

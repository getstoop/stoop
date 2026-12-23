import type { Browser, Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  channelLink,
  expect,
  focus,
  gotoShared,
  pastGate,
  reload,
  rowByText,
  seed,
  signIn,
  test,
} from "./lib";

// A thread opens at the "New messages" line, above the first reply new to
// the reader, as a channel does (open-at-new.spec.ts), also when that lies
// further back than the newest page. A thread never read has it above its
// first reply, one with nothing unread opens at the newest, and one opened
// on a reply lands there, with the line drawn too.
const VIEWPORT = { width: 1300, height: 700 };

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

// `count` replies, two lines each so a few overflow the panel; their ids,
// oldest first.
async function reply(
  token: string,
  channelId: string,
  rootId: string,
  count: number,
) {
  const ids: string[] = [];
  for (let number = 1; number <= count; number++) {
    const { message } = await rpc(token, "SendMessage", {
      channelId,
      threadRootId: rootId,
      content: `reply ${number}\nand a second line`,
    });
    ids.push(message.id);
  }
  return ids;
}

// Bea's message in #general with `count` replies by Ada, read by Bea up to
// the reply numbered `read` (0: never read), and Bea's page on the channel.
async function setup(
  browser: Browser,
  {
    count,
    read,
    path,
    after = 0,
  }: { count: number; read: number; path?: string; after?: number },
) {
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const { message: root } = await rpc(tokens.bea, "SendMessage", {
    channelId,
    content: "who has a ladder?",
  });
  const ids = await reply(tokens.ada, channelId, root.id, count);
  if (read > 0)
    await rpc(tokens.bea, "MarkThreadRead", {
      messageId: root.id,
      replyId: ids[read - 1],
    });
  // Later messages, read, so that the root is older than the channel's page.
  for (let number = 1; number <= after; number++)
    await rpc(tokens.ada, "SendMessage", {
      channelId,
      content: `later ${number}`,
    });
  if (after > 0) await rpc(tokens.bea, "MarkChannelRead", { channelId });
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await signIn(page, tokens.bea);
  await gotoShared(page, path ?? `/s/${space.id}/c/${channelId}`);
  await pastGate(page);
  await focus(page);
  const more = (added: number) => reply(tokens.ada, channelId, root.id, added);
  return { page, ids, more, tokens, space, channels, rootId: root.id };
}

const panel = (page: Page) => page.locator(".side-panel");
const summary = (page: Page) => page.locator(".channel-view .thread-summary");
const line = (page: Page) => panel(page).locator(".new-divider");

// The line is wholly on screen with this reply under it, and stays so
// once the thread is read, or while it stays `unread`: its count.
async function expectLineAbove(page: Page, below: string, unread?: string) {
  const where = () =>
    page.evaluate(() => {
      const list = document.querySelector(".side-panel .message-list");
      const divider = list?.querySelector(".new-divider");
      if (!list || !divider) return null;
      const at = divider.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      return {
        below: divider.nextElementSibling?.id,
        inView: at.top >= box.top && at.bottom <= box.bottom,
      };
    });
  const there = { below: `thread-msg-${below}`, inView: true };
  await expect
    .poll(where, { message: "the line is in view above the first new reply" })
    .toEqual(there);
  const count = summary(page).locator(".thread-new");
  if (unread)
    await expect(count, "opening it reads nothing").toHaveText(unread);
  else await expect(count, "opening the thread reads it").toHaveCount(0);
  expect(await where(), "and the line stays").toEqual(there);
}

// The panel landed on this reply, which flashes.
async function expectFlash(page: Page, id: string) {
  const row = page.locator(`#thread-msg-${id}`);
  await expect(row).toHaveClass(/flash/);
  await expect(row).toBeInViewport();
}

async function expectAtBottom(page: Page, newest: string) {
  await expect(page.locator(`#thread-msg-${newest}`)).toBeInViewport();
  await expect(line(page)).toHaveCount(0);
}

test("a few new replies open at the new line, again on a later opening", async ({
  browser,
}) => {
  const { page, ids, more } = await setup(browser, { count: 40, read: 25 });
  await expect(summary(page).locator(".thread-new")).toHaveText(/15 new/i);
  await summary(page).click();
  await expectLineAbove(page, ids[25]);

  // Read now: opened again there is no line, and the newest shows.
  await panel(page).locator(".side-panel-close").click();
  await expect(panel(page)).toHaveCount(0);
  await summary(page).click();
  await expectAtBottom(page, ids[39]);
  await panel(page).locator(".side-panel-close").click();
  await expect(panel(page)).toHaveCount(0);

  // Replies while it is closed: the line is above the first of them.
  const later = await more(12);
  await expect(summary(page).locator(".thread-new")).toHaveText(/12 new/i);
  await summary(page).click();
  await expectLineAbove(page, later[0]);
});

// The root is fetched on its own while its channel's log isn't held; an
// earlier opening's copy has the marker as it was then.
test("a thread opened again away from its channel uses the marker of now", async ({
  browser,
}) => {
  const { page, ids, more, space, channels, rootId } = await setup(browser, {
    count: 40,
    read: 40,
  });
  await summary(page).click();
  await expectAtBottom(page, ids[39]);
  await channelLink(page, "random").click();
  await expect(page.locator(".channel-title")).toHaveText("random");
  // The panel survives a reload, with #random beside it: the root is
  // fetched, all read.
  await reload(page);
  await focus(page);
  await expectAtBottom(page, ids[39]);
  await panel(page).locator(".side-panel-close").click();
  await expect(panel(page)).toHaveCount(0);

  const later = await more(12);
  // The thread's own link, followed inside the app: no reload.
  await page.evaluate(
    (path) => window.history.pushState({}, "", path),
    `/s/${space.id}/c/${channels.general}?t=${rootId}`,
  );
  await expect(page.locator(".channel-title")).toHaveText("general");
  await expectLineAbove(page, later[0]);
});

// An edit of a message older than the channel's page brings the root by an
// event, which says nothing of what the reader has read.
test("a root an event brought opens at the new line", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, ids, tokens, space, channels, rootId } = await setup(browser, {
    count: 40,
    read: 25,
    after: 90,
  });
  await expect(rowByText(page, "later 90")).toBeVisible();
  await rpc(tokens.bea, "EditMessage", {
    messageId: rootId,
    content: "who has a long ladder?",
  });
  // Sent after the edit, so the edit has landed once this shows.
  await rpc(tokens.ada, "SendMessage", {
    channelId: channels.general,
    content: "after the edit",
  });
  await expect(rowByText(page, "after the edit")).toBeVisible();
  await page.evaluate(
    (path) => window.history.pushState({}, "", path),
    `/s/${space.id}/c/${channels.general}?t=${rootId}`,
  );
  await expectLineAbove(page, ids[25]);
});

test("more new replies than a page open at the first of them", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, ids } = await setup(browser, { count: 110, read: 30 });
  await summary(page).click();
  await expectLineAbove(page, ids[30]);
  const pill = panel(page).locator(".jump-latest");
  await expect(pill).toHaveText("Jump to latest ↓");
  await pill.click();
  await expect(page.locator(`#thread-msg-${ids[109]}`)).toBeInViewport();
});

test("a thread never read opens above its first reply", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, ids, more } = await setup(browser, { count: 70, read: 0 });
  await summary(page).click();
  // A page short of the newest reply reads nothing of a thread never read
  // (thread-reads.spec.ts).
  await expectLineAbove(page, ids[0], "70 new");
  await expect(
    panel(page).locator(".message-list-head"),
    "under the root, with nothing older to load",
  ).toContainText("who has a ladder?");

  // Right under the root, the line and the reply count are one divider,
  // which counts on.
  await expect(line(page)).toHaveText("70 replies · New messages");
  await expect(panel(page).locator(".day-divider")).toHaveCount(0);
  await more(1);
  await expect(line(page)).toHaveText("71 replies · New messages");
  await expect(panel(page).locator(".day-divider")).toHaveCount(0);
});

test("a thread with nothing unread opens at the newest reply", async ({
  browser,
}) => {
  const { page, ids } = await setup(browser, { count: 60, read: 60 });
  await summary(page).click();
  await expectAtBottom(page, ids[59]);
});

test("an Activity card lands on its reply, under the new line", async ({
  browser,
}) => {
  const { page, ids } = await setup(browser, {
    count: 40,
    read: 25,
    path: "/activity?tab=threads",
  });
  const card = page.locator(".activity-list .activity-stack");
  await card.locator(".activity-stack-head").click();
  await card.getByRole("link", { name: "Go to thread" }).click();
  await expectFlash(page, ids[25]);
  await expectLineAbove(page, ids[25]);
});

// The jump target wins the landing: a reply further down than the line, on
// the same window and on one that starts past the marker, where the line is
// above the first reply loaded until older ones are, as in a channel.
test("a link to a reply lands on it, wherever the line is", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, ids, space, channels, rootId } = await setup(browser, {
    count: 110,
    read: 30,
  });
  const at = `/s/${space.id}/c/${channels.general}?t=${rootId}&m=`;
  await page.evaluate(
    (path) => window.history.pushState({}, "", path),
    `${at}${ids[90]}`,
  );
  await expectFlash(page, ids[90]);
  await expect(line(page), "the line is far above").not.toBeInViewport();
  // The page around it starts at reply 65: scrolled to its top, older
  // pages load until the line is above the first new reply.
  const list = panel(page).locator(".message-list");
  await expect
    .poll(
      async () => {
        await list.evaluate((element) => {
          element.scrollTop -= 400;
        });
        return line(page).evaluateAll(
          (found) => found[0]?.nextElementSibling?.id,
        );
      },
      { message: "the line reaches the first new reply", timeout: 20_000 },
    )
    .toBe(`thread-msg-${ids[30]}`);
});

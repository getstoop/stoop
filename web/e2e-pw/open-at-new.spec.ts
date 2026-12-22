import type { Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  channelLink,
  expect,
  focus,
  gotoShared,
  pastGate,
  rowByText,
  seed,
  signIn,
  test,
} from "./lib";

// A channel opens at the "New messages" line, with the last message read
// above it and the first unread one under it, also when that lies further
// back than the newest page: the view opens on the page around the read
// marker instead (api/channelLogOpening.ts), without drawing the newest
// page first.
const READ = 30;
const UNREAD = 120;
const VIEWPORT = { width: 1100, height: 700 };

declare global {
  interface Window {
    __oldest?: string[];
  }
}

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

// Ada posts `count` messages; their ids, oldest first.
async function post(token: string, channelId: string, count: number) {
  const ids: string[] = [];
  for (let number = 1; number <= count; number++) {
    const { message } = await rpc(token, "SendMessage", {
      channelId,
      content: `message ${number}`,
    });
    ids.push(message.id);
  }
  return ids;
}

// Every window the timeline draws, by its oldest message, from the first.
const recordWindows = (page: Page) =>
  page.addInitScript(() => {
    const seen: string[] = [];
    window.__oldest = seen;
    new MutationObserver(() => {
      const list = document.querySelector(".channel-view .message-list");
      const oldest = list?.getAttribute("data-oldest");
      if (oldest && seen[seen.length - 1] !== oldest) seen.push(oldest);
    }).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-oldest"],
    });
  });

// The line is wholly on screen between these two rows.
async function expectLineBetween(page: Page, above: string, below: string) {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const list = document.querySelector(".channel-view .message-list");
          const line = list?.querySelector(".new-divider");
          if (!list || !line) return null;
          const at = line.getBoundingClientRect();
          const box = list.getBoundingClientRect();
          return {
            above: line.previousElementSibling?.id,
            below: line.nextElementSibling?.id,
            inView: at.top >= box.top && at.bottom <= box.bottom,
          };
        }),
      { message: "the line is in view, between the read and the unread" },
    )
    .toEqual({ above: `msg-${above}`, below: `msg-${below}`, inView: true });
}

test("a channel with more unread than one page opens at the new line", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const ids = await post(tokens.ada, channelId, READ + UNREAD);
  await rpc(tokens.bea, "MarkChannelRead", {
    channelId,
    messageId: ids[READ - 1],
  });

  // A cold load of the channel's address.
  const beaPage = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await recordWindows(beaPage);
  await signIn(beaPage, tokens.bea, `/s/${space.id}/c/${channelId}`);
  await pastGate(beaPage);
  await expectLineBetween(beaPage, ids[READ - 1], ids[READ]);
  expect(
    await beaPage.evaluate(() => window.__oldest?.[0]),
    "the page around the marker is the first one drawn",
  ).toBe(ids[READ - 25 - 1]);
  await expect(
    beaPage.locator(".jump-latest"),
    "the way to the newest is offered",
  ).toHaveText("Jump to latest ↓");

  // Scrolling down pages through to the newest message.
  const list = beaPage.locator(".message-list");
  await expect
    .poll(
      async () => {
        await list.evaluate((element) => {
          element.scrollTop = element.scrollHeight;
        });
        return beaPage.locator(`#msg-${ids[ids.length - 1]}`).count();
      },
      { message: "the newest message is reached", timeout: 20_000 },
    )
    .toBe(1);
  await expect(beaPage.locator(".message-list-foot")).toHaveAttribute(
    "data-live",
    "true",
  );
});

test("the last read message deleted, the line is still at the first unread", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const ids = await post(tokens.ada, channelId, READ + UNREAD);
  await rpc(tokens.bea, "MarkChannelRead", {
    channelId,
    messageId: ids[READ - 1],
  });
  await rpc(tokens.ada, "DeleteMessage", { messageId: ids[READ - 1] });

  // Opened from another channel, with the record already held.
  const beaPage = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await signIn(beaPage, tokens.bea, `/s/${space.id}/c/${channels.random}`);
  await pastGate(beaPage);
  await channelLink(beaPage, "general").click();
  await expectLineBetween(beaPage, ids[READ - 2], ids[READ]);

  const pill = beaPage.locator(".jump-latest");
  await pill.click();
  await expect(pill, "Jump to latest leaves for the newest").toHaveCount(0);
  await expect(beaPage.locator(`#msg-${ids[ids.length - 1]}`)).toBeVisible();
});

test("a few unread open at the new line on the newest page", async ({
  browser,
}) => {
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const ids = await post(tokens.ada, channelId, 80);
  await rpc(tokens.bea, "MarkChannelRead", { channelId, messageId: ids[49] });

  const beaPage = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await recordWindows(beaPage);
  await signIn(beaPage, tokens.bea, `/s/${space.id}/c/${channelId}`);
  await pastGate(beaPage);
  await expectLineBetween(beaPage, ids[49], ids[50]);
  expect(
    await beaPage.evaluate(() => window.__oldest?.[0]),
    "the newest page is the first one drawn",
  ).toBe(ids[30]);
});

// A thread open in the side panel keeps its channel's log while the page
// is elsewhere, so the channel's timeline has rows to draw before its page
// arrives. A whole page read, so that page starts well after those rows do.
test("a channel whose thread stayed open opens at the new line", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const read = await post(tokens.ada, channelId, 60);
  await rpc(tokens.bea, "MarkChannelRead", {
    channelId,
    messageId: read[59],
  });

  const beaPage = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await recordWindows(beaPage);
  await signIn(beaPage, tokens.bea);
  await gotoShared(beaPage, `/s/${space.id}/c/${channelId}`);
  await focus(beaPage);
  const last = rowByText(beaPage, "message 60");
  await last.hover();
  await last.getByRole("button", { name: "Reply in thread" }).click();
  await expect(beaPage.locator(".side-panel .composer")).toBeVisible();
  await channelLink(beaPage, "random").click();
  await expect(beaPage.locator(".channel-title")).toHaveText("random");

  const unread = await post(tokens.ada, channelId, UNREAD);
  await expect(channelLink(beaPage, "general")).toHaveClass(/unread/);
  await channelLink(beaPage, "general").click();
  await expect
    .poll(() => beaPage.evaluate(() => window.__oldest), {
      message: "the page around the marker replaces the rows held",
    })
    .toContain(read[34]);
  await expectLineBetween(beaPage, read[59], unread[0]);
});

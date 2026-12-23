import type { Browser, Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  channelLink,
  expect,
  focus,
  pastGate,
  rowByText,
  seed,
  signIn,
  test,
} from "./lib";

// A direct message the reader never opened opens at its first message,
// with the "New messages" line above it, however long it is: every message
// in it was sent to them. It is read once the window holds its newest
// message, so opening a long one leaves it unread
// (docs/architecture/web.md → The channel log store).
const VIEWPORT = { width: 1100, height: 700 };
const LONG = 120;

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

async function post(token: string, channelId: string, count: number) {
  const messageIds: string[] = [];
  for (let number = 1; number <= count; number++) {
    const { message } = await rpc(token, "SendMessage", {
      channelId,
      content: `message ${number}`,
    });
    messageIds.push(message.id);
  }
  return messageIds;
}

// Ada's conversation with Bea, and Cal in a group, with `count` messages of
// hers in it, opened by Bea for the first time.
async function openNeverOpened(
  browser: Browser,
  count: number,
  { group = false } = {},
) {
  const { tokens, ids } = await seed({ users: ["ada", "bea", "cal"] });
  const { directMessage } = await rpc(tokens.ada, "OpenDirectMessage", {
    userIds: group ? [ids.bea, ids.cal] : [ids.bea],
  });
  const channelId: string = directMessage.channel.id;
  const messageIds = await post(tokens.ada, channelId, count);
  // Bea's marker as the server has it, "" for none.
  const marker = async (): Promise<string> => {
    const { directMessages } = await rpc(tokens.bea, "ListDirectMessages", {});
    return (
      directMessages.find(
        (row: { channel: { id: string } }) => row.channel.id === channelId,
      ).channel.lastReadMessageId ?? ""
    );
  };
  expect(await marker()).toBe("");
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await signIn(page, tokens.bea, `/dm/${channelId}`);
  await pastGate(page);
  await focus(page);
  const badge = page.locator(".space-pill.dms .pill-badge");
  const expectRead = async () => {
    await expect(badge).toHaveCount(0);
    await expect.poll(marker).toBe(messageIds[count - 1]);
  };
  return { page, messageIds, marker, badge, expectRead };
}

const pill = (page: Page) => page.locator(".jump-latest");

// The message under the "New messages" line, and whether both are wholly
// in view.
const lineAt = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector(".channel-view .message-list");
    const line = list?.querySelector(".new-divider");
    const under = line?.nextElementSibling;
    if (!list || !line || !under) return null;
    const box = list.getBoundingClientRect();
    return {
      under: under.id,
      inView:
        line.getBoundingClientRect().top >= box.top &&
        under.getBoundingClientRect().bottom <= box.bottom,
    };
  });

for (const group of [false, true]) {
  test(`a long ${group ? "group" : "direct"} message never opened opens at its first message`, async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const { page, messageIds, marker, badge, expectRead } =
      await openNeverOpened(browser, LONG, { group });
    const atFirst = { under: `msg-${messageIds[0]}`, inView: true };
    await expect.poll(() => lineAt(page)).toEqual(atFirst);
    // Staying there, and unread, needs time to pass.
    await page.waitForTimeout(1500);
    expect(await lineAt(page), "the line stays put").toEqual(atFirst);
    await expect(page.locator(".message-list")).toHaveAttribute(
      "data-oldest",
      messageIds[0],
    );
    await expect(badge, "it is still unread").toHaveText("99+");
    expect(await marker(), "on the server too").toBe("");
    await expect(pill(page)).toHaveText("Jump to latest ↓");

    if (group) {
      await pill(page).click();
      await expect(rowByText(page, `message ${LONG}`)).toBeInViewport();
    } else {
      await expect
        .poll(
          async () => {
            await page.locator(".message-list").evaluate((list) => {
              list.scrollTop = list.scrollHeight;
            });
            return page.locator(`#msg-${messageIds[LONG - 1]}`).count();
          },
          { message: "paging reaches the newest", timeout: 20_000 },
        )
        .toBe(1);
    }
    await expectRead();
  });
}

test("a short direct message never opened shows it all under the line, read", async ({
  browser,
}) => {
  const { page, messageIds, expectRead } = await openNeverOpened(browser, 3);
  await expect
    .poll(() => lineAt(page))
    .toEqual({ under: `msg-${messageIds[0]}`, inView: true });
  await expect(rowByText(page, "message 3")).toBeInViewport();
  await expectRead();
});

test("a space's channel never opened does not open at its first message", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, space, channels } = await seed();
  const messageIds = await post(tokens.ada, channels.general, LONG);
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await signIn(page, tokens.bea, `/s/${space.id}/c/${channels.general}`);
  await pastGate(page);
  await focus(page);
  await expect(channelLink(page, "general")).not.toHaveClass(/unread/);
  await expect(page.locator(".message-list")).not.toHaveAttribute(
    "data-oldest",
    messageIds[0],
  );
  await expect(page.locator(`#msg-${messageIds[0]}`)).toHaveCount(0);
});

import type { Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import { expect, focus, pastGate, seed, signIn, test } from "./lib";

// A long thread the reader never read opens at its first reply, with the
// "New messages" line above it, though they are not in the thread and so
// have no count of it. It is read once the window holds its newest reply
// (docs/architecture/web.md → Which page a thread opens on). The same for
// a reader who is in it: thread-open-at-new.spec.ts.
const VIEWPORT = { width: 1300, height: 700 };
const LONG = 80;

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

const list = (page: Page) => page.locator(".side-panel .message-list");

// The reply under the "New messages" line, and whether the line is wholly
// in view.
const lineAt = (page: Page) =>
  list(page).evaluate((element) => {
    const line = element.querySelector(".new-divider");
    if (!line) return null;
    const at = line.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return {
      under: line.nextElementSibling?.id,
      inView: at.top >= box.top && at.bottom <= box.bottom,
    };
  });

test("a long thread never read, by someone not in it, opens at its first reply", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, space, channels } = await seed();
  const channelId = channels.general;
  const { message: root } = await rpc(tokens.ada, "SendMessage", {
    channelId,
    content: "who has a ladder?",
  });
  const ids: string[] = [];
  for (let number = 1; number <= LONG; number++) {
    const { message } = await rpc(tokens.ada, "SendMessage", {
      channelId,
      threadRootId: root.id,
      content: `reply ${number}`,
    });
    ids.push(message.id);
  }
  // Bea's half of the thread as the server has it.
  const half = async () => {
    const { messages } = await rpc(tokens.bea, "ListMessages", {
      channelId,
      aroundId: root.id,
      limit: 1,
    });
    const { participating, unreadCount, lastReadMessageId } =
      messages[0].thread;
    return {
      participating: participating ?? false,
      unread: unreadCount ?? 0,
      marker: lastReadMessageId ?? "",
    };
  };
  const neverRead = { participating: false, unread: 0, marker: "" };
  expect(await half()).toEqual(neverRead);

  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await signIn(page, tokens.bea, `/s/${space.id}/c/${channelId}`);
  await pastGate(page);
  await focus(page);
  await page.locator(".channel-view .thread-summary").click();
  await expect(list(page)).toBeVisible();

  const atFirst = { under: `thread-msg-${ids[0]}`, inView: true };
  await expect.poll(() => lineAt(page)).toEqual(atFirst);
  // Staying there, and unread, needs time to pass.
  await page.waitForTimeout(1500);
  expect(await lineAt(page), "the line stays put").toEqual(atFirst);
  expect(await half(), "opening it reads nothing").toEqual(neverRead);

  await expect
    .poll(
      async () => {
        await list(page).evaluate((element) => {
          element.scrollTop = element.scrollHeight;
        });
        return (await half()).marker;
      },
      { message: "reaching the newest reads it", timeout: 20_000 },
    )
    .toBe(ids[LONG - 1]);

  // Read now, it opens at the newest reply, with no line.
  await page.locator(".side-panel .side-panel-close").click();
  await expect(list(page)).toHaveCount(0);
  await page.locator(".channel-view .thread-summary").click();
  await expect(page.locator(`#thread-msg-${ids[LONG - 1]}`)).toBeInViewport();
  await expect(page.locator(".side-panel .new-divider")).toHaveCount(0);
});

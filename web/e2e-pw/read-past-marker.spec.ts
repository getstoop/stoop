import type { Browser } from "@playwright/test";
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

// A channel is read once the loaded window's newest message is after the
// read marker, and then all of it is (docs/architecture/web.md → The
// channel log store). A link to a message far older than the marker loads
// a window that ends before it, so the channel stays unread until paging
// forward passes the marker. A channel never opened has no marker, and is
// read once the window holds its newest message.
const VIEWPORT = { width: 1100, height: 700 };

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

// #general with `read` messages Bea has read, 0 for a channel she has never
// opened, and `unread` she has not.
async function seedUnread(read: number, unread: number) {
  const { tokens, ids: userIds, suffix, space, channels } = await seed();
  const channelId = channels.general;
  const ids: string[] = [];
  const post = async (content: string) => {
    const { message } = await rpc(tokens.ada, "SendMessage", {
      channelId,
      content,
    });
    ids.push(message.id);
  };
  for (let number = 1; number <= read + unread; number++) {
    await post(`message ${number}`);
  }
  if (read > 0) {
    await rpc(tokens.bea, "MarkChannelRead", {
      channelId,
      messageId: ids[read - 1],
    });
  }
  // Bea's marker as the server has it, "" for none.
  const marker = async (): Promise<string> => {
    const { channels: listed } = await rpc(tokens.bea, "ListChannels", {
      spaceId: space.id,
    });
    return (
      listed.find((row: { id: string }) => row.id === channelId)
        .lastReadMessageId ?? ""
    );
  };
  return {
    tokens,
    channels,
    ids,
    post,
    marker,
    mentionBea: `<@u:${userIds.bea}:bea${suffix}> look`,
    path: `/s/${space.id}/c/${channelId}`,
  };
}

test("a link to an old message leaves the channel unread until paged past the marker", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const READ = 120;
  const { tokens, ids, post, marker, path } = await seedUnread(READ, 150);

  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await signIn(page, tokens.bea, "/profile");
  await gotoShared(page, `${path}?m=${ids[9]}`);
  await focus(page);
  await expect(page.locator(`#msg-${ids[9]}`)).toBeVisible();
  const general = channelLink(page, "general");
  await expect(general).toHaveClass(/unread/);
  // Staying unread needs time to pass.
  await page.waitForTimeout(700);
  await expect(general, "the old window reads nothing").toHaveClass(/unread/);
  expect(await marker(), "nor on the server").toBe(ids[READ - 1]);

  // A message arriving meanwhile is beyond the window, so it is not read.
  await post("while in history");
  await expect(page.locator(".jump-latest")).toHaveText("1 new message ↓");
  await page.waitForTimeout(700);
  await expect(general, "nor does an arrival").toHaveClass(/unread/);
  expect(await marker()).toBe(ids[READ - 1]);

  const list = page.locator(".message-list");
  await expect
    .poll(
      async () => {
        await list.evaluate((element) => {
          element.scrollTop = element.scrollHeight;
        });
        return general.getAttribute("class");
      },
      { message: "paging past the marker reads it", timeout: 20_000 },
    )
    .not.toMatch(/unread/);
  await expect
    .poll(marker, { message: "all of it, to the newest message" })
    .toBe(ids[ids.length - 1]);
});

test("opening a channel with more unread than a page reads all of it", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, ids, marker, path } = await seedUnread(30, 120);

  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await signIn(page, tokens.bea, path);
  await pastGate(page);
  await focus(page);
  await expect(page.locator(".new-divider")).toBeVisible();
  await expect(channelLink(page, "general")).not.toHaveClass(/unread/);
  await expect.poll(marker).toBe(ids[ids.length - 1]);
  await expect(
    page.locator(".jump-latest"),
    "with the newest message not loaded yet",
  ).toHaveText("Jump to latest ↓");
});

// A thread open in the side panel keeps its channel's log while the page is
// elsewhere, so new messages are in the window held when a link is
// followed. That window is not the one the link asks for.
test("a link followed while a thread holds the channel is judged by where it lands", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const READ = 150;
  const { tokens, channels, ids, post, marker, path } = await seedUnread(
    READ,
    0,
  );
  const postLink = (id: string) =>
    rpc(tokens.ada, "SendMessage", {
      channelId: channels.random,
      content: `${BASE}${path}?m=${id}`,
    });
  await postLink(ids[9]);
  await postLink(ids[69]);

  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await signIn(page, tokens.bea);
  await gotoShared(page, path);
  await focus(page);
  const general = channelLink(page, "general");
  const last = rowByText(page, `message ${READ}`);
  await last.hover();
  await last.getByRole("button", { name: "Reply in thread" }).click();
  await expect(page.locator(".side-panel .composer")).toBeVisible();

  const toRandom = async () => {
    await channelLink(page, "random").click();
    await expect(page.locator(".channel-title")).toHaveText("random");
  };
  // Bea goes to #random and `count` messages land in #general.
  const postWhileAway = async (count: number) => {
    await toRandom();
    for (let number = 1; number <= count; number++) await post(`new ${number}`);
    await expect(general).toHaveClass(/unread/);
  };
  const follow = async (id: string) => {
    await page
      .locator(`.channel-view .message-content a[href*="${id}"]`)
      .first()
      .click();
    await expect(page.locator(".channel-title")).toHaveText("general");
  };
  await postWhileAway(5);

  await follow(ids[9]);
  await expect(page.locator(`#msg-${ids[9]}`)).toBeVisible();
  // Staying unread needs time to pass.
  await page.waitForTimeout(700);
  await expect(general, "the old window reads nothing").toHaveClass(/unread/);
  expect(await marker(), "nor on the server").toBe(ids[READ - 1]);

  // A jump that fails falls back to the newest page, which reads it.
  await toRandom();
  await page.route("**/*ChatService/ListMessages", (route) =>
    route.request().postDataBuffer()?.includes(ids[69])
      ? route.abort()
      : route.continue(),
  );
  await follow(ids[69]);
  await expect(general, "a failed jump does not hold it").not.toHaveClass(
    /unread/,
  );
  await expect.poll(marker).toBe(ids[ids.length - 1]);

  // A link into a window that passes the marker reads it.
  await postWhileAway(1);
  await postLink(ids[ids.length - 1]);
  await follow(ids[ids.length - 1]);
  await expect(general, "a window past the marker reads").not.toHaveClass(
    /unread/,
  );
  await expect.poll(marker).toBe(ids[ids.length - 1]);
});

// #general, which Bea has never opened, with more than two pages in it and
// a mention of her near the end, opened at a link to its tenth message.
async function openNeverOpenedAtLink(browser: Browser) {
  const seeded = await seedUnread(0, 140);
  const { tokens, ids, post, marker, mentionBea, path } = seeded;
  await post(mentionBea);
  await post("the last one");
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await signIn(page, tokens.bea, "/profile");
  await gotoShared(page, `${path}?m=${ids[9]}`);
  await focus(page);
  await expect(page.locator(`#msg-${ids[9]}`)).toBeVisible();
  const general = channelLink(page, "general");
  const badge = general.locator(".channel-badge");
  // Staying unread needs time to pass.
  const expectUnread = async (why: string) => {
    await page.waitForTimeout(700);
    await expect(general, why).toHaveClass(/unread/);
    await expect(badge, why).toHaveText("1");
    expect(await marker(), why).toBe("");
  };
  const expectRead = async () => {
    await expect(general).not.toHaveClass(/unread/);
    await expect(badge).toHaveCount(0);
    await expect.poll(marker).toBe(ids[ids.length - 1]);
  };
  await expectUnread("the old window reads nothing");
  return { ...seeded, page, general, expectUnread, expectRead };
}

test("a channel never opened, opened at an old message, is read by paging to its newest", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, post, marker, expectUnread, expectRead } =
    await openNeverOpenedAtLink(browser);
  await post("while in history");
  await expect(page.locator(".jump-latest")).toHaveText("1 new message ↓");
  await expectUnread("nor does an arrival");

  const toBottom = () =>
    page.locator(".message-list").evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
  const nextPage = page.waitForResponse(/ChatService\/ListMessages/);
  await toBottom();
  await nextPage;
  await expectUnread("nor does a page short of the newest");

  await expect
    .poll(
      async () => {
        await toBottom();
        return marker();
      },
      { message: "the page with the newest reads it", timeout: 20_000 },
    )
    .not.toBe("");
  await expectRead();
});

test("a channel never opened, opened at an old message, is read by jumping to the latest", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, expectRead } = await openNeverOpenedAtLink(browser);
  await page.locator(".jump-latest").click();
  await expect(rowByText(page, "the last one")).toBeInViewport();
  await expectRead();
});

test("a channel never opened, opened at an old message, is read by opening it again", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, general, expectUnread, expectRead } =
    await openNeverOpenedAtLink(browser);
  await channelLink(page, "random").click();
  await expect(page.locator(".channel-title")).toHaveText("random");
  await expectUnread("nor does leaving it");
  await general.click();
  await expect(page.locator(".channel-title")).toHaveText("general");
  await expectRead();
});

test("a normal open of a channel never opened reads it", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { tokens, ids, marker, path } = await seedUnread(0, 120);
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  expect(await marker()).toBe("");
  await signIn(page, tokens.bea, path);
  await pastGate(page);
  await focus(page);
  // The newest page, which such a channel opens at the first message of.
  await expect(rowByText(page, "message 71")).toBeInViewport();
  await expect(channelLink(page, "general")).not.toHaveClass(/unread/);
  await expect.poll(marker).toBe(ids[ids.length - 1]);
});

test("a link into a never-opened channel of less than a page reads it", async ({
  browser,
}) => {
  const { tokens, ids, marker, path } = await seedUnread(0, 12);
  const page = await (
    await browser.newContext({ viewport: VIEWPORT })
  ).newPage();
  await signIn(page, tokens.bea, "/profile");
  await gotoShared(page, `${path}?m=${ids[0]}`);
  await focus(page);
  await expect(page.locator(`#msg-${ids[0]}`)).toBeInViewport();
  await expect(channelLink(page, "general")).not.toHaveClass(/unread/);
  await expect.poll(marker).toBe(ids[ids.length - 1]);
});

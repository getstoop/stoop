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
// forward passes the marker.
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

// #general with `read` messages Bea has read and `unread` she has not.
async function seedUnread(read: number, unread: number) {
  const { tokens, space, channels } = await seed();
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
  await rpc(tokens.bea, "MarkChannelRead", {
    channelId,
    messageId: ids[read - 1],
  });
  // Bea's marker as the server has it.
  const marker = async (): Promise<string> => {
    const { channels: listed } = await rpc(tokens.bea, "ListChannels", {
      spaceId: space.id,
    });
    return listed.find((row: { id: string }) => row.id === channelId)
      .lastReadMessageId;
  };
  return {
    tokens,
    channels,
    ids,
    post,
    marker,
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
  // Bea goes to #random and `count` messages land in #general. The link
  // cards there ask for the channel list again as they mount, and an answer
  // built before a message but landing after its event shows #general read;
  // so that request reaches the server only once they are all posted.
  const postWhileAway = async (count: number) => {
    let posted = () => {};
    const allPosted = new Promise<void>((resolve) => {
      posted = resolve;
    });
    await page.route("**/*ChatService/ListChannels", async (route) => {
      await allPosted;
      await route.continue();
    });
    await toRandom();
    for (let number = 1; number <= count; number++) await post(`new ${number}`);
    posted();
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

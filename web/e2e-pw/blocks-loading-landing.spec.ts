import type { Page } from "@playwright/test";
import {
  atListBottom,
  channelLink,
  expect,
  focus,
  post,
  rowByText,
  seed,
  signIn,
  test,
  watchReads,
} from "./lib";

// A space channel draws no message until the block list has answered.
// Meanwhile its list is not an empty one landed at its bottom: nothing
// arriving then is shown read, nothing is read, no older page is asked
// for, and once the rows come the channel lands where it would have, on
// its New line or at its bottom (web.md → The message list).

const QUIET = 1_000;
const list = (page: Page) => page.locator(".channel-view .message-list");

// Holds the block list's answer until the returned call.
async function holdBlockList(page: Page) {
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(
    "**/stoop.chat.v1.ChatService/ListBlockedUsers",
    async (route) => {
      await answered;
      await route.continue();
    },
  );
  return answer;
}

test("a long unread run still opens on its New line", async ({ browser }) => {
  const { tokens, channels } = await seed({ users: ["ada", "bea", "cy"] });
  for (let ordinal = 1; ordinal <= 40; ordinal++) {
    await post(
      ordinal % 2 ? tokens.bea : tokens.cy,
      channels.general,
      `line ${ordinal}`,
    );
  }
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  const answer = await holdBlockList(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await expect(pageA.locator(".channel-title")).toHaveText("general");

  await post(tokens.bea, channels.general, "one more");
  await expect(
    channelLink(pageA, "general"),
    "arrived before the rows: unread",
  ).toHaveClass(/unread/);
  await pageA.waitForTimeout(QUIET);
  await expect(channelLink(pageA, "general")).toHaveClass(/unread/);
  expect(await reads.channel(channels.general), "nothing read").toEqual([]);

  answer();
  await expect(
    pageA.locator(".channel-view .new-divider"),
    "it opens on the New messages line",
  ).toContainText("New messages");
  await expect(rowByText(pageA, "line 1").first()).toBeInViewport();
  await pageA.waitForTimeout(QUIET);
  expect(await reads.channel(channels.general), "still nothing read").toEqual(
    [],
  );
  await expect(channelLink(pageA, "general")).toHaveClass(/unread/);
  await expect(rowByText(pageA, "one more")).not.toBeInViewport();
});

test("a channel read to its end lands at its bottom and reads the arrival", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  for (let ordinal = 1; ordinal <= 5; ordinal++)
    await post(tokens.ada, channels.general, `${ordinal}`);
  const pageA = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageA);
  const answer = await holdBlockList(pageA);
  await signIn(pageA, tokens.ada);
  await focus(pageA);
  await expect(pageA.locator(".channel-title")).toHaveText("general");

  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect(
    channelLink(pageA, "general"),
    "arrived before the rows: unread",
  ).toHaveClass(/unread/);
  await pageA.waitForTimeout(QUIET);
  expect(await reads.channel(channels.general), "nothing read").toEqual([]);

  answer();
  await expect(rowByText(pageA, "are you there?")).toBeInViewport();
  await expect.poll(() => atListBottom(list(pageA))).toBe(true);
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "at the bottom, the newest is read once its row is drawn",
    })
    .toEqual([id]);
  const sent = (await reads.all()).filter(
    (read) => read.proc === "MarkChannelRead",
  );
  expect(
    sent.every((read) => read.drawn),
    "after its row was drawn",
  ).toBe(true);
  await expect(channelLink(pageA, "general")).not.toHaveClass(/unread/);
});

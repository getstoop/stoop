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
const list = (p: Page) => p.locator(".channel-view .message-list");

// Holds the block list's answer until the returned call.
async function holdBlockList(p: Page) {
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await p.route(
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
  for (let n = 1; n <= 40; n++) {
    await post(n % 2 ? tokens.bea : tokens.cy, channels.general, `line ${n}`);
  }
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  const answer = await holdBlockList(A);
  await signIn(A, tokens.ada);
  await focus(A);
  await expect(A.locator(".channel-title")).toHaveText("general");

  await post(tokens.bea, channels.general, "one more");
  await expect(
    channelLink(A, "general"),
    "arrived before the rows: unread",
  ).toHaveClass(/unread/);
  await A.waitForTimeout(QUIET);
  await expect(channelLink(A, "general")).toHaveClass(/unread/);
  expect(await reads.channel(channels.general), "nothing read").toEqual([]);

  answer();
  await expect(
    A.locator(".channel-view .new-divider"),
    "it opens on the New messages line",
  ).toContainText("New messages");
  await expect(rowByText(A, "line 1").first()).toBeInViewport();
  await A.waitForTimeout(QUIET);
  expect(await reads.channel(channels.general), "still nothing read").toEqual(
    [],
  );
  await expect(channelLink(A, "general")).toHaveClass(/unread/);
  await expect(rowByText(A, "one more")).not.toBeInViewport();
});

test("a channel read to its end lands at its bottom and reads the arrival", async ({
  browser,
}) => {
  const { tokens, channels } = await seed();
  for (let n = 1; n <= 5; n++) await post(tokens.ada, channels.general, `${n}`);
  const A = await (await browser.newContext()).newPage();
  const reads = await watchReads(A);
  const answer = await holdBlockList(A);
  await signIn(A, tokens.ada);
  await focus(A);
  await expect(A.locator(".channel-title")).toHaveText("general");

  const id = await post(tokens.bea, channels.general, "are you there?");
  await expect(
    channelLink(A, "general"),
    "arrived before the rows: unread",
  ).toHaveClass(/unread/);
  await A.waitForTimeout(QUIET);
  expect(await reads.channel(channels.general), "nothing read").toEqual([]);

  answer();
  await expect(rowByText(A, "are you there?")).toBeInViewport();
  await expect.poll(() => atListBottom(list(A))).toBe(true);
  await expect
    .poll(() => reads.channel(channels.general), {
      message: "at the bottom, the newest is read once its row is drawn",
    })
    .toEqual([id]);
  const sent = (await reads.all()).filter((r) => r.proc === "MarkChannelRead");
  expect(
    sent.every((r) => r.drawn),
    "after its row was drawn",
  ).toBe(true);
  await expect(channelLink(A, "general")).not.toHaveClass(/unread/);
});

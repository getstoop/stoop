import type { Page } from "@playwright/test";
import { channelLink, expect, mention, post, seed, signIn, test } from "./lib";

// Mark all read in Activity reads only what the list drew, up to the
// newest item it held (up_to_item_id), and only the open tab's items; in
// a space it moves no read marker, so a channel it read the mentions of
// stays bold (docs/architecture/messaging.md → Activity, "A read stops
// where the list did", "Mark all read").

const tab = (p: Page, name: string) =>
  p.locator(".activity-tabs").getByRole("tab", { name });
const section = (p: Page, name: string) =>
  p.locator(`.activity-list section[aria-label="${name}"]`);
const markAll = (p: Page) => p.getByRole("button", { name: "Mark all read" });

test("Mark all read on For you stops at the items it drew", async ({
  browser,
}) => {
  const { suffix, tokens, ids, channels } = await seed({
    users: ["ada", "bea", "cy"],
  });
  const me = mention(ids.ada, `ada${suffix}`);
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/activity");
  await post(tokens.bea, channels.general, `${me} first`);
  await post(tokens.cy, channels.general, `${me} second`);
  const mentions = section(A, "Mentions and replies").locator(".activity-card");
  await expect(mentions, "two cards drawn").toHaveCount(2);

  // The page's next load of the cards is held: a mention made meanwhile
  // is on the server, not on the list being read.
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  await A.route(
    "**/stoop.chat.v1.ChatService/ListActivityCards",
    async (route) => {
      await gate;
      await route.continue();
    },
  );
  const refetch = A.waitForRequest(/ChatService\/ListActivityCards/);
  await post(tokens.bea, channels.general, `${me} third, after the list`);
  await refetch;
  await expect(mentions, "the list still holds the two").toHaveCount(2);

  const marked = A.waitForRequest(/ChatService\/MarkActivityRead/);
  await markAll(A).click();
  expect(
    (await marked).postDataJSON().upToItemId,
    "the read names a cutoff",
  ).toBeTruthy();
  // Every load held since goes through now, and later ones pass.
  open();

  await expect(
    section(A, "Seen").locator(".activity-card"),
    "the two drawn are read",
  ).toHaveCount(2);
  await expect(
    mentions,
    "the one made after the list is still new, as a card",
  ).toHaveCount(1);
  await expect(mentions).toContainText("third, after the list");
  await expect(
    A.locator(".space-pill.activity .pill-alert"),
    "and still counts",
  ).toHaveCount(1);
});

test("Mark all read on For you leaves Threads and the channel's bold", async ({
  browser,
}) => {
  const { suffix, tokens, ids, channels } = await seed();
  const context = await browser.newContext();
  const A = await context.newPage();
  await signIn(A, tokens.ada, "/activity");
  // A second tab of hers, in #general, watches #random's row.
  const space = await context.newPage();
  await signIn(space, tokens.ada);
  await expect(space.locator(".channel-title")).toHaveText("general");

  await post(
    tokens.bea,
    channels.random,
    `${mention(ids.ada, `ada${suffix}`)} in random`,
  );
  const root = await post(tokens.ada, channels.general, "ladder?");
  await post(tokens.bea, channels.general, "I have one", {
    threadRootId: root,
  });
  await expect(
    channelLink(space, "random").locator(".channel-badge"),
    "#random badges the mention",
  ).toHaveText("1");
  await expect(channelLink(space, "random")).toHaveClass(/unread/);
  await expect(tab(A, "Threads").locator(".text-tab-dot")).toHaveCount(1);
  await expect(
    section(A, "Mentions and replies").locator(".activity-card"),
  ).toHaveCount(1);

  await markAll(A).click();
  await expect(
    section(A, "Seen").locator(".activity-card"),
    "For you is read",
  ).toHaveCount(1);
  await expect(
    channelLink(space, "random").locator(".channel-badge"),
    "#random's count clears with it",
  ).toHaveCount(0);
  await expect(
    channelLink(space, "random"),
    "but #random stays bold: its marker did not move",
  ).toHaveClass(/unread/);
  await expect(
    tab(A, "Threads").locator(".text-tab-dot"),
    "Threads still has something new",
  ).toHaveCount(1);
  await tab(A, "Threads").click();
  await expect(
    section(A, "New").locator(".activity-card"),
    "the thread's card is still new",
  ).toHaveCount(1);
});

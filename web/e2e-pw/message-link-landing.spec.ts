import { BASE } from "../e2e/seed.mjs";
import {
  conversation,
  expect,
  focus,
  mention,
  pastGate,
  post,
  rpc,
  seed,
  signIn,
  test,
  watchReads,
} from "./lib";

// A link to an earlier message lands the channel on that message and
// stays there: the view is a range around it, "Jump to latest" shows, and
// the unread message past it stays unread until the reader goes there
// (docs/architecture/messaging.md → Reads and unreads).

// See channel-reads.spec.ts: what must not happen is checked after a
// pause.
const QUIET = 2_000;

type Channel = { id: string; lastReadMessageId: string };
type Card = { channelId: string; unread: boolean; kind: string };

// fixme: STOOP-751. With the linked message and the unread one in the
// same page, the view stays on the link but MarkChannelRead names the
// unread message and its item is read (3 of 3 runs, here and on main).
test.fixme("a link to an earlier message lands there and reads nothing past it", async ({
  browser,
}) => {
  const { tokens, ids, suffix, space, channels } = await seed();
  // The reader's own messages, read for her, then one unread mention: one
  // page holds them all, so the page around the link reaches the newest.
  const own: string[] = [];
  for (let n = 1; n <= 20; n++) {
    own.push(await post(tokens.ada, channels.general, `line ${n}`));
  }
  const unread = await post(
    tokens.bea,
    channels.general,
    `${mention(ids.ada, `ada${suffix}`)} the one unread`,
  );
  const linked = own[2];
  const dm = await conversation(tokens.bea, [ids.ada]);
  await post(
    tokens.bea,
    dm,
    `${new URL(BASE).origin}/s/${space.id}/c/${channels.general}?m=${linked}`,
  );

  const B = await (await browser.newContext()).newPage();
  const reads = await watchReads(B);
  await signIn(B, tokens.ada, `/dm/${dm}`);
  await pastGate(B);
  await focus(B);
  const link = B.locator(".channel-view .message-link");
  await expect(link).toBeVisible();
  await link.click();
  await expect(B.locator(".channel-title")).toHaveText("general");
  await B.waitForTimeout(QUIET);

  const inView = await B.locator(`#msg-${linked}`)
    .evaluate((row) => {
      const box = row.getBoundingClientRect();
      const list = row.closest(".message-list")?.getBoundingClientRect();
      return !!list && box.bottom > list.top && box.top < list.bottom;
    })
    .catch(() => false);
  const pill = await B.locator(".channel-view .jump-latest").count();
  const sent = await reads.channel(channels.general);
  const { channels: listed } = await rpc<{ channels: Channel[] }>(
    "chat.v1.ChatService/ListChannels",
    { spaceId: space.id },
    tokens.ada,
  );
  const marker =
    listed.find((c) => c.id === channels.general)?.lastReadMessageId ?? "";
  const { cards = [] } = await rpc<{ cards?: Card[] }>(
    "chat.v1.ChatService/ListActivityCards",
    { tab: "ACTIVITY_TAB_FOR_YOU" },
    tokens.ada,
  );
  const card = cards.find((c) => c.channelId === channels.general);
  const name = (id: string) =>
    id === unread
      ? "the unread"
      : id === linked
        ? "the linked"
        : own.includes(id)
          ? `line ${own.indexOf(id) + 1}`
          : id || "(empty)";
  console.log(
    JSON.stringify({
      linkedInView: inView,
      jumpToLatest: pill,
      markChannelRead: sent.map(name),
      marker: name(marker),
      mentionCardUnread: card?.unread ?? null,
    }),
  );

  expect(inView, "the view ends on the linked message").toBe(true);
  expect(pill, "Jump to latest shows").toBe(1);
  expect(sent, "nothing past the link is read").not.toContain(unread);
  expect(marker, "the channel's marker stays short of the unread").not.toBe(
    unread,
  );
  expect(card?.unread, "the mention's item stays unread").toBe(true);
});

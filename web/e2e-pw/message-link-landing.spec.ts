import { BASE } from "../e2e/seed.mjs";
import {
  conversation,
  expect,
  focus,
  mention,
  pastGate,
  post,
  rpc,
  sayFound,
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

// The linked message and the unread one are in the same page: the view
// stays on the link, short of its bottom, so nothing is read (the read
// half of STOOP-751).
test("a link to an earlier message lands there and reads nothing past it", async ({
  browser,
}) => {
  const { tokens, ids, suffix, space, channels } = await seed();
  // The reader's own messages, read for her, then one unread mention: one
  // page holds them all, so the page around the link reaches the newest.
  const own: string[] = [];
  for (let ordinal = 1; ordinal <= 20; ordinal++) {
    own.push(await post(tokens.ada, channels.general, `line ${ordinal}`));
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

  const pageB = await (await browser.newContext()).newPage();
  const reads = await watchReads(pageB);
  await signIn(pageB, tokens.ada, `/dm/${dm}`);
  await pastGate(pageB);
  await focus(pageB);
  const link = pageB.locator(".channel-view .message-link");
  await expect(link).toBeVisible();
  await link.click();
  await expect(pageB.locator(".channel-title")).toHaveText("general");
  await pageB.waitForTimeout(QUIET);

  const inView = await pageB
    .locator(`#msg-${linked}`)
    .evaluate((row) => {
      const box = row.getBoundingClientRect();
      const list = row.closest(".message-list")?.getBoundingClientRect();
      return !!list && box.bottom > list.top && box.top < list.bottom;
    })
    .catch(() => false);
  const pill = await pageB.locator(".channel-view .jump-latest").count();
  const sent = await reads.channel(channels.general);
  const { channels: listed } = await rpc<{ channels: Channel[] }>(
    "chat.v1.ChatService/ListChannels",
    { spaceId: space.id },
    tokens.ada,
  );
  const marker =
    listed.find((channel) => channel.id === channels.general)
      ?.lastReadMessageId ?? "";
  const { cards = [] } = await rpc<{ cards?: Card[] }>(
    "chat.v1.ChatService/ListActivityCards",
    { tab: "ACTIVITY_TAB_FOR_YOU" },
    tokens.ada,
  );
  const card = cards.find((channel) => channel.channelId === channels.general);
  const name = (id: string) =>
    id === unread
      ? "the unread"
      : id === linked
        ? "the linked"
        : own.includes(id)
          ? `line ${own.indexOf(id) + 1}`
          : id || "(empty)";
  sayFound("link-landing", {
    linkedInView: inView,
    jumpToLatest: pill,
    markChannelRead: sent.map(name),
    marker: name(marker),
    mentionCardUnread: card?.unread ?? null,
  });

  expect(inView, "the view ends on the linked message").toBe(true);
  expect(pill, "Jump to latest shows").toBe(1);
  expect(sent, "nothing past the link is read").not.toContain(unread);
  expect(marker, "the channel's marker stays short of the unread").not.toBe(
    unread,
  );
  expect(card?.unread, "the mention's item stays unread").toBe(true);
});

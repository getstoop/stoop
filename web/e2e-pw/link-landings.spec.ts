import type { Browser, Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  conversation,
  expect,
  focus,
  gapOf,
  inList,
  lines,
  mention,
  pastGate,
  pillText,
  post,
  sayFound,
  seed,
  serverChannel,
  signIn,
  test,
  topInList,
  untilServerRead,
  watch,
} from "./lib";

// Following a link (from a
// conversation, or a card in Activity) to an EARLIER message of a channel
// that has unread messages. The view lands on the linked message and
// stays there for as long as the reader does (watched for 5 s), nothing
// is read while it is short of the bottom, and reaching the bottom reads
// once.

const list = (page: Page) => page.locator(".channel-view .message-list");
const pill = (page: Page) => page.locator(".channel-view .jump-latest");

// Samples where the linked row sits every 100 ms for `ms`.
async function watchRow(page: Page, selector: string, ms: number) {
  const tops: (number | null)[] = [];
  const gaps: number[] = [];
  const until = Date.now() + ms;
  while (Date.now() < until) {
    tops.push(await topInList(page, selector));
    gaps.push(Math.round(await gapOf(list(page))));
    await page.waitForTimeout(100);
  }
  const drawn = tops.filter((top): top is number => top !== null);
  return {
    samples: tops.length,
    missing: tops.length - drawn.length,
    minTop: Math.min(...drawn),
    maxTop: Math.max(...drawn),
    minGap: Math.min(...gaps),
    maxGap: Math.max(...gaps),
    lastGap: gaps[gaps.length - 1],
  };
}

type Shape = {
  name: string;
  // Messages before the target, the reader's own.
  before: number;
  // Rows after the target: how many, and how many lines the tall ones are
  // (0: all one line).
  after: number;
  tall: number;
  // Of the rows after, how many at the end are someone else's (unread).
  unread: number;
  height: number;
  from: "conversation" | "activity";
};

const shapes: Shape[] = [
  {
    name: "14 one-line rows after, newest page loaded, 720px",
    before: 40,
    after: 14,
    tall: 0,
    unread: 4,
    height: 720,
    from: "activity",
  },
];

async function build(shape: Shape) {
  const seeded = await seed({ users: ["ada", "bea", "cy"] });
  const { tokens, ids, suffix, space, channels } = seeded;
  for (let ordinal = 1; ordinal <= shape.before; ordinal++) {
    await post(tokens.ada, channels.general, `before ${ordinal}`);
  }
  // From Activity the target is a mention of the reader, which she has
  // read past on another device: the card is under Earlier, and still
  // opens on its message.
  const target =
    shape.from === "activity"
      ? await post(
          tokens.bea,
          channels.general,
          `${mention(ids.ada, `ada${suffix}`)} the linked one`,
        )
      : await post(tokens.ada, channels.general, "the linked one");
  const rest: string[] = [];
  for (let ordinal = 1; ordinal <= shape.after; ordinal++) {
    const body =
      shape.tall > 0 && ordinal % 3 === 1 && ordinal <= 9
        ? lines(shape.tall, `tall ${ordinal}`)
        : `after ${ordinal}`;
    const unread = ordinal > shape.after - shape.unread;
    rest.push(
      await post(
        unread ? (ordinal % 2 ? tokens.bea : tokens.cy) : tokens.ada,
        channels.general,
        body,
      ),
    );
  }
  const dm = await conversation(tokens.bea, [ids.ada]);
  if (shape.from === "conversation") {
    await post(
      tokens.bea,
      dm,
      `${new URL(BASE).origin}/s/${space.id}/c/${channels.general}?m=${target}`,
    );
  }
  return { ...seeded, target, rest, dm, newest: rest[rest.length - 1] };
}

async function follow(browser: Browser, shape: Shape) {
  const built = await build(shape);
  const { tokens, channels, dm } = built;
  const pageA = await (
    await browser.newContext({
      viewport: { width: 1280, height: shape.height },
    })
  ).newPage();
  const seen = await watch(pageA);
  if (shape.from === "conversation") {
    await signIn(pageA, tokens.ada, `/dm/${dm}`);
    await pastGate(pageA);
    await focus(pageA);
    const link = pageA.locator(".channel-view .message-link");
    await expect(link).toBeVisible();
    await link.click();
  } else {
    await signIn(pageA, tokens.ada, "/activity");
    await pastGate(pageA);
    await focus(pageA);
    await pageA.locator(".activity-list .activity-card").first().click();
  }
  await expect(pageA.locator(".channel-title")).toHaveText("general");
  await expect(pageA.locator(`#msg-${built.target}`)).toBeAttached();
  void channels;
  return { ...built, pageA, seen };
}

for (const shape of shapes) {
  test(`from ${shape.from === "activity" ? "Activity" : "a conversation"}, a link lands and stays, reads nothing (${shape.name})`, async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const { pageA, seen, tokens, space, channels, target, newest } =
      await follow(browser, shape);
    const stayed = await watchRow(pageA, `#msg-${target}`, 5_000);
    const reads = await seen.reads(channels.general);
    const server = await serverChannel(tokens.ada, space.id, channels.general);
    const found = {
      from: shape.from,
      shape: shape.name,
      url: new URL(pageA.url()).pathname,
      stayed,
      linkedInView: await inList(pageA, `#msg-${target}`),
      pill: await pillText(pill(pageA)),
      reads: reads.map((read) => ({
        newest: read.id === newest,
        gap: Math.round(read.gap ?? -1),
        inView: read.inView,
      })),
      serverRead: server.isRead,
      serverUnread: server.unread,
    };
    sayFound("link", found);
    expect(stayed.missing, "the linked row was drawn throughout").toBe(0);
    expect(
      stayed.maxTop - stayed.minTop,
      "the linked row did not move for 5 s",
    ).toBeLessThanOrEqual(2);
    expect(found.linkedInView, "the view is on the linked message").toBe(true);
    if (stayed.lastGap >= 120) {
      expect(reads, "short of the bottom, nothing is read").toEqual([]);
      expect(server.isRead, "and the server has it unread").toBe(false);
      expect(found.pill).toBe("Jump to latest ↓");
    } else {
      // The whole tail fits under the link: that is the bottom, and a
      // read is the rule working.
      sayFound("link-at-bottom", { shape: shape.name, gap: stayed.lastGap });
    }

    // Reaching the bottom reads once, naming the newest.
    if (stayed.lastGap >= 120) {
      await pill(pageA).click();
      await expect
        .poll(async () => (await seen.reads(channels.general)).length)
        .toBeGreaterThan(0);
      await pageA.waitForTimeout(1_500);
      const after = await seen.reads(channels.general);
      sayFound("link-bottom", {
        shape: shape.name,
        reads: after.map((read) => ({
          newest: read.id === newest,
          inView: read.inView,
          gap: Math.round(read.gap ?? -1),
        })),
      });
      expect(after.map((read) => read.id)).toEqual([newest]);
      await untilServerRead(tokens.ada, space.id, channels.general);
    }
  });
}

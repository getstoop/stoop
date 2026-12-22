import type { Page } from "@playwright/test";
import {
  atListBottom,
  channelLink,
  droppableSocket,
  expect,
  focus,
  gapOf,
  inList,
  mention,
  pillText,
  post,
  postMany,
  rowByText,
  sayFound,
  seed,
  serverChannel,
  signIn,
  tall3,
  test,
  untilServerRead,
  watch,
} from "./lib";

// STOOP-749, checklist case 19 and the reconnect item of the independent
// pass: messages missed while the socket was down. At the bottom before
// the drop, the catch-up is either followed to its end and read, or left
// below the fold UNREAD with the pill counting it. Scrolled up before the
// drop, nothing is read and the pill counts every missed message. A read
// never leaves before the row it names is drawn and in view.

const QUIET = 2_000;
const list = (p: Page) => p.locator(".channel-view .message-list");
const pill = (p: Page) => p.locator(".channel-view .jump-latest");
const badge = (p: Page) => channelLink(p, "general").locator(".channel-badge");

const REPEATS = 1;

for (const missed of [10]) {
  for (let run = 1; run <= REPEATS; run++) {
    test(`at the bottom, ${missed} missed: followed and read, or unread below the fold (run ${run})`, async ({
      browser,
    }) => {
      const { tokens, ids, suffix, space, channels } = await seed();
      await postMany(tokens.ada, channels.general, 30, tall3);
      const A = await (await browser.newContext()).newPage();
      const seen = await watch(A);
      const socket = await droppableSocket(A);
      await signIn(A, tokens.ada);
      await expect(rowByText(A, "and the end of 30")).toBeVisible();
      await expect.poll(() => atListBottom(list(A))).toBe(true);
      await focus(A);

      await socket.drop();
      const sent: string[] = [];
      for (let n = 1; n <= missed; n++) {
        sent.push(
          await post(
            tokens.bea,
            channels.general,
            n === Math.ceil(missed / 2)
              ? `${mention(ids.ada, `ada${suffix}`)} missed ${n} of ${missed}`
              : `missed ${n} of ${missed}`,
          ),
        );
      }
      const newest = sent[sent.length - 1];
      await socket.restore();
      // Not polled for a row: where the catch-up leaves the list is the
      // question.
      await A.waitForTimeout(QUIET + 1_500);

      const reads = await seen.reads(channels.general);
      const server = await serverChannel(
        tokens.ada,
        space.id,
        channels.general,
      );
      const found = {
        missed,
        run,
        gap: Math.round(await gapOf(list(A))),
        newestInView: await inList(A, `#msg-${newest}`),
        pill: await pillText(pill(A)),
        rowUnread: /\bunread\b/.test(
          (await channelLink(A, "general").getAttribute("class")) ?? "",
        ),
        badge: (await badge(A).count()) ? await badge(A).textContent() : "",
        reads: reads.map((read) => ({
          n: sent.indexOf(read.id ?? "") + 1,
          drawn: read.drawn,
          inView: read.inView,
          endInView: read.endInView,
          gap: Math.round(read.gap ?? -1),
        })),
        serverRead: server.isRead,
        serverUnread: server.unread,
        serverAlerts: server.alerts,
      };
      sayFound("reconnect-bottom", found);

      expect(
        reads.filter((read) => !read.drawn || !read.inView),
        "every read named a row drawn and in view",
      ).toEqual([]);
      if (found.newestInView && found.gap < 120) {
        // Followed: read up to the newest, nothing left showing unread.
        await untilServerRead(tokens.ada, space.id, channels.general);
        expect(found.rowUnread).toBe(false);
        expect(found.pill).toBe("(none)");
      } else {
        // Left below the fold: unread, on the server and on the page.
        expect(server.isRead, "below the fold, so not read").toBe(false);
        expect(found.rowUnread, "the row shows unread").toBe(true);
        expect(found.pill, "the pill counts the missed").toMatch(/new message/);
      }
    });
  }
}

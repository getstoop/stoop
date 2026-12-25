import { Code, ConnectError } from "@connectrpc/connect";
import type { ChannelHeader } from "@stoop/core/channelHeader";
import { firstNewMessageId } from "@stoop/core/grouping";
import { newBeforePage } from "@stoop/core/newBeforePage";
import type { ListMessagesRequest, ListMessagesResponse } from "@stoop/gen/stoop/chat/v1/chat_pb";
import type { ThreadSummary } from "@stoop/gen/stoop/chat/v1/message_pb";

// Where a page is asked for: around a message, before it, or after it.
export type Paging = Partial<Pick<ListMessagesRequest, "aroundId" | "beforeId" | "afterId">>;
type ListPage = (paging: Paging) => Promise<ListMessagesResponse>;

// The page a channel opens on, given its newest one: that page, unless
// something new to the reader is before it (core/newBeforePage). Then the
// page around the read marker, which has the last message read above the
// "New" line; or the page after it, when its message is gone or shows
// only in a thread. A page with nothing new to the reader (quiet rows,
// their own posts) has no line to land on, and the newest page is kept.
// Never opened, there is no marker: a channel in a space keeps the newest
// page, and a direct message opens on its oldest, everything in it having
// been sent to the reader.
export async function openingPage(
  list: ListPage,
  newest: ListMessagesResponse,
  { channel, dm, myUserId }: Pick<ChannelHeader, "channel" | "dm" | "myUserId">,
): Promise<ListMessagesResponse> {
  const markerId = channel.lastReadMessageId;
  const fromFirst = !markerId && !!dm;
  if (fromFirst ? !newest.hasOlder : !markerId || !newBeforePage(newest, channel)) return newest;
  const page = fromFirst ? await oldestPage(list, newest.retentionFloorId) : await markerPage(list, markerId);
  return firstNewMessageId(page.messages, markerId, myUserId) ? page : newest;
}

// The page of replies a thread with something new to the reader opens on
// (core/threadUnread threadNewAfterId), given its newest one, by the same
// rule and from the thread's own marker and count, which is of replies by
// others. A thread they never read opens on its oldest page, whether or
// not they are in it, and so have a count: the replies after its root,
// which no reply comes before, so nothing older is left whatever the
// server says of it. Not from the retention floor, as a direct message: a
// thread is kept or swept whole, with its root.
export async function openingReplies(
  list: ListPage,
  newest: ListMessagesResponse,
  { rootId, summary, myUserId }: { rootId: string; summary: ThreadSummary; myUserId: string },
): Promise<ListMessagesResponse> {
  const markerId = summary.lastReadMessageId;
  const further = markerId
    ? newBeforePage(newest, summary, (reply) => reply.author?.id !== myUserId)
    : newest.hasOlder;
  if (!further) return newest;
  const page = markerId ? await markerPage(list, markerId) : { ...(await list({ afterId: rootId })), hasOlder: false };
  return firstNewMessageId(page.messages, markerId, myUserId) ? page : newest;
}

// Before every message: a page's cursor is compared with the rows' IDs, not
// looked up.
const BEFORE_ALL = "00000000-0000-0000-0000-000000000000";

// A direct message's oldest page. Rows below the retention floor are still
// listed until the sweep takes them, and the log hides them
// (core/channelLog withFloor), so with one the page starts there: a page
// all below it would show nothing. Pinned rows outlive the floor, but a
// direct message has none. The server says of any page after an ID that
// there is more before it.
const oldestPage = async (list: ListPage, floorId: string) => ({
  ...(await list({ afterId: floorId || BEFORE_ALL })),
  hasOlder: false,
});

const markerPage = async (list: ListPage, markerId: string) =>
  (await aroundMarker(list, markerId)) ?? (await list({ afterId: markerId }));

async function aroundMarker(list: ListPage, markerId: string): Promise<ListMessagesResponse | undefined> {
  try {
    const page = await list({ aroundId: markerId });
    // Centred on a thread's root instead: the marker is one of its replies.
    return page.threadRootId ? undefined : page;
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.NotFound) return undefined;
    throw err;
  }
}

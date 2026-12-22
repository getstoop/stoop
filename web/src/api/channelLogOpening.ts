import { Code, ConnectError } from "@connectrpc/connect";
import { startsPastMarker } from "../core/channelLog";
import { firstNewMessageId } from "../core/grouping";
import type {
  ListMessagesRequest,
  ListMessagesResponse,
} from "../gen/stoop/chat/v1/chat_pb";

// The reader as a channel opens: their read marker then ("" for a channel
// never opened), and who they are, their own posts never being new to them.
export type Reader = { markerId: string; myUserId: string | undefined };

// Where a page is asked for: around or after a message, else the newest.
export type Paging = Partial<Pick<ListMessagesRequest, "aroundId" | "afterId">>;
type ListPage = (paging: Paging) => Promise<ListMessagesResponse>;

// The page a channel opens on, given its newest one: that page, unless the
// read marker is older than all of it. Then the page around the marker,
// which has the last message read above the "New messages" line; or the
// page after it, when its message is gone or shows only in a thread. A
// page with nothing new to the reader (quiet rows, their own posts) has no
// line to land on, and the newest page is kept.
export async function openingPage(
  list: ListPage,
  newest: ListMessagesResponse,
  { markerId, myUserId }: Reader,
): Promise<ListMessagesResponse> {
  if (!startsPastMarker(newest, markerId)) return newest;
  const page =
    (await aroundMarker(list, markerId)) ?? (await list({ afterId: markerId }));
  return firstNewMessageId(page.messages, markerId, myUserId) ? page : newest;
}

async function aroundMarker(
  list: ListPage,
  markerId: string,
): Promise<ListMessagesResponse | undefined> {
  try {
    const page = await list({ aroundId: markerId });
    // Centred on a thread's root instead: the marker is one of its replies.
    return page.threadRootId ? undefined : page;
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.NotFound)
      return undefined;
    throw err;
  }
}

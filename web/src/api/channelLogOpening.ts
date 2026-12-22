import { Code, ConnectError } from "@connectrpc/connect";
import { type ReadPosition, startsPastUnread } from "../core/channelLog";
import { firstNewMessageId } from "../core/grouping";
import type {
  ListMessagesRequest,
  ListMessagesResponse,
} from "../gen/stoop/chat/v1/chat_pb";

// The reader as a channel opens: where they stood in it, and who they
// are, their own posts never being new to them.
export type Reader = ReadPosition & { myUserId: string | undefined };

// Where a page is asked for: around or after a message, else the newest.
export type Paging = Partial<Pick<ListMessagesRequest, "aroundId" | "afterId">>;
type ListPage = (paging: Paging) => Promise<ListMessagesResponse>;

// The page a channel opens on, given its newest one: that page, unless the
// first unread message is older than all of it. Then the page around the
// read marker, which has the last message read above the "New messages"
// line; or the page after the marker, when its message is gone or shows
// only in a thread. Rows that are not new to the reader (quiet ones, their
// own) can fill that page, so it goes on to the first that has a new one,
// as far as the newest page.
export async function openingPage(
  list: ListPage,
  newest: ListMessagesResponse,
  reader: Reader,
): Promise<ListMessagesResponse> {
  if (!startsPastUnread(newest, reader)) return newest;
  const newestStart = newest.messages[0].id;
  let page =
    (await aroundMarker(list, reader.afterId)) ??
    (await list({ afterId: reader.afterId }));
  while (!firstNewMessageId(page.messages, reader.afterId, reader.myUserId)) {
    const last = page.messages[page.messages.length - 1]?.id;
    if (!last || last >= newestStart) return newest;
    page = await list({ afterId: last });
  }
  return page;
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

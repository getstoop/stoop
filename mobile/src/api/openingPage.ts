import { Code, ConnectError } from "@connectrpc/connect";
import type { ChannelHeader } from "@stoop/core/channelHeader";
import { firstNewMessageId } from "@stoop/core/grouping";
import { newBeforePage } from "@stoop/core/newBeforePage";
import type { ListMessagesRequest, ListMessagesResponse } from "@stoop/gen/stoop/chat/v1/chat_pb";

// Where a page is asked for: around a message, or after it.
export type Paging = Partial<Pick<ListMessagesRequest, "aroundId" | "afterId">>;
type ListPage = (paging: Paging) => Promise<ListMessagesResponse>;

// The page a channel opens on, given its newest one: that page, unless
// something new to the reader is before it (core/newBeforePage). Then the
// page around the read marker, which has the last message read above the
// "New" line; or the page after it, when its message is gone or shows
// only in a thread. A page with nothing new to the reader (quiet rows,
// their own posts) has no line to land on, and the newest page is kept,
// as it is for a channel never opened, which has no marker.
export async function openingPage(
  list: ListPage,
  newest: ListMessagesResponse,
  { channel, myUserId }: Pick<ChannelHeader, "channel" | "myUserId">,
): Promise<ListMessagesResponse> {
  const markerId = channel.lastReadMessageId;
  if (!markerId || !newBeforePage(newest, channel)) return newest;
  const page = (await aroundMarker(list, markerId)) ?? (await list({ afterId: markerId }));
  return firstNewMessageId(page.messages, markerId, myUserId) ? page : newest;
}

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

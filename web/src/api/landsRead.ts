import type { Message } from "../gen/stoop/chat/v1/message_pb";
import { useConnectionStore } from "../stores/connection";
import { isLive } from "./channelLog";
import { hasAttention } from "./notifications";
import { openThreadRootId } from "./threads";

// Whether a view is drawn at its newest row, so a row landing there is
// on screen: the one line to change for another test of that.
const atNewest = isLive;

// Whether a message is read as it lands on this page: a reply kept in its
// thread while that thread's panel is open, or any other row while its
// channel's timeline is on screen, each with the window's attention and
// only while the view reaches its newest row (atNewest): past a range that
// stops short the row is not drawn. Such a message is shown read at once
// (api/ws.ts messageCreated) and the read hooks tell the server
// (useMarkChannelRead, useMarkThreadRead), whose ChannelRead or
// ThreadRead does the rest. In a conversation the count holds until then
// (api/dms.ts holdCount).
export function readAsItLands(
  message: Pick<Message, "channelId" | "threadRootId" | "inChannel">,
): boolean {
  const { channelId, threadRootId } = message;
  if (threadRootId && !message.inChannel) {
    return (
      threadRootId === openThreadRootId() &&
      hasAttention() &&
      atNewest({ channelId, rootId: threadRootId })
    );
  }
  return (
    channelId === useConnectionStore.getState().activeChannelId &&
    hasAttention() &&
    atNewest({ channelId })
  );
}

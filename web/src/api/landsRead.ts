import type { Message } from "../gen/stoop/chat/v1/message_pb";
import { useConnectionStore } from "../stores/connection";
import { followsNewest } from "./channelLog";
import { hasAttention } from "./notifications";
import { openThreadRootId } from "./threads";

// Whether a view's list follows its newest row (api/channelLogStore.ts
// followsNewest: at its bottom and reaching the newest), so a row landing
// there is brought into view: the one line to change for another test of
// that.
const atNewest = followsNewest;

// Whether a message is read as it lands on this page: a reply kept in its
// thread while that thread's panel is open, or any other row while its
// channel's timeline is on screen, each with the window's attention and
// only while the view's list follows its newest row (atNewest): scrolled
// up, or past a range that stops short, the row is counted on the pill,
// not brought into view, and nothing is held. Such a message is shown read at once
// (api/ws.ts messageCreated) and the read hooks tell the server
// (useMarkChannelRead, useMarkThreadRead), whose ChannelRead or
// ThreadRead does the rest; if that read does not come, the place is set
// right from the server (api/shownRead.ts). In a conversation the count
// holds until then.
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

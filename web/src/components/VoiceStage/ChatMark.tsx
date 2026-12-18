import { useQueryClient } from "@tanstack/react-query";
import { useChannelRecord } from "../../api/dms";
import { isAlerting } from "../../api/unreads";
import { type ChatMarkKind, chatMarkOf } from "./chatButton";

// The room's unread mark for the stage's chat button (chatButton.ts).
export function useChatMark(spaceId: string, channelId: string): ChatMarkKind {
  const queryClient = useQueryClient();
  const { channel } = useChannelRecord(spaceId, channelId);
  if (!channel) return null;
  return chatMarkOf(
    channel.alertCount,
    isAlerting(queryClient, spaceId, channel),
  );
}

// Drawn on the button while the chat is hidden; the button's own name
// and tooltip say what it means.
export function ChatMark({ mark }: { mark: ChatMarkKind }) {
  if (!mark) return null;
  if (mark === "dot") return <span className="pill-dot corner" />;
  return <span className="pill-badge">{mark.count}</span>;
}

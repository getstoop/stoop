import type { ChatMarkKind } from "./chatButton";

// The room's unread mark, drawn on the stage's chat button while the chat
// is hidden; the button's own name and tooltip say what it means.
export function ChatMark({ mark }: { mark: ChatMarkKind }) {
  if (!mark) return null;
  if (mark === "dot") return <span className="chat-mark dot" />;
  return <span className="chat-mark count">{mark.count}</span>;
}

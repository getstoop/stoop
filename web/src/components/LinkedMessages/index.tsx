import { useServerOrigins } from "../../api/queries";
import { linkedMessageCards } from "../../core/linkedMessages";
import { LinkedMessageCard } from "./LinkedMessageCard";

// A card for each link in a message that leads to a message on this
// server. onDismiss, for whoever may delete the message, offers a × on
// each card, which dismisses every link to that message.
// docs/architecture/messaging.md → Links to messages.
export function LinkedMessages({
  content,
  dismissed,
  onDismiss,
}: {
  content: string;
  dismissed: string[];
  onDismiss?: (urls: string[]) => void;
}) {
  const cards = linkedMessageCards(content, useServerOrigins(), dismissed);
  if (cards.length === 0) return null;
  return (
    <div className="link-previews">
      {cards.map(({ target, hrefs }) => (
        <LinkedMessageCard
          key={target.messageId}
          target={target}
          onDismiss={onDismiss && (() => onDismiss(hrefs))}
        />
      ))}
    </div>
  );
}

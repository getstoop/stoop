import { useBlockedIds, useBlockedLoaded } from "../../api/blocks";
import { usePeople } from "../../api/dms";
import { typingKey, typingLine, typingNames } from "../../core/typing";
import { useConnectionStore } from "../../stores/connection";

// "bea is typing…" under the composer, so it never covers the newest
// rows — names resolved from the members list. Nobody the reader blocked
// is named. With threadRootId, only typing in that thread.
export function TypingIndicator({
  channelId,
  spaceId,
  threadRootId,
}: {
  channelId: string;
  spaceId: string;
  threadRootId?: string;
}) {
  const typing = useConnectionStore(
    (s) => s.typing[typingKey(channelId, threadRootId)],
  );
  const members = usePeople(spaceId, channelId);
  const blocked = useBlockedIds();
  // Nobody is named before the block list has had its answer.
  const loaded = useBlockedLoaded();
  const label = typingLine(
    typingNames(typing, members, loaded ? blocked : undefined),
  );
  return (
    <div className="typing-indicator" aria-live="polite">
      {label && <span>{label}</span>}
    </div>
  );
}

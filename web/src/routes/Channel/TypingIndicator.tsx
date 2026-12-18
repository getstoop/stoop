import { useBlockedIds, useBlockedLoaded } from "../../api/blocks";
import { usePeople } from "../../api/dms";
import { typingKey, useConnectionStore } from "../../stores/connection";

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
  const names = Object.keys((loaded && typing) || {})
    .filter((id) => !blocked.has(id))
    .map((id) => members?.find((m) => m.userId === id))
    .filter((m): m is NonNullable<typeof m> => !!m)
    .map((m) => m.displayName || m.username);
  const label =
    names.length === 0
      ? ""
      : names.length === 1
        ? `${names[0]} is typing…`
        : names.length === 2
          ? `${names[0]} and ${names[1]} are typing…`
          : "Several people are typing…";
  return (
    <div className="typing-indicator" aria-live="polite">
      {label && <span>{label}</span>}
    </div>
  );
}

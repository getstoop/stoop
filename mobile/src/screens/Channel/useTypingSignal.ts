import { useState } from "react";
import type { DraftAddress } from "../../api/drafts";
import { useSendClientEvent } from "../../realtime/RealtimeProvider";
import { typingSignal } from "../../realtime/typing";

// A composer's typing signal, for the place it mounted with: the composer
// is keyed by channel and root, so that is the one it keeps.
export function useTypingSignal(spaceId: string, { serverId, channelId, threadRootId }: DraftAddress) {
  const send = useSendClientEvent();
  const [signal] = useState(() =>
    typingSignal((event) => send(serverId, event), { spaceId, channelId, threadRootId }),
  );
  return signal;
}

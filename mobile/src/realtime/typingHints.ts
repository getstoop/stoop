import { type TypingHints, typingKey, withoutExpired, withTyping } from "@stoop/core/typing";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import type { RosterStore } from "./rosterStore";

// How often hints are checked for having run out, while any stand.
const SWEEP_EVERY_MS = 1000;

// Keeps who is typing on one server (core/typing.ts) from its socket's
// events, without the reader, whose own typing on another device is sent
// here too. Each hint runs out on its own; `clear` drops them all.
export function typingHints(store: RosterStore<TypingHints>, serverId: string) {
  let myUserId = "";
  let sweep: ReturnType<typeof setInterval> | undefined;
  const clear = () => {
    clearInterval(sweep);
    sweep = undefined;
    store.set(serverId, undefined);
  };
  const expire = () => {
    const standing = withoutExpired(store.get(serverId) ?? {}, Date.now());
    if (Object.keys(standing).length === 0) clear();
    else store.set(serverId, standing);
  };
  return {
    clear,
    heard: ({ payload }: ServerEvent) => {
      if (payload.case === "ready") myUserId = payload.value.userId;
      if (payload.case !== "userTyping" || payload.value.userId === myUserId) return;
      const { channelId, threadRootId, userId } = payload.value;
      const key = typingKey(channelId, threadRootId);
      store.set(serverId, withTyping(store.get(serverId) ?? {}, key, userId, Date.now()));
      sweep ??= setInterval(expire, SWEEP_EVERY_MS);
    },
  };
}

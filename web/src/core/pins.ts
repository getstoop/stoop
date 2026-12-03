import type { PinnedMessage } from "../gen/stoop/chat/v1/pin_pb";

// What a pin row says of its pin, shared by web's panel and the phone's
// list.

// Who pinned it, after "Pinned by": their display name, else their
// username; "someone" for a pin the server names nobody on.
export function pinnedByName(pin: PinnedMessage): string {
  return pin.pinnedBy?.displayName || pin.pinnedBy?.username || "someone";
}

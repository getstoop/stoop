import { type KindSwitches, kindAlerts } from "../alertPrefs/prefs";
import type { FocusedPlace } from "./focus";

// What a notification would be about, as far as staying quiet goes.
// Where it landed is in an activity item and in a notification's data
// alike, an empty spaceId being a direct message, as the server sends it;
// muted is the item's alone, and is left out by a caller that has
// only the data. Held is do not disturb, the phone's
// switch or the server's account's (src/dnd), a plain answer so whatever
// raises a notification can give it. An empty threadRootId is no thread,
// as the server sends it, and inChannel with a thread is a reply also
// sent to the thread's channel or conversation. Kind is the activity kind and alerts the
// phone's switches for kinds (src/alertPrefs), both plain so a push
// handler can give them from a notification's data; without either the
// kind is not held back. ServerOff is the phone's switch for that
// server's banners (src/alertPrefs), plain too.
export type Arrival = {
  serverId: string;
  spaceId: string;
  channelId: string;
  messageId: string;
  threadRootId?: string;
  inChannel?: boolean;
  muted?: boolean;
  held?: boolean;
  kind?: number;
  alerts?: KindSwitches;
  serverOff?: boolean;
};

// Whether an arrival gets no notification: it came from somewhere muted
// (the server's stamp, so it holds for a space never opened here), do not
// disturb holds it, its kind's or its server's switch is off, or the
// person is reading where it landed. A thread's reply can be quiet only
// on that thread's screen, so it still rings while its channel is the
// screen, except one also sent to a direct message, which landed in the
// conversation too: quiet on either's. Anything else only on its
// channel's. In a thread, and in a
// direct message (one to one, a group or the reader's own notes), only
// what the screen reveals is: one that lands out of view, the reader
// scrolled up, rings as it would with the thread or the conversation off
// screen. A space's channel is quiet wherever the reader is in it.
export function staysQuiet(arrival: Arrival, focused: FocusedPlace | null): boolean {
  if (arrival.muted || arrival.held || arrival.serverOff) return true;
  if (arrival.alerts && arrival.kind !== undefined && !kindAlerts(arrival.alerts, arrival.kind)) return true;
  if (!focused || focused.serverId !== arrival.serverId) return false;
  if (focused.threadRootId) {
    return focused.threadRootId === arrival.threadRootId && focused.reveals(arrival.messageId);
  }
  if (focused.channelId !== arrival.channelId) return false;
  const dm = arrival.spaceId === "";
  if (arrival.threadRootId && !(dm && arrival.inChannel)) return false;
  return !dm || focused.reveals(arrival.messageId);
}

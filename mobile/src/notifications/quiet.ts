import { ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { type KindSwitches, kindAlerts } from "../alertPrefs/prefs";
import type { FocusedPlace } from "./focus";

// What a notification would be about, as far as staying quiet goes.
// Where it landed is in an activity item and in a notification's data
// alike; muted is the item's alone, and is left out by a caller that has
// only the data. Held is do not disturb, the phone's
// switch or the server's account's (src/dnd), a plain answer so whatever
// raises a notification can give it. An empty threadRootId is no thread,
// as the server sends it. Kind is the activity kind and alerts the
// phone's switches for kinds (src/alertPrefs), both plain so a push
// handler can give them from a notification's data; without either the
// kind is not held back. ServerOff is the phone's switch for that
// server's banners (src/alertPrefs), plain too.
export type Arrival = {
  serverId: string;
  channelId: string;
  threadRootId?: string;
  muted?: boolean;
  held?: boolean;
  kind?: number;
  alerts?: KindSwitches;
  serverOff?: boolean;
};

// Whether an arrival gets no notification: it came from somewhere muted
// (the server's stamp, so it holds for a space never opened here), do not
// disturb holds it, its kind's or its server's switch is off, or the
// person is reading where it landed. A thread's reply is quiet only on
// that thread's screen, so it still rings while its channel is the
// screen; anything else is quiet on its channel's. A `dm` item about a
// reply is about one also sent to the conversation, so it is quiet on
// either.
// What it goes by is the place alone: an arrival there is being read as
// it lands, whatever the screen had drawn before it.
export function staysQuiet(
  arrival: Arrival,
  focused: Pick<FocusedPlace, "serverId" | "channelId" | "threadRootId"> | null,
): boolean {
  if (arrival.muted || arrival.held || arrival.serverOff) return true;
  if (arrival.alerts && arrival.kind !== undefined && !kindAlerts(arrival.alerts, arrival.kind)) return true;
  if (!focused || focused.serverId !== arrival.serverId) return false;
  if (arrival.threadRootId && focused.threadRootId === arrival.threadRootId) return true;
  if (arrival.threadRootId && arrival.kind !== ActivityKind.DM) return false;
  return !focused.threadRootId && focused.channelId === arrival.channelId;
}

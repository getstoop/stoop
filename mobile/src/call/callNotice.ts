import type { SavedServer } from "../api/servers";
import type { CallRoom } from "./call";
import type { CallPlace } from "./callBar";

// What Android's notification says of the call, under its "In a call":
// "Porch · The Stoop", the server alone until the room's name has loaded.
export function callNoticeText(place: CallPlace | undefined, server: SavedServer): string {
  return [place?.roomName, server.name].filter(Boolean).join(" · ");
}

// Where a tap on it goes: the link to the room that web's open-in-app
// page would hand over (links/sharedLink.ts), so it opens as a shared
// link to the room does, on its Call side, from whatever is on screen.
export function callNoticeLink(room: CallRoom, server: SavedServer): string {
  const path = `/s/${room.spaceId}/c/${room.channelId}`;
  return `stoop://open?server=${encodeURIComponent(server.origin)}&path=${encodeURIComponent(path)}`;
}

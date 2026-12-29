import { useEffect } from "react";
import { callService } from "../../modules/stoop-call-service";
import type { SavedServer } from "../api/servers";
import type { CallRoom } from "./call";
import { callNoticeLink, callNoticeText } from "./callNotice";
import { useCallPlace } from "./CallPlaceProvider";

// Keeps what Android's notification of the call says in step with the
// call's room and the names of its places, from before it shows (the
// service that shows it is CallProvider's to start and stop). Draws
// nothing, and does nothing on iOS.
export default function CallNotification({ room, server }: { room: CallRoom; server: SavedServer }) {
  const text = callNoticeText(useCallPlace(), server);
  const link = callNoticeLink(room, server);
  useEffect(() => void callService?.describe(text, link), [text, link]);
  return null;
}

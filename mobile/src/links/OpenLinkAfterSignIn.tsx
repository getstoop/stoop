import { useEffect } from "react";
import { acceptTap } from "../notifications/pendingTap";
import { takeKeptLink } from "./linkAfterSignIn";

// Opens the shared link that had to sign in to this server first
// (linkAfterSignIn.ts), from inside the server's layout: mounted with
// the server's screens, so after the terms gate and the email step. It
// leaves the place as a tap, as a link to a saved server is left
// (OpenSharedLink.tsx), and sits before OpenTappedNotification in the
// layout, which opens it as it mounts.
export default function OpenLinkAfterSignIn({ serverId }: { serverId: string }) {
  useEffect(() => {
    const place = takeKeptLink(serverId);
    if (place) acceptTap(null, { serverId, ...place });
  }, [serverId]);

  return null;
}

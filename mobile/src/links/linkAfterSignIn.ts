import type { SharedPlace } from "./sharedLink";

// The place a shared link named on a server the phone had to sign in
// to first, kept by Sign in (screens/SignIn) once the sign-in is saved,
// for that server's screens to open as they mount
// (OpenLinkAfterSignIn.tsx). Outside React, so it outlives the swap to
// the server's layout. Taken once, by its server only. It doesn't run
// out as a waiting link or tap does: the terms gate and the email step
// stand before the server's screens for as long as the person takes
// over them, and the place is where they were going. A newer shared
// link lets it go (OpenSharedLink.tsx).

let kept: { serverId: string; place: SharedPlace } | null = null;

export function keepLink(serverId: string, { spaceId, channelId, threadRootId, messageId }: SharedPlace) {
  kept = { serverId, place: { spaceId, channelId, threadRootId, messageId } };
}

// The place kept, if it is this server's, and it is kept no more.
export function takeKeptLink(serverId: string): SharedPlace | null {
  if (kept?.serverId !== serverId) return null;
  const { place } = kept;
  kept = null;
  return place;
}

export function dropKeptLink() {
  kept = null;
}

import { usePathname, useRouter } from "expo-router";
import { useEffect, useEffectEvent, useState } from "react";
import { acceptTap } from "../notifications/pendingTap";
import { useServers } from "../servers";
import { dropKeptLink } from "./linkAfterSignIn";
import { onLink, takeLink } from "./pendingLink";
import { type SharedLink, sharedPath } from "./sharedLink";

// Opens the shared link the web's open-in-app page handed over
// (pendingLink.ts): once as the app starts, for the link that launched
// it, and then as each is heard. A link to a saved server is opened as
// a tapped notification is, by that server's layout
// (notifications/OpenTappedNotification.tsx): the same swap of servers,
// the same closing of what is in the way, the channel at the message.
// A link to a space asks the Spaces tab for it (src/lastSpace).
// A link to a server this phone isn't signed in to opens Sign in for
// it, carrying the place as web's path (sharedPath), which is opened
// once signed in (linkAfterSignIn.ts). The server is matched by the address the
// link was opened at, so one saved under another address (the LAN's)
// counts as not saved.
export default function OpenSharedLink() {
  const router = useRouter();
  const pathname = usePathname();
  const { servers } = useServers();
  // The link to sign in for, until Sign in is pushed.
  const [signIn, setSignIn] = useState<SharedLink | null>(null);

  const open = useEffectEvent(() => {
    const link = takeLink();
    if (!link) return;
    // The newest link is the one opened: one still kept for a sign-in
    // (behind a gate) is let go.
    dropKeptLink();
    const { origin, ...where } = link;
    const server = servers.find((each) => each.origin === origin);
    if (server) acceptTap(null, { serverId: server.id, ...where });
    else setSignIn(link);
  });

  useEffect(() => {
    open();
    return onLink(open);
  }, []);

  // As the app starts with a server saved, the first screen ("/") is
  // on its way to that server (app/index.tsx), and a Sign in pushed
  // before it gets there is lost; so it waits for the server's screen.
  // With none saved "/" is Welcome, and Sign in opens over it.
  const leaving = pathname === "/" && servers.length > 0;
  useEffect(() => {
    if (!signIn || leaving) return;
    setSignIn(null);
    const { origin, ...where } = signIn;
    router.push({ pathname: "/sign-in", params: { server: origin, link: sharedPath(where) } });
  }, [signIn, leaving, router]);

  return null;
}

import { Redirect, useLocalSearchParams } from "expo-router";
import { normalizeServerUrl } from "../../api/probe";
import SignIn from "../../screens/SignIn";
import { backParam } from "../../screens/SignIn/landing";

// /sign-in?server=<origin>, from Add a server, with &invite=<code> from
// Invite's "Sign in & join", or &back=<path> from a screen's Sign in
// again that wants the person back on it (SignIn/landing.ts), or
// &link=<web's path> from a shared link to a server not signed in to
// (links/OpenSharedLink.tsx), opened once signed in. Without a server to sign
// in to there is nothing here. The check lives in the route, not a
// _layout: a layout's own params don't carry the ?query.
export default function SignInRoute() {
  const { server, invite, back, link } = useLocalSearchParams<{
    server?: string;
    invite?: string;
    back?: string | string[];
    link?: string | string[];
  }>();
  const origin = normalizeServerUrl(server ?? "");
  if (!origin) return <Redirect href="/" />;
  return <SignIn origin={origin} invite={invite || undefined} back={backParam(back)} link={backParam(link)} />;
}

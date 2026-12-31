import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import ActivityProvider from "../../../activity/ActivityProvider";
import OpenCallRoom from "../../../call/OpenCallRoom";
import EmailGated from "../../../email/EmailGated";
import OpenInviteHere from "../../../links/OpenInviteHere";
import OpenLinkAfterSignIn from "../../../links/OpenLinkAfterSignIn";
import OpenTappedNotification from "../../../notifications/OpenTappedNotification";
import { useAskToNotify } from "../../../notifications/permission";
import { CurrentServer, type SavedServer, useServer } from "../../../servers";
import { sessionKey } from "../../../servers/sessionKey";
import TermsGated from "../../../terms/TermsGated";
import { useTheme } from "../../../theme";

// Everything under /s/<id> is one saved server; an ID this phone doesn't
// have goes back to the start. A stack: the four tabs at the bottom of
// it, and a channel or a direct message (/dm) pushed over them, as a
// conversation covers the tab bar in the system's own apps, with room
// for the composer. What is
// under it reads the server from CurrentServer: a screen reached by
// pressing gets none of this layout's route params. The server's
// Activity is held here too (src/activity), with its tab's badge;
// Messages' badge is kept at the root with every server's
// (src/alerts). Activity starts again on a new sign-in, which may be
// another account's on the same ID, as the badges do. The app
// asks to notify when the first server shows
// (src/notifications/permission.ts), and a tapped notification is
// opened from here, on this stack
// (src/notifications/OpenTappedNotification.tsx). So is the call's
// room, when the call bar asked for it from another server
// (src/call/OpenCallRoom.tsx). A shared link that had to sign in
// first is handed to that same opening here, once the gates below are
// passed (src/links/OpenLinkAfterSignIn.tsx).
//
// All of that waits behind the terms gate (src/terms/TermsGated.tsx):
// while this session's account has still to accept the terms of use,
// the gate (src/screens/TermsGate) stands in place of the stack, and
// nothing above is mounted or asked. Then the email step
// (src/email/EmailGated.tsx), the same way, while the server holds the
// account for a confirmed email address.
export const unstable_settings = { anchor: "(tabs)" };

// A channel, its pinned messages, a voice room, a space's reports, a
// space's events, the server's reports about people, a conversation, a
// thread, a profile and the blocked people draw their own header, with
// no navigation bar: a back button, the title's pill and the screen's
// buttons floating over the list, as the composer floats over its foot
// (screens/Channel/ScreenHeader). The stack's own way back still works:
// the swipe from the edge on iOS, the system's back on Android.
const floating = { headerShown: false };

export default function ServerLayout() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const server = useServer(id);
  if (!server) return <Redirect href="/" />;

  return (
    <TermsGated key={sessionKey(server)} server={server}>
      {(asked) => (
        <EmailGated server={server} asked={asked}>
          <ServerStack server={server} />
        </EmailGated>
      )}
    </TermsGated>
  );
}

// The server's screens and what is started with them, once the terms
// gate and the email step have let this session through.
function ServerStack({ server }: { server: SavedServer }) {
  const theme = useTheme();
  useAskToNotify(true);

  return (
    <CurrentServer server={server}>
      <ActivityProvider key={sessionKey(server)} server={server}>
        <OpenLinkAfterSignIn serverId={server.id} />
        <OpenTappedNotification server={server} />
        <OpenInviteHere server={server} />
        <OpenCallRoom serverId={server.id} />
        <Stack
          screenOptions={{
            title: "",
            headerBackButtonDisplayMode: "minimal",
            headerShadowVisible: false,
            headerStyle: { backgroundColor: theme.surface },
            headerTintColor: theme.text,
            contentStyle: { backgroundColor: theme.surface },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="space/[spaceId]/channel/[channelId]/index" options={floating} />
          <Stack.Screen name="space/[spaceId]/channel/[channelId]/thread/[rootId]" options={floating} />
          <Stack.Screen name="space/[spaceId]/channel/[channelId]/pins" options={floating} />
          <Stack.Screen name="space/[spaceId]/channel/[channelId]/members" options={floating} />
          <Stack.Screen name="space/[spaceId]/voice/[channelId]" options={floating} />
          <Stack.Screen name="space/[spaceId]/reports" options={floating} />
          <Stack.Screen name="space/[spaceId]/events" options={floating} />
          <Stack.Screen name="user/[userId]" options={floating} />
          <Stack.Screen name="blocked-people" options={floating} />
          <Stack.Screen name="user-reports" options={floating} />
          <Stack.Screen name="dm/[channelId]/index" options={floating} />
          <Stack.Screen name="dm/[channelId]/people" options={floating} />
          <Stack.Screen name="dm/[channelId]/thread/[rootId]" options={floating} />
          {/* Search draws its own header row too: the back button and the
              field's pill. */}
          <Stack.Screen name="space/[spaceId]/search" options={{ headerShown: false }} />
          {/* New message is a sheet over the tabs, with its own Cancel and
              Start row. */}
          <Stack.Screen name="new-message" options={{ headerShown: false, presentation: "modal" }} />
          {/* Add a space is one too, over the Spaces tab, with its own Cancel. */}
          <Stack.Screen name="add-space" options={{ headerShown: false, presentation: "modal" }} />
          <Stack.Screen name="edit-profile" options={{ title: "Edit profile" }} />
          <Stack.Screen name="delete-account" options={{ title: "Delete account" }} />
        </Stack>
      </ActivityProvider>
    </CurrentServer>
  );
}

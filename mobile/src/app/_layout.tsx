import { DefaultTheme, Stack, ThemeProvider as NavigationTheme } from "expo-router";
import { useMemo } from "react";
import { Platform, StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import AlertPrefsProvider from "../alertPrefs/AlertPrefsProvider";
import AlertsProvider from "../alerts/AlertsProvider";
import BlocksProvider from "../blocks/BlocksProvider";
import CallProvider from "../call/CallProvider";
import CustomEmojiProvider from "../customEmoji/CustomEmojiProvider";
import DndProvider from "../dnd/DndProvider";
import LastSpaceProvider from "../lastSpace/LastSpaceProvider";
import LinkedMessagesProvider from "../linkedMessages/LinkedMessagesProvider";
import OpenInviteLink from "../links/OpenInviteLink";
import OpenSharedLink from "../links/OpenSharedLink";
import NotificationsProvider from "../notifications/NotificationsProvider";
import { logPushKeysCheck } from "../push/devCheck";
import PushProvider from "../push/PushProvider";
import RealtimeProvider from "../realtime/RealtimeProvider";
import { ServersProvider } from "../servers";
import RefreshIdentities from "../servers/RefreshIdentities";
import { ThemeProvider, tokens, useTheme } from "../theme";

// A development build says at launch whether this phone's push keys
// work (src/push/devCheck.ts); a release build does not.
if (__DEV__) void logPushKeysCheck();

// The root of the app. Files under src/app are routes and layouts only,
// a few lines each; the screens they show live in src/screens. Gestures
// (the picture viewer's) need their root view around everything. What
// arrives on any saved server's socket rings from here (src/notifications),
// and every server's badges are kept here (src/alerts), for its
// Activity and Messages tabs and, the totals added up, for the app's
// icon. Do not disturb is held here as well (src/dnd): the phone's one
// switch, and each server's account's; so are the kinds the phone
// alerts about (src/alertPrefs), each server's push subscription
// (src/push), the space each server's Spaces tab
// last showed (src/lastSpace), and who the account has blocked on each
// server (src/blocks), each server's custom emoji
// (src/customEmoji), and the messages that links in others lead to, for
// their words and cards (src/linkedMessages). Each server's name, icon
// and description are asked for again as its socket connects
// (src/servers/RefreshIdentities.tsx). The voice call is held here too (src/call),
// so it outlives the room's screen. The keyboard's place is followed frame by
// frame under KeyboardProvider (react-native-keyboard-controller), for
// what rides up with it (the channel's composer); without its preload,
// which raises a hidden keyboard at launch that the screens still
// listening to the system's keyboard events would hear.
export default function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <KeyboardProvider preload={false}>
        <ThemeProvider>
          <ServersProvider>
            <RealtimeProvider>
              <RefreshIdentities />
              <CallProvider>
                <DndProvider>
                  <AlertPrefsProvider>
                    <PushProvider>
                      <LastSpaceProvider>
                        <BlocksProvider>
                          <CustomEmojiProvider>
                            <LinkedMessagesProvider>
                              <AlertsProvider>
                                <NotificationsProvider>
                                  <RootStack />
                                </NotificationsProvider>
                              </AlertsProvider>
                            </LinkedMessagesProvider>
                          </CustomEmojiProvider>
                        </BlocksProvider>
                      </LastSpaceProvider>
                    </PushProvider>
                  </AlertPrefsProvider>
                </DndProvider>
              </CallProvider>
            </RealtimeProvider>
          </ServersProvider>
        </ThemeProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});

// A shared link handed over by the web's open-in-app page is opened
// from beside the stack (src/links).
//
// One stack for now, with the platform's own back button and gesture.
// The header carries no title: each screen puts its heading in its body.
// The server switcher is a sheet, as tall as its list.
//
// The navigator is told the theme too. It takes light or dark from its own
// theme, not from the system's setting, and puts that on every navigation
// bar: left at its default (light), a dark theme's bar buttons were light
// Liquid Glass. Its colours are what it paints behind a screen that is
// still arriving.
function RootStack() {
  const theme = useTheme();
  const navigation = useMemo(
    () => ({
      ...DefaultTheme,
      dark: theme.scheme === "dark",
      colors: {
        primary: theme.accent,
        background: theme.surface,
        card: theme.surface,
        text: theme.text,
        border: theme.border,
        notification: theme.danger,
      },
    }),
    [theme],
  );

  return (
    <NavigationTheme value={navigation}>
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
        <Stack.Screen name="index" options={{ headerShown: false }} />
        {/* A server arrives with no motion of the stack's on Android,
            the first one or one swapped for another (the switcher, the
            You tab, a link or a notification for another server): its
            own motion for a swap slides the two across each other, and
            its fade dips to the window behind. The server's channels
            fade in by themselves. On iOS the switcher's swap happens
            under its closing sheet. */}
        <Stack.Screen
          name="s/[id]"
          options={{ headerShown: false, animation: Platform.OS === "android" ? "none" : undefined }}
        />
        <Stack.Screen
          name="servers"
          options={{
            headerShown: false,
            presentation: "formSheet",
            sheetAllowedDetents: "fitToContents",
            sheetGrabberVisible: true,
            // iOS rounds a sheet's top itself; Android's is square unless told.
            sheetCornerRadius: Platform.OS === "android" ? tokens.radiusLg : undefined,
            contentStyle: { backgroundColor: theme.panel },
          }}
        />
      </Stack>
      <OpenSharedLink />
      <OpenInviteLink />
    </NavigationTheme>
  );
}

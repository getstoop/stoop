import { useNavigation, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PlusIcon } from "../../components/Icons";
import { type SavedServer, useServers } from "../../servers";
import { type ServerNavigation, swapServer } from "../../servers/swapServer";
import { useWaiting } from "../../servers/useWaiting";
import { type Theme, tokens, useTheme } from "../../theme";
import ServerRow from "./ServerRow";

// The server switcher: a sheet over a server's tabs, opened from the
// server chip by the tab bar (components/ServerChip.tsx), listing every
// server on this phone, the current one ticked, each other one with a badge for
// what is waiting there or a note that its sign-in has ended. Each is
// asked once, when the sheet opens.

// The most of the window's height the sheet's content takes. The sheet
// is as tall as its content (app/_layout.tsx) and nothing limits how
// many servers are saved, so content that would be taller stops here
// and scrolls. Short of the whole window: the system adds the bottom
// inset on iOS and stops a sheet under the status bar, and content
// taller than the sheet is cut off, not scrolled.
const MAX_HEIGHT = 0.75;

// How long Android's sheet takes to slide out (the system's own length
// for an animation, which the sheet is left at), which a switch of
// server waits for.
const ANDROID_SHEET_OUT_MS = 300;

export default function ServerSwitcher({ current }: { current?: string }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const styles = makeStyles(theme);
  const router = useRouter();
  const { servers, switchTo } = useServers();
  const navigation = useNavigation<ServerNavigation>();
  const { waiting } = useWaiting(servers, current);
  const going = useRef(false);
  // Whether there are more servers than fit. Found from the content's
  // own height, laid out with no limit first.
  const [scrolls, setScrolls] = useState(false);
  const limit = Math.round(height * MAX_HEIGHT);

  // The sheet closes before the app moves on: a screen pushed from inside
  // a sheet would open inside it. On iOS another server replaces the
  // screen under the sheet first, so the sheet closes onto it, swapped in
  // place. Replaced after, the old server went blank behind the closing
  // sheet. Android can't do both at once: with the screen under it
  // replaced, its sheet is gone in an instant, so there the sheet slides
  // out over the old server and the swap waits for it. The server is put
  // first only once the sheet is going, so the list doesn't reorder in
  // view.
  const open = (server: SavedServer) => {
    const ended = waiting[server.id]?.state === "ended";
    if (server.id !== current && !ended) {
      const swap = () => {
        swapServer(navigation, server.id);
        switchTo(server.id);
      };
      if (Platform.OS === "android") {
        // Once: a second row pressed as the sheet goes would close the
        // server under it and swap twice.
        if (going.current) return;
        going.current = true;
        router.back();
        setTimeout(swap, ANDROID_SHEET_OUT_MS);
        return;
      }
      swapServer(navigation, server.id);
      router.back();
      switchTo(server.id);
      return;
    }
    router.back();
    if (ended) router.push({ pathname: "/sign-in", params: { server: server.origin } });
  };

  const addServer = () => {
    router.back();
    router.push("/add-server");
  };

  // Room under Add a server. iOS adds the bottom inset under a sheet
  // that fits its content, so little is needed there, until the content
  // scrolls: then the scroll view is stretched over that inset as well
  // and its end is cut off by as much, which the padding makes up.
  const paddingBottom = Platform.OS === "ios" ? (scrolls ? insets.bottom + 8 : 8) : insets.bottom + 16;

  // The whole sheet is the scroll view, title and Add a server with
  // it: a scroll view anywhere else in an iOS sheet is found by the
  // sheet and stretched over all of it, over the title and whatever
  // follows the list. It scrolls only once there are more servers than
  // fit. Until then it is a sheet with rows in it: Android's sheet gives
  // every drag that starts on a nested scrolling view to that view, one
  // with nothing to scroll included, which would hold the sheet still
  // under a finger. The limit arrives with the two switches, and
  // Android's sheet finds its scroll view when it is laid out again at
  // the new height.
  return (
    <ScrollView
      style={[styles.sheet, scrolls && { maxHeight: limit }]}
      contentContainerStyle={[styles.content, { paddingBottom }]}
      scrollEnabled={scrolls}
      nestedScrollEnabled={scrolls}
      onContentSizeChange={(_, contentHeight) => setScrolls(contentHeight > limit)}
      testID="server-switcher-sheet"
    >
      <Text style={styles.title} accessibilityRole="header">
        Servers
      </Text>
      {servers.map((server) => (
        <ServerRow
          key={server.id}
          server={server}
          current={server.id === current}
          waiting={waiting[server.id]}
          onPress={() => open(server)}
        />
      ))}
      <View style={styles.divider} />
      <Pressable
        accessibilityRole="button"
        onPress={addServer}
        style={({ pressed }) => [styles.add, pressed && styles.pressed]}
      >
        <View style={styles.addTile}>
          <PlusIcon color={theme.accent} />
        </View>
        <Text style={styles.addLabel}>Add a server</Text>
      </Pressable>
    </ScrollView>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // No taller than its content: a scroll view grows to fill otherwise.
    sheet: {
      flexGrow: 0,
      // Rounded as the sheet is (app/_layout.tsx), so this fill doesn't
      // square Android's corners off again.
      borderTopLeftRadius: tokens.radiusLg,
      borderTopRightRadius: tokens.radiusLg,
      backgroundColor: theme.panel,
    },
    content: {
      paddingTop: 20,
      paddingHorizontal: 8,
    },
    title: {
      marginHorizontal: 12,
      marginBottom: 8,
      color: theme.text,
      fontSize: tokens.textLg,
      fontWeight: "700",
    },
    divider: {
      height: 1,
      marginVertical: 8,
      marginHorizontal: 12,
      backgroundColor: theme.border,
    },
    add: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 56,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusMd,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    addTile: {
      width: 40,
      height: 40,
      borderRadius: 10,
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: theme.border,
      alignItems: "center",
      justifyContent: "center",
    },
    addLabel: {
      color: theme.accent,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
  });
}

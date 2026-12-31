import { Code, ConnectError } from "@connectrpc/connect";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { Alert, AppState, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, LayoutAnimationConfig } from "react-native-reanimated";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { hostOf } from "../../api/probe";
import { sessionToken } from "../../api/servers";
import { loadSpaces, touchesSpaces } from "../../api/spaces";
import TabRowOverlay from "../../components/TabRowOverlay";
import Skeleton from "../../components/Skeleton";
import SkeletonPulse from "../../components/SkeletonPulse";
import TabNotice from "../../components/TabNotice";
import { usePushOnce } from "../../hooks/usePushOnce";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { sessionKey } from "../../servers/sessionKey";
import { type Theme, tokens, useTheme } from "../../theme";
import Pane, { type KeptPanes } from "./Pane";
import PaneScroll from "./PaneScroll";
import PaneSkeleton from "./PaneSkeleton";
import Rail from "./Rail";
import RailSkeleton from "./RailSkeleton";
import { afterLoad, pullSaysUnreached, withoutSpace } from "./reloads";
import { useQuietReload } from "./useQuietReload";
import { useSelectedSpace } from "./useSelectedSpace";

// The Spaces tab, three levels at once: the server across the top (its
// header opens the switcher), the spaces this account is in on it down
// a rail at the left, with what is waiting in each, and the selected
// space's channels in the pane that fills the rest; the space is the
// one last picked on this server (./useSelectedSpace.ts). The spaces are
// loaded on opening and on a pull of the pane, and again, while the tab
// is in sight, on coming back to the app and, after a moment's quiet,
// whenever the realtime socket says something in one of them changed,
// or one came or went; out of sight (under a channel, behind another
// tab) a change is remembered and reloaded once on return. A reload
// that fails keeps the list already shown: the first load and Try
// again say the server couldn't be reached in its place, and a pull
// says so over it. The rail's last button, and
// a button in the pane of a server with no spaces yet, open Add a space
// (../AddSpace), which asks for the space it joins (the store's `ask`).

type State =
  | { state: "loading" }
  | { state: "ready"; token: string; spaces: Space[] }
  // As the You tab: only the server saying the session is over
  // counts as signed out.
  | { state: "ended" }
  | { state: "failed" };

export default function Spaces({ server }: { server: SavedServer }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(theme);
  const signInAgain = useSignInAgain(server.origin);
  const router = useRouter();
  const pushOnce = usePushOnce();
  const addSpace = () =>
    pushOnce(() => router.push({ pathname: "/s/[id]/add-space", params: { id: server.id } }));
  const [list, setList] = useState<State>({ state: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const spaces = list.state === "ready" ? list.spaces : undefined;
  // What each space's pane last showed, while the tab shows this
  // session: someone else signing in to the server starts afresh.
  const session = sessionKey(server);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new map per session.
  const kept = useMemo<KeptPanes>(() => new Map(), [session]);

  const load = useCallback(async () => {
    const token = await sessionToken(server.id).catch(() => null);
    if (!token) return { state: "ended" } as const;
    try {
      return { state: "ready", token, spaces: await loadSpaces(server.origin, token) } as const;
    } catch (err) {
      return err instanceof ConnectError && err.code === Code.Unauthenticated
        ? ({ state: "ended" } as const)
        : ({ state: "failed" } as const);
    }
  }, [server]);

  // As the Messages tab: only the latest load started is shown, and
  // leaving the screen makes none the latest.
  // A load overtaken by a later one is done only when that one is, so
  // whoever waits on it (a linked space, ./useSelectedSpace.ts) reads
  // the list the latest load left. It resolves to whether that load
  // couldn't reach the server, which a pull says.
  const latest = useRef(0);
  const newest = useRef<Promise<boolean> | null>(null);
  const refresh = useCallback(() => {
    const mine = ++latest.current;
    const run: Promise<boolean> = load().then((next) => {
      if (mine === latest.current) {
        setList((shown) => afterLoad(shown, next));
        return next.state === "failed";
      }
      const newer = newest.current;
      return newer && newer !== run ? newer : false;
    });
    newest.current = run;
    return run;
  }, [load]);

  // The reader left a space from its pane: off the rail at once, then
  // the list as the server has it.
  const left = useCallback(
    (spaceId: string) => {
      setList((shown) => withoutSpace(shown, spaceId));
      void refresh();
    },
    [refresh],
  );

  const { settled, selected, select } = useSelectedSpace(server.id, spaces, refresh);
  const space = spaces?.find((one) => one.id === selected);

  const quiet = useQuietReload(refresh);
  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener("change", (state) => state === "active" && quiet.now());
    return () => {
      latest.current++;
      sub.remove();
    };
  }, [refresh, quiet]);

  const end = useCallback(() => {
    latest.current++;
    quiet.cancel();
    setList({ state: "ended" });
  }, [quiet]);
  useServerEvents(server.id, (event) => {
    if (event.payload.case === "credentialRevoked") end();
    else if (touchesSpaces(event)) quiet.soon();
  });

  const retry = async () => {
    setList({ state: "loading" });
    await refresh();
  };

  const pull = async () => {
    setRefreshing(true);
    const failed = await refresh();
    setRefreshing(false);
    if (pullSaysUnreached(list, failed)) Alert.alert(`Couldn't reach ${hostOf(server.origin)}.`);
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {/* Until the remembered space is read too: no space is picked without it. */}
      {(list.state === "loading" || (list.state === "ready" && !settled)) && (
        // The pane's surface is there from the start, around its
        // skeleton, which draws only after a moment (components/Skeleton):
        // a quick load goes from the bare pane to its channels. One pulse
        // for the rail's blocks and the pane's, and one "Loading" said.
        <SkeletonPulse>
          <View style={styles.body}>
            <Skeleton silent>
              <RailSkeleton />
            </Skeleton>
            <View style={styles.pane}>
              <Skeleton style={styles.fill}>
                <PaneSkeleton header />
              </Skeleton>
            </View>
          </View>
        </SkeletonPulse>
      )}
      {list.state === "ended" && (
        <TabNotice
          message={`Your sign-in to ${server.name} has ended. Sign in again to carry on.`}
          action={{
            label: "Sign in again",
            onPress: signInAgain,
          }}
        />
      )}
      {list.state === "failed" && (
        <TabNotice
          message={`Couldn't reach ${hostOf(server.origin)}.`}
          action={{ label: "Try again", onPress: retry }}
        />
      )}
      {list.state === "ready" && settled && (
        // Measures the safe area where the body is, so the rail and the
        // pane know what lies over their bottom (./useBottomObstruction.ts).
        <SafeAreaProvider style={styles.body}>
          <Rail
            spaces={list.spaces}
            selected={selected}
            origin={server.origin}
            token={list.token}
            onSelect={select}
            onAdd={addSpace}
          />
          <View style={styles.pane}>
            {space ? (
              // One pane per space, so a space picked starts from its
              // own channels (those it last showed, or its loading
              // state), never the last one's. It
              // fades in over the pane's surface, which softens the
              // change of space (at once under Reduce Motion); not the
              // first one, which takes the tab's skeleton's place as it
              // is (its own skeleton drawn at once if the tab's was).
              <LayoutAnimationConfig skipEntering>
                <Animated.View key={space.id} entering={FadeIn.duration(tokens.dur)} style={styles.fill}>
                  <Pane
                    server={server}
                    space={space}
                    kept={kept}
                    onReloadSpaces={refresh}
                    onLeft={left}
                    onSpaceChanged={quiet.soon}
                    onEnded={end}
                  />
                </Animated.View>
              </LayoutAnimationConfig>
            ) : (
              <PaneScroll refreshing={refreshing} onRefresh={pull}>
                <Text style={styles.empty}>You're not in any spaces here yet.</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={addSpace}
                  testID="add-space-empty"
                  style={({ pressed }) => [styles.add, pressed && styles.pressed]}
                >
                  <Text style={styles.addLabel}>Add a space</Text>
                </Pressable>
              </PaneScroll>
            )}
          </View>
        </SafeAreaProvider>
      )}
      <TabRowOverlay />
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    fill: {
      flex: 1,
    },
    // The rail sits on the canvas; the pane is a
    // surface laid over its corner.
    screen: {
      flex: 1,
      backgroundColor: theme.canvas,
    },
    body: {
      flex: 1,
      flexDirection: "row",
    },
    pane: {
      flex: 1,
      borderTopWidth: 1,
      borderLeftWidth: 1,
      borderColor: theme.border,
      borderTopLeftRadius: tokens.radiusXl,
      backgroundColor: theme.surface,
      overflow: "hidden",
    },
    // With the scroll's own 4 and 8, the pane's 20.
    empty: {
      marginTop: 16,
      marginHorizontal: 12,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
    // As a notice's button (components/TabNotice.tsx), under the line.
    add: {
      height: 50,
      marginTop: 16,
      marginHorizontal: 12,
      borderRadius: tokens.radiusMd,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.accent,
    },
    pressed: {
      opacity: 0.85,
    },
    addLabel: {
      color: theme.onAccent,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
  });
}

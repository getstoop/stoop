import { InstanceRole } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { loadSignedInMe, type SignedInMe } from "../../api/me";
import { hostOf } from "../../api/probe";
import { APP_VERSION } from "../../appVersion";
import Section from "../../components/Section";
import TabRowOverlay from "../../components/TabRowOverlay";
import TabNotice from "../../components/TabNotice";
import { useBlockedPeople } from "../../blocks/BlocksProvider";
import { useDndSwitch } from "../../dnd/DndProvider";
import { usePushOnce } from "../../hooks/usePushOnce";
import { useServerChipRoom } from "../../hooks/useServerChipRoom";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import { useRefused } from "../../notifications/useRefused";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import { type SavedServer, useServers } from "../../servers";
import { useWaiting } from "../../servers/useWaiting";
import { type Theme, themeList, useTheme, useThemeName } from "../../theme";
import { userReportsRoute } from "../Channel/routes";
import { useUserReports } from "../UserReports/useUserReports";
import Identity from "./Identity";
import ServersSection from "./ServersSection";
import SettingRow from "./SettingRow";
import SignOutButton from "./SignOutButton";

// The You tab: who you are on the current server, every server on this
// phone, the reports about people for a server admin, the people
// blocked on the current one, the way to delete the account there, what
// is set on the
// phone, and signing out. Loaded on opening, on a pull,
// on coming back to it or the app, and a moment after the socket says this
// account's username or avatar changed (a server sends no event for its
// name or pronouns). It stays mounted under the other tabs and anything
// pushed over it; off screen, the app and the socket set off no loads,
// since coming back to it loads anyway. What is set on this phone needs no
// server, so it stays when the server can't say who you are, and so does
// the way out.

const RELOAD_DELAY_MS = 300;

// Failed: never loaded; a later load that fails keeps what was shown.
type State = { state: "loading" } | SignedInMe;

export default function You({ server }: { server: SavedServer }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const chipRoom = useServerChipRoom();
  const styles = makeStyles(theme);
  const router = useRouter();
  const signInAgain = useSignInAgain(server.origin);
  const pushOnce = usePushOnce();
  const [view, setView] = useState<State>({ state: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [themeName] = useThemeName();
  const themeLabel = themeList.find((t) => t.name === themeName)?.label ?? themeName;
  const [dnd] = useDndSwitch();
  const refused = useRefused();
  const blockedCount = useBlockedPeople(server.id)?.length ?? 0;

  const { servers } = useServers();
  const { waiting, refresh: refreshWaiting } = useWaiting(servers, server.id);

  // As the Messages tab: only the latest load started is shown, and
  // leaving the screen makes none the latest.
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    const next = await loadSignedInMe(server);
    if (mine !== latest.current) return;
    setView((held) => (next.state === "failed" && held.state === "ready" ? held : next));
  }, [server]);

  // Coming back into view: from another tab, or from Edit with what was
  // just saved, which no event says (a name, pronouns). This is also what
  // catches up on everything skipped while it was off screen.
  const focused = useIsFocused();
  const onScreen = useRef(focused);
  useEffect(() => {
    if (focused && !onScreen.current) {
      refresh();
      refreshWaiting();
    }
    onScreen.current = focused;
  }, [focused, refresh, refreshWaiting]);

  const reload = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active" || !onScreen.current) return;
      refresh();
      refreshWaiting();
    });
    return () => {
      latest.current++;
      sub.remove();
      clearTimeout(reload.current);
    };
  }, [refresh, refreshWaiting]);

  // One change to this account arrives once per space it is in, so a
  // moment's quiet goes before one reload. Ready follows a reconnect.
  const meId = view.state === "ready" ? view.user.id : "";

  // A server admin's way to the reports about people, always shown for
  // one, with how many are open (screens/UserReports).
  const admin = view.state === "ready" && view.user.role === InstanceRole.ADMIN;
  const { load: userReports, refresh: refreshUserReports } = useUserReports(server, admin, focused);
  useServerEvents(server.id, (event) => {
    // Costs no load, so it doesn't wait to be on screen.
    if (event.payload.case === "credentialRevoked") {
      latest.current++;
      clearTimeout(reload.current);
      setView({ state: "ended" });
      return;
    }
    if (!onScreen.current) return;
    const { payload } = event;
    if (payload.case !== "ready" && !(payload.case === "memberUpdated" && payload.value.userId === meId)) return;
    clearTimeout(reload.current);
    reload.current = setTimeout(refresh, RELOAD_DELAY_MS);
  });

  const pull = async () => {
    setRefreshing(true);
    // The spinner is this tab's own: one unreachable server mustn't hold it.
    refreshWaiting();
    if (admin) void refreshUserReports();
    await refresh();
    setRefreshing(false);
  };

  const retry = async () => {
    setView({ state: "loading" });
    await refresh();
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: CONTENT_PADDING + chipRoom }]}
        // The system's tab bar and the server chip in its slot lie over
        // the foot of the screen, and the tabs' own setting keeps the
        // content clear of them only once it is taller than this scroll
        // view: a page a little shorter ended under them and couldn't
        // be scrolled out. Always, then.
        contentInsetAdjustmentBehavior="always"
        scrollIndicatorInsets={{ bottom: chipRoom }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} tintColor={theme.textMuted} />}
      >
        {view.state === "loading" && <ActivityIndicator style={styles.loading} color={theme.textMuted} />}
        {view.state === "ended" && (
          <TabNotice
            flush
            message={`Your sign-in to ${server.name} has ended. Sign in again to carry on.`}
            action={{
              label: "Sign in again",
              onPress: signInAgain,
            }}
          />
        )}
        {view.state === "failed" && (
          <TabNotice
            flush
            message={`Couldn't reach ${hostOf(server.origin)}. You're still signed in.`}
            action={{ label: "Try again", onPress: retry }}
          />
        )}
        {view.state === "ready" && (
          <Identity
            user={view.user}
            server={server}
            token={view.token}
            onEdit={() =>
              pushOnce(() => router.push({ pathname: "/s/[id]/edit-profile", params: { id: server.id } }))
            }
          />
        )}
        <ServersSection current={server} waiting={waiting} />
        {/* What is set on the current server alone, under its name. */}
        <Section title={server.name}>
          {admin && (
            <SettingRow
              label="Reports"
              // The open cases about people, in a pill; nothing for none.
              count={userReports.state === "ready" ? userReports.reports.length : 0}
              testID="user-reports-row"
              onPress={() => pushOnce(() => router.push(userReportsRoute(server.id)))}
            />
          )}
          <SettingRow
            label="Blocked people"
            // The count once anyone is; nothing for none, or not yet known.
            value={blockedCount > 0 ? String(blockedCount) : ""}
            divided={admin}
            testID="blocked-people-row"
            onPress={() =>
              pushOnce(() => router.push({ pathname: "/s/[id]/blocked-people", params: { id: server.id } }))
            }
          />
          <SettingRow
            label="Delete account"
            danger
            divided
            testID="delete-account-row"
            onPress={() =>
              pushOnce(() => router.push({ pathname: "/s/[id]/delete-account", params: { id: server.id } }))
            }
          />
        </Section>
        <Section title="This phone">
          <SettingRow
            label="Theme"
            value={themeLabel}
            testID="theme-row"
            onPress={() => pushOnce(() => router.push("/theme"))}
          />
          <SettingRow
            label="Notifications"
            // Refused outranks do not disturb: nothing shows either way.
            value={refused ? "Off" : dnd.on ? "Do not disturb" : "On"}
            divided
            testID="notifications-row"
            onPress={() => pushOnce(() => router.push("/notifications"))}
          />
          <SettingRow
            label="About"
            value={APP_VERSION}
            divided
            testID="about-row"
            onPress={() => pushOnce(() => router.push("/about"))}
          />
        </Section>
        <SignOutButton server={server} />
      </ScrollView>
      <TabRowOverlay />
    </View>
  );
}

// Under the last of the content, before the room the server chip or
// the tab bar's rounded top takes (hooks/useServerChipRoom.ts).
const CONTENT_PADDING = 16;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    // The identity's height, so the rows don't move when it arrives.
    loading: {
      height: 64,
    },
    content: {
      gap: 16,
      paddingTop: 8,
      paddingHorizontal: 16,
    },
  });
}

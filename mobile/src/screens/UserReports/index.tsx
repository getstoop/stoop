import { Code, ConnectError } from "@connectrpc/connect";
import { type UserReport, UserReportOutcome } from "@stoop/gen/stoop/chat/v1/report_pb";
import { useIsFocused, useRouter } from "expo-router";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { errorText, unreached } from "../../api/errors";
import { hostOf } from "../../api/probe";
import { USER_REPORTS_PAGE, resolveUserReport } from "../../api/userReports";
import { usePushOnce } from "../../hooks/usePushOnce";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import EdgeFade from "../Channel/EdgeFade";
import { profileRoute } from "../Channel/routes";
import ScreenHeader, { useHeaderClearance } from "../Channel/ScreenHeader";
import Unavailable from "../Channel/Unavailable";
import { LIST_PAD } from "../Reports/ReportCopy";
import ReportsTitle from "../Reports/ReportsTitle";
import UserReportCard from "./UserReportCard";
import {
  DEACTIVATE_BODY,
  deactivatedNotice,
  deactivateTitle,
  failureShownOn,
  userReportsSubtitle,
} from "./userReportRules";
import { useUserReports } from "./useUserReports";

// How long the notice after a deactivation stays, as the channel's.
const NOTICE_MS = 4000;

// The server's open reports about people, for its admins: web's server
// settings → Reports, Open, as a screen pushed over the tabs. Reached
// from the You tab's Reports row, a person report's Activity row and its
// notification. The same floating header and cards as a space's Reports
// screen (screens/Reports), one card per case, newest first, at most a
// hundred. Closed cases are web's alone.
//
// Dismiss closes a case; Deactivate account asks first, then has the
// server deactivate the account and close the case, and a notice says
// so. One action per case at a time; a refusal (the last active admin)
// is said on its card, and the list is asked for again after every
// action. The sign-in ended, the reports not the reader's (no longer a
// server admin) and the server out of reach are said in the list's place.
export default function UserReports({ server }: { server: SavedServer }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderClearance();
  const router = useRouter();
  const focused = useIsFocused();
  const pushOnce = usePushOnce();
  const signInAgain = useSignInAgain(server.origin);
  const { load, refresh, retry } = useUserReports(server, true, focused);
  const ready = load.state === "ready" ? load : null;
  const [refreshing, setRefreshing] = useState(false);

  // The cases an action is out for (`acting`, read at once so a second
  // press does nothing, `busy` as drawn), whether Deactivate's question
  // is up, the last action that failed, and the notice after a
  // deactivation.
  const acting = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const asking = useRef(false);
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);
  // A notice is a failure, in the danger colour, unless it is `done`.
  const [notice, setNotice] = useState<{ text: string; done: boolean } | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // An answer can come after the screen has gone.
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
      clearTimeout(noticeTimer.current);
    },
    [],
  );
  const token = ready?.token ?? "";

  const show = useCallback((text: string, done: boolean) => {
    clearTimeout(noticeTimer.current);
    setNotice({ text, done });
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  }, []);

  const act = useCallback(
    async (report: UserReport, outcome: UserReportOutcome) => {
      if (!token || acting.current.has(report.id)) return;
      acting.current.add(report.id);
      setBusy(new Set(acting.current));
      setFailed(null);
      try {
        await resolveUserReport(server.origin, token, report.id, outcome);
        if (alive.current && outcome === UserReportOutcome.DEACTIVATE) {
          show(deactivatedNotice(report.subject?.username ?? ""), true);
        }
      } catch (err) {
        if (!alive.current) return;
        const ended = err instanceof ConnectError && err.code === Code.Unauthenticated;
        setFailed({
          id: report.id,
          text: ended
            ? `Your sign-in to ${server.name} has ended.`
            : unreached(err)
              ? `Couldn't reach ${hostOf(server.origin)}.`
              : errorText(err),
        });
      }
      await refresh();
      acting.current.delete(report.id);
      if (alive.current) setBusy(new Set(acting.current));
    },
    [token, server.origin, server.name, refresh, show],
  );

  // A failure whose card the list shown no longer holds (another admin
  // closed the case meanwhile, whichever reload said so) is said in the
  // notice instead, where it can still be read.
  useEffect(() => {
    if (!failed || !ready || failureShownOn(failed.id, ready) === "card") return;
    setFailed(null);
    show(failed.text, false);
  }, [failed, ready, show]);

  const dismiss = useCallback((report: UserReport) => void act(report, UserReportOutcome.DISMISS), [act]);

  const deactivate = useCallback(
    (report: UserReport) => {
      if (asking.current || acting.current.has(report.id)) return;
      asking.current = true;
      const done = () => {
        asking.current = false;
      };
      Alert.alert(
        deactivateTitle(report.subject?.username ?? ""),
        DEACTIVATE_BODY,
        [
          { text: "Cancel", style: "cancel", onPress: done },
          {
            text: "Deactivate",
            style: "destructive",
            onPress: () => {
              done();
              void act(report, UserReportOutcome.DEACTIVATE);
            },
          },
        ],
        { cancelable: true, onDismiss: done },
      );
    },
    [act],
  );

  const profile = useCallback(
    (report: UserReport) => {
      const userId = report.subject?.id;
      if (userId) pushOnce(() => router.push(profileRoute(server.id, userId)));
    },
    [pushOnce, router, server.id],
  );

  const pull = async () => {
    setRefreshing(true);
    await refresh();
    if (alive.current) setRefreshing(false);
  };

  let body: ReactNode;
  if (load.state === "loading") {
    body = <ActivityIndicator style={[styles.spinner, { marginTop: headerHeight + 24 }]} color={theme.textMuted} />;
  } else if (load.state === "ended") {
    body = (
      <Unavailable
        message={`Your sign-in to ${server.name} has ended. Sign in again to carry on.`}
        action={{ label: "Sign in again", onPress: signInAgain }}
      />
    );
  } else if (load.state === "gone") {
    body = <Unavailable message="This server's reports aren't open to you." />;
  } else if (load.state === "failed") {
    body = (
      <Unavailable message={`Couldn't reach ${hostOf(server.origin)}.`} action={{ label: "Try again", onPress: retry }} />
    );
  } else {
    const { reports } = load;
    body = (
      <FlatList
        testID="user-reports-list"
        data={reports}
        keyExtractor={(report) => report.id}
        renderItem={({ item }) => (
          <UserReportCard
            report={item}
            origin={server.origin}
            token={load.token}
            busy={busy.has(item.id)}
            error={failed?.id === item.id ? failed.text : null}
            onProfile={profile}
            onDismiss={dismiss}
            onDeactivate={deactivate}
          />
        )}
        ItemSeparatorComponent={Gap}
        ListHeaderComponent={
          reports.length >= USER_REPORTS_PAGE ? (
            <Text style={styles.latest}>Showing the latest {USER_REPORTS_PAGE}.</Text>
          ) : undefined
        }
        ListEmptyComponent={<Text style={styles.empty}>Nothing is waiting for review.</Text>}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={pull}
            tintColor={theme.textMuted}
            progressViewOffset={headerHeight}
          />
        }
        contentContainerStyle={{ padding: LIST_PAD, paddingTop: headerHeight, paddingBottom: insets.bottom + 16 }}
      />
    );
  }

  return (
    <View style={styles.screen} testID="user-reports-screen">
      {body}
      <EdgeFade edge="top" height={insets.top + 20} />
      <ScreenHeader
        title={<ReportsTitle subtitle={ready ? userReportsSubtitle(server.name, ready.reports.length) : undefined} />}
      />
      {notice && (
        <View
          style={[styles.toast, { bottom: insets.bottom + 16 }]}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          testID="user-reports-notice"
          pointerEvents="none"
        >
          <Text style={[styles.toastTitle, !notice.done && styles.toastFailed]}>{notice.text}</Text>
        </View>
      )}
    </View>
  );
}

// The room between two cards.
function Gap() {
  return <View style={gapStyle.gap} />;
}

const gapStyle = StyleSheet.create({ gap: { height: 12 } });

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    spinner: {
      alignSelf: "center",
    },
    latest: {
      marginBottom: 12,
      marginHorizontal: 4,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    empty: {
      marginTop: 8,
      marginHorizontal: 8,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
    // As the channel's notice over its composer (Channel/ComposerDock),
    // for something that went through.
    toast: {
      position: "absolute",
      left: 16,
      right: 16,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.panel,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
      boxShadow: theme.scheme === "dark" ? "0 6px 20px rgba(0, 0, 0, 0.35)" : "0 6px 20px rgba(30, 25, 20, 0.16)",
    },
    toastTitle: {
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    toastFailed: {
      color: theme.danger,
    },
  });
}

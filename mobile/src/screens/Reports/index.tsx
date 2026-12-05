import { Code, ConnectError } from "@connectrpc/connect";
import { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { type MessageReport, MessageReportOutcome } from "@stoop/gen/stoop/chat/v1/report_pb";
import { useIsFocused, useRouter } from "expo-router";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useActivity } from "../../activity/ActivityProvider";
import { errorText, unreached } from "../../api/errors";
import { hostOf } from "../../api/probe";
import { REPORTS_PAGE, resolveReport } from "../../api/reports";
import { usePushOnce } from "../../hooks/usePushOnce";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import EdgeFade from "../Channel/EdgeFade";
import { channelRoute, roomRoute } from "../Channel/routes";
import ScreenHeader, { useHeaderClearance } from "../Channel/ScreenHeader";
import Unavailable from "../Channel/Unavailable";
import ReportCard from "./ReportCard";
import { LIST_PAD } from "./ReportCopy";
import { channelText, reportChannelPrivate, reportsSubtitle } from "./reportRules";
import ReportsTitle from "./ReportsTitle";
import { useReports } from "./useReports";

// A space's open reports, for its moderators: web's Space settings →
// Reports, Open, as a screen of its own pushed over the tabs, since
// mobile has no Space settings. Reached from the Reports row at the head
// of the space's channels (Spaces/ReportsRow), a report's Activity row
// and a report's notification. The thread's floating header, its title
// saying the space and how many are open, over one card per case, newest
// first (ReportCard), all of what the server sends at once (at most a
// hundred, and a full page says only the latest are shown). Closed cases
// are web's alone.
//
// Dismiss closes a case; Remove message asks first, then deletes the
// message for everyone, as a moderator's delete in the channel would,
// and closes it. One action per case at a time; a refusal is said on its
// card, and the list is asked for again after every action, failed or
// not, since the case may have closed or gone meanwhile. View in channel
// pushes the channel opened at the message, as a pin or a search result
// does (a voice room's chat on the room's screen). The list is kept
// current by useReports (ReportsChanged above all) and a pull loads it
// again; the last case closed leaves the empty
// state. The sign-in ended, the reports not the reader's to see (no
// longer a moderator, or no longer in the space) and the server out of
// reach are said in the list's place.
export default function Reports({ server, spaceId }: { server: SavedServer; spaceId: string }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderClearance();
  const router = useRouter();
  const focused = useIsFocused();
  const pushOnce = usePushOnce();
  const signInAgain = useSignInAgain(server.origin);
  const { feed } = useActivity();
  const myUserId = feed.state === "ready" ? feed.reader.id : "";
  const { load, refresh, retry } = useReports(server, spaceId, focused);
  const ready = load.state === "ready" ? load : null;
  const [refreshing, setRefreshing] = useState(false);

  // The cases an action is out for (`acting`, read at once so a second
  // press does nothing, `busy` as drawn), whether Remove's question is
  // up, and the last action that failed.
  const acting = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const asking = useRef(false);
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);
  // An answer can come after the screen has gone.
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const token = ready?.token ?? "";

  const act = useCallback(
    async (report: MessageReport, outcome: MessageReportOutcome) => {
      if (!token || acting.current.has(report.id)) return;
      acting.current.add(report.id);
      setBusy(new Set(acting.current));
      setFailed(null);
      try {
        await resolveReport(server.origin, token, report.id, outcome);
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
    [token, server.origin, server.name, refresh],
  );

  const dismiss = useCallback((report: MessageReport) => void act(report, MessageReportOutcome.DISMISS), [act]);

  const channels = ready?.data.channels;
  const remove = useCallback(
    (report: MessageReport) => {
      if (asking.current || acting.current.has(report.id)) return;
      asking.current = true;
      const done = () => {
        asking.current = false;
      };
      const where = channelText(report.channelName, reportChannelPrivate(report, channels ?? []));
      Alert.alert(
        "Remove this message?",
        `It is deleted from ${where} for everyone, and the report closes.`,
        [
          { text: "Cancel", style: "cancel", onPress: done },
          {
            text: "Remove",
            style: "destructive",
            onPress: () => {
              done();
              void act(report, MessageReportOutcome.REMOVE);
            },
          },
        ],
        { cancelable: true, onDismiss: done },
      );
    },
    [act, channels],
  );

  // Counts the taps, should one go nowhere and another follow.
  const asks = useRef(0);
  // A voice room's chat opens on the room's own screen, its Chat side,
  // as a search result there does.
  const view = useCallback(
    (report: MessageReport) => {
      const voice = channels?.find((channel) => channel.id === report.channelId)?.kind === ChannelKind.VOICE;
      pushOnce(() =>
        router.push(
          voice
            ? roomRoute(server.id, spaceId, report.channelId, report.messageId)
            : channelRoute(server.id, spaceId, report.channelId, report.messageId, `${Date.now()}.${++asks.current}`),
        ),
      );
    },
    [channels, pushOnce, router, server.id, spaceId],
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
    body = <Unavailable message="This space's reports aren't open to you." />;
  } else if (load.state === "failed") {
    body = (
      <Unavailable message={`Couldn't reach ${hostOf(server.origin)}.`} action={{ label: "Try again", onPress: retry }} />
    );
  } else {
    const { reports } = load.data;
    body = (
      <FlatList
        testID="reports-list"
        data={reports}
        keyExtractor={(report) => report.id}
        renderItem={({ item }) => (
          <ReportCard
            report={item}
            channelPrivate={reportChannelPrivate(item, load.data.channels)}
            myUserId={myUserId}
            origin={server.origin}
            token={load.token}
            busy={busy.has(item.id)}
            error={failed?.id === item.id ? failed.text : null}
            onView={view}
            onDismiss={dismiss}
            onRemove={remove}
          />
        )}
        ItemSeparatorComponent={Gap}
        ListHeaderComponent={
          reports.length >= REPORTS_PAGE ? (
            <Text style={styles.latest}>Showing the latest {REPORTS_PAGE}.</Text>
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
    <View style={styles.screen} testID="reports-screen">
      {body}
      <EdgeFade edge="top" height={insets.top + 20} />
      <ScreenHeader
        title={
          <ReportsTitle
            subtitle={ready ? reportsSubtitle(ready.data.space.name, ready.data.space.openReportCount) : undefined}
          />
        }
      />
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
  });
}

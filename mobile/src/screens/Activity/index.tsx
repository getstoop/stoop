import { withOlderPages } from "@stoop/core/activity";
import { type ActivityItem, ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useActivity } from "../../activity/ActivityProvider";
import { hostOf } from "../../api/probe";
import TabRowOverlay from "../../components/TabRowOverlay";
import TabNotice from "../../components/TabNotice";
import { usePushOnce } from "../../hooks/usePushOnce";
import { useServerChipRoom } from "../../hooks/useServerChipRoom";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import type { SavedServer } from "../../servers";
import { channelRoute, reportsRoute, threadRoute, userReportsRoute } from "../Channel/routes";
import { type Theme, tokens, useTheme } from "../../theme";
import ActivityRow from "./ActivityRow";
import { type FeedRow, feedRows } from "./rows";
import SectionHead from "./SectionHead";
import { usePlaces } from "./usePlaces";

// The Activity tab: everything that has happened to you on this server,
// as web's inbox has it (web/src/routes/Activity). New holds what is
// unread, newest first, as cards, with Mark activity read on its
// heading; Read is the history, flat, the first row of each day carrying
// the day. The first page is the server's feed (src/activity; the tab's
// badge is not counted from it, src/alerts), kept live there with the
// older pages loaded as
// the list reaches its end (held there too, so a read stamps them), and
// a pull loads the feed again. Opening a row reads it and opens the
// channel (a direct message's conversation) at the message, or its
// thread at the reply; a report's opens its space's Reports, and a
// report about a person's the server's.

export default function Activity({ server }: { server: SavedServer }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const chipRoom = useServerChipRoom();
  const styles = makeStyles(theme);
  const router = useRouter();
  const signInAgain = useSignInAgain(server.origin);
  const pushOnce = usePushOnce();
  const { feed, refresh, reload, loadMore, markRead } = useActivity();
  const [refreshing, setRefreshing] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const ready = feed.state === "ready" ? feed : null;
  const token = ready?.token ?? null;
  const all = useMemo(() => (ready ? withOlderPages(ready.data.items, ready.older) : []), [ready]);
  const rows = useMemo(() => feedRows(all), [all]);
  const places = usePlaces(server.origin, token, all);
  const unread = ready ? all.some((item) => !item.readAt) : false;
  const exhausted = ready?.exhausted ?? false;
  const [loadingMore, setLoadingMore] = useState(false);
  const more = useCallback(async () => {
    setLoadingMore(true);
    await loadMore();
    setLoadingMore(false);
  }, [loadMore]);

  const pull = async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  };

  const retry = async () => {
    setRetrying(true);
    await refresh();
    setRetrying(false);
  };

  const open = useCallback(
    (item: ActivityItem) => {
      // Read on the way; a refusal doesn't hold the channel back.
      if (!item.readAt) markRead([item.id]).catch(() => {});
      // A report names no channel or message: its space's Reports.
      if (item.kind === ActivityKind.REPORT) {
        pushOnce(() => router.push(reportsRoute(server.id, item.spaceId)));
        return;
      }
      // A report about a person names nothing: the server's Reports.
      if (item.kind === ActivityKind.USER_REPORT) {
        pushOnce(() => router.push(userReportsRoute(server.id)));
        return;
      }
      // A direct message has no space: its conversation's route.
      const { spaceId, channelId, threadRootId, messageId } = item;
      pushOnce(() =>
        router.push(
          threadRootId
            ? threadRoute(server.id, spaceId, channelId, threadRootId, messageId)
            : channelRoute(server.id, spaceId, channelId, messageId),
        ),
      );
    },
    [markRead, pushOnce, router, server.id],
  );

  const markAll = useCallback(() => {
    markRead("all").catch(() => {});
  }, [markRead]);

  const renderRow = ({ item: row }: { item: FeedRow }) => {
    if (row.kind === "newHead") return <SectionHead title="New" count={row.count} onMarkAll={markAll} />;
    if (row.kind === "readHead") {
      return (
        <View style={unread && styles.afterNew}>
          <SectionHead title="Read" />
        </View>
      );
    }
    return (
      <View style={row.kind === "new" && styles.card}>
        <ActivityRow
          item={row.item}
          unread={row.kind === "new"}
          day={row.kind === "read" ? row.day : undefined}
          last={row.kind === "read" && row.last}
          channelName={places.channelName(row.item)}
          spaceName={places.spaceName(row.item)}
          serverName={server.name}
          handle={ready?.reader.username ?? ""}
          origin={server.origin}
          token={token ?? ""}
          onPress={open}
        />
      </View>
    );
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <Text style={styles.title} accessibilityRole="header">
        Activity
      </Text>
      {(feed.state === "loading" || retrying) && <ActivityIndicator style={styles.center} color={theme.textMuted} />}
      {feed.state === "ended" && (
        <TabNotice
          message={`Your sign-in to ${server.name} has ended. Sign in again to carry on.`}
          action={{
            label: "Sign in again",
            onPress: signInAgain,
          }}
        />
      )}
      {feed.state === "failed" && !retrying && (
        <TabNotice message={`Couldn't reach ${hostOf(server.origin)}.`} action={{ label: "Try again", onPress: retry }} />
      )}
      {ready && (
        <FlatList
          data={rows}
          keyExtractor={(row) => row.key}
          renderItem={renderRow}
          contentContainerStyle={[styles.list, { paddingBottom: LIST_PADDING + chipRoom }]}
          scrollIndicatorInsets={{ bottom: chipRoom }}
          onEndReached={exhausted ? undefined : more}
          onEndReachedThreshold={0.5}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} tintColor={theme.textMuted} />}
          ListHeaderComponent={
            all.length > 0 && !unread ? <Text style={styles.caughtUp}>You're all caught up.</Text> : undefined
          }
          ListEmptyComponent={
            <Text style={styles.empty}>
              When someone mentions you, replies to you or messages you, it shows up here.
            </Text>
          }
          ListFooterComponent={
            loadingMore ? <ActivityIndicator style={styles.more} color={theme.textMuted} /> : undefined
          }
        />
      )}
      <TabRowOverlay />
    </View>
  );
}

// Under the last of the list, before the room the server chip or the
// tab bar's rounded top takes (hooks/useServerChipRoom.ts).
const LIST_PADDING = 16;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    title: {
      marginTop: 12,
      marginBottom: 8,
      marginHorizontal: 20,
      color: theme.text,
      fontSize: tokens.textDisplay,
      lineHeight: tokens.textDisplay * tokens.leadingTight,
      fontWeight: "700",
    },
    center: {
      marginTop: 24,
    },
    list: {
      paddingHorizontal: 12,
    },
    card: {
      marginBottom: 4,
    },
    afterNew: {
      marginTop: 12,
    },
    caughtUp: {
      marginHorizontal: 8,
      marginBottom: 16,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    empty: {
      marginVertical: 24,
      marginHorizontal: 8,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
    more: {
      marginTop: 12,
    },
  });
}

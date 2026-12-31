import {
  type ActivityCard as Card,
  type ActivityItem,
  ActivitySection,
  type ReactionCard,
} from "@stoop/gen/stoop/chat/v1/activity_pb";
import { Code, ConnectError } from "@connectrpc/connect";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { LayoutAnimationConfig, LinearTransition } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useActivity } from "../../activity/ActivityProvider";
import { hostOf } from "../../api/probe";
import { CheckIcon } from "../../components/Icons";
import SwipeAction from "../../components/SwipeAction";
import TabNotice from "../../components/TabNotice";
import TabRowOverlay from "../../components/TabRowOverlay";
import { usePushOnce } from "../../hooks/usePushOnce";
import { useServerChipRoom } from "../../hooks/useServerChipRoom";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import { chatRoute } from "../Channel/chatRoute";
import { threadRoute } from "../Channel/routes";
import ActivityCard from "./ActivityCard";
import {
  cardReadByOpening,
  cardTarget,
  goToLabel,
  isStack,
  itemTarget,
  placeTarget,
  type Row,
  rowsOf,
  stackId,
  swipeRead,
  type Target,
} from "./cards";
import ReactionList from "./ReactionList";
import { reactionTarget } from "./reactionCards";
import SectionHead from "./SectionHead";
import StackLine from "./StackLine";
import TabSwitch, { type ActivityView } from "./TabSwitch";
import { usePlaces } from "./usePlaces";
import { useReactionCards } from "./useReactionCards";

// The places of no cards, while Reactions has yet to load.
const NO_REACTIONS: ReactionCard[] = [];

// The Activity tab: what is addressed to you on this server, as web's
// Activity sidebar (web/src/routes/Activity), one card per place. Two
// tabs under the title, For you and Threads, each with its dot; Mark all
// read reads the open one. For you lists Direct messages and Mentions
// and replies, each with an envelope that reads just it, then Seen;
// Threads New, then Seen; with no new cards a side says "You're all
// caught up!" instead. A conversation opens at its first unread; a
// thread at its first unread reply (its newest once read); a single
// mention at it in its channel (a voice room's chat in the room's own
// screen); any card of more than one item is a
// stack that opens in place, its lines each opening their message, then
// a link to its place. A new card swipes left to Read the whole place: a
// conversation's or a thread's marker moves, a mention card is read by
// its key. A read that
// fails, by a swipe, an envelope or Mark all read, is said. The cards
// and dots are the server's (src/activity), and a pull loads them again.
// A third tab, Reactions (ReactionList), is no part of that feed: it has
// no dot and nothing to read, so Mark all read is absent on it, and it
// is open only until another tab is picked.
export default function Activity({ server }: { server: SavedServer }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const chipRoom = useServerChipRoom();
  const styles = makeStyles(theme);
  const router = useRouter();
  const signInAgain = useSignInAgain(server.origin);
  const pushOnce = usePushOnce();
  const { feed, tab, showTab, refresh, markRead, readThread, readConversation } = useActivity();
  const [refreshing, setRefreshing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  // Reactions in place of the feed's open tab, which stays the feed's.
  const [reactions, setReactions] = useState(false);

  const ready = feed.state === "ready" ? feed : null;
  const token = ready?.token ?? null;
  // The open tab's cards, undefined until its first load lands.
  const held = ready?.cards[tab];
  const cards = useMemo(() => held ?? [], [held]);
  const tabFailed = !!ready && !reactions && !held && ready.failed === tab;
  const rows = useMemo(() => rowsOf(tab, cards, expanded), [tab, cards, expanded]);
  const reactionFeed = useReactionCards(server.origin, token, reactions);
  const places = usePlaces(server.origin, token, reactions ? (reactionFeed.cards ?? NO_REACTIONS) : cards);
  const { channelKind } = places;
  const handle = ready?.reader.username ?? "";

  const pull = async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  };

  const retry = async () => {
    setRetrying(true);
    await refresh();
    setRetrying(false);
  };

  const go = useCallback(
    (target: Target) => {
      const { spaceId, channelId, messageId } = target;
      pushOnce(() =>
        router.push(
          target.kind === "thread"
            ? threadRoute(server.id, spaceId, channelId, target.rootId, messageId || undefined)
            : chatRoute(server.id, spaceId, channelId, channelKind(spaceId, channelId), messageId || undefined),
        ),
      );
    },
    [pushOnce, router, channelKind, server.id],
  );

  // Opening reads what it opens on the way; a refusal doesn't hold the
  // channel back.
  const opened = useCallback(
    (card: Card, item: ActivityItem | undefined) => {
      const what = cardReadByOpening(card, item);
      if (what) markRead(what).catch(() => {});
    },
    [markRead],
  );

  const pressCard = useCallback(
    (card: Card) => {
      if (isStack(card)) {
        setExpanded((held) => {
          const next = new Set(held);
          if (!next.delete(stackId(card))) next.add(stackId(card));
          return next;
        });
        return;
      }
      opened(card, card.items[0]);
      go(cardTarget(card));
    },
    [opened, go],
  );

  const pressLine = useCallback(
    (card: Card, item: ActivityItem) => {
      opened(card, item);
      go(itemTarget(card, item));
    },
    [opened, go],
  );

  // A read the person asked for that failed, said while the tab is still
  // there. Not the session over (the server saying so, or no sign-in
  // left to ask with, which is no ConnectError), which the tab says in
  // the list's place.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const notRead = useCallback((err: unknown) => {
    if (!here.current || !(err instanceof ConnectError) || err.code === Code.Unauthenticated) return;
    Alert.alert("Couldn't mark as read. Try again.");
  }, []);

  // A swipe's Read. One that fails is said, and the card stays new.
  const read = useCallback(
    (card: Card) => {
      const what = swipeRead(card);
      if (!what || !token) return;
      if ("channelId" in what) readConversation(what.channelId).catch(notRead);
      else if ("threadRootId" in what) readThread(what.threadRootId).catch(notRead);
      else markRead(what).catch(notRead);
    },
    [markRead, readThread, readConversation, token, notRead],
  );

  // The card resting open on Read, closed as another is swiped.
  const openRow = useRef<SwipeableMethods | null>(null);
  const swiped = useCallback((row: SwipeableMethods) => {
    if (openRow.current !== row) openRow.current?.close();
    openRow.current = row;
  }, []);

  const pressTab = useCallback(
    (next: ActivityView) => {
      setReactions(next === "reactions");
      if (next !== "reactions") showTab(next);
    },
    [showTab],
  );

  const openReaction = useCallback((card: ReactionCard) => go(reactionTarget(card)), [go]);

  const markAll = useCallback(() => {
    markRead({ tab }).catch(notRead);
  }, [markRead, tab, notRead]);

  const renderRow = ({ item: row }: { item: Row }) => {
    if (row.kind === "head") {
      const section = row.section;
      return (
        <SectionHead
          title={row.title}
          onRead={section ? () => markRead({ tab, section }).catch(notRead) : undefined}
          readLabel={
            section === ActivitySection.DIRECT_MESSAGES ? "Mark direct messages read" : "Mark mentions and replies read"
          }
        />
      );
    }
    if (row.kind === "goTo") {
      return (
        <Pressable
          accessibilityRole="link"
          onPress={() => go(placeTarget(row.card))}
          style={({ pressed }) => [styles.goTo, pressed && styles.goToPressed]}
        >
          <Text style={styles.goToText}>{goToLabel(row.card)}</Text>
        </Pressable>
      );
    }
    if (row.kind === "caughtUp") return <Text style={styles.empty}>You're all caught up!</Text>;
    if (row.kind === "item") return <StackLine card={row.card} item={row.item} handle={handle} onPress={pressLine} />;
    const face = (
      <ActivityCard
        card={row.card}
        stack={row.stack}
        expanded={row.expanded}
        channelName={places.channelName(row.card)}
        spaceName={places.spaceName(row.card)}
        dm={places.conversation(row.card)}
        readerId={ready?.reader.id ?? ""}
        handle={handle}
        origin={server.origin}
        token={token ?? ""}
        onPress={pressCard}
        onRead={row.card.unread ? read : undefined}
      />
    );
    return (
      <View style={styles.card}>
        {row.card.unread ? (
          <SwipeAction
            label="Read"
            accessibilityLabel="Read"
            icon={(color) => <CheckIcon color={color} size={20} />}
            onAction={() => read(row.card)}
            onSwipe={swiped}
          >
            {face}
          </SwipeAction>
        ) : (
          face
        )}
      </View>
    );
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          Activity
        </Text>
        {ready && !reactions && (
          // The chip is drawn small; the press covers 44pt.
          <Pressable accessibilityRole="button" onPress={markAll} style={styles.chipTarget}>
            {({ pressed }) => (
              <View style={[styles.chip, pressed && styles.chipPressed]}>
                <Text style={styles.chipLabel}>Mark all read</Text>
              </View>
            )}
          </Pressable>
        )}
      </View>
      {ready && <TabSwitch tab={reactions ? "reactions" : tab} flags={ready.flags} onChange={pressTab} />}
      {(feed.state === "loading" || (!reactions && (retrying || (ready && !held && !tabFailed)))) && (
        <ActivityIndicator style={styles.center} color={theme.textMuted} />
      )}
      {feed.state === "ended" && (
        <TabNotice
          message={`Your sign-in to ${server.name} has ended. Sign in again to carry on.`}
          action={{
            label: "Sign in again",
            onPress: signInAgain,
          }}
        />
      )}
      {(feed.state === "failed" || tabFailed) && !retrying && (
        <TabNotice message={`Couldn't reach ${hostOf(server.origin)}.`} action={{ label: "Try again", onPress: retry }} />
      )}
      {ready && reactions && (
        <ReactionList
          server={server}
          token={ready.token}
          feed={reactionFeed}
          places={places}
          onOpen={openReaction}
        />
      )}
      {ready && held && !reactions && (
        // A list per tab: switching swaps it at once, its rows neither
        // leaving nor arriving animated; within a tab, a stack's lines
        // still fade and the cards still move.
        <LayoutAnimationConfig key={tab} skipEntering skipExiting>
          <Animated.FlatList
            data={rows}
            keyExtractor={(row) => row.key}
            renderItem={renderRow}
            // A stack's lines make room as it opens and close up as it
            // closes, and cards move when a load reorders them.
            itemLayoutAnimation={LinearTransition.duration(tokens.dur)}
            contentContainerStyle={[styles.list, { paddingBottom: LIST_PADDING + chipRoom }]}
            // Clear of the tab bar at any length, as the You tab is.
            contentInsetAdjustmentBehavior="always"
            scrollIndicatorInsets={{ bottom: chipRoom }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} tintColor={theme.textMuted} />}
          />
        </LayoutAnimationConfig>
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
    // As tall as Mark all read's press, so nothing moves when it is
    // absent.
    header: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 44,
      marginTop: 12,
      marginBottom: 8,
      marginLeft: 20,
      marginRight: 16,
    },
    title: {
      flex: 1,
      color: theme.text,
      fontSize: tokens.textDisplay,
      lineHeight: tokens.textDisplay * tokens.leadingTight,
      fontWeight: "700",
    },
    chipTarget: {
      height: 44,
      paddingLeft: 8,
      justifyContent: "center",
    },
    chip: {
      height: 30,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusPill,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
      justifyContent: "center",
    },
    chipPressed: {
      backgroundColor: theme.hover,
    },
    chipLabel: {
      color: theme.text,
      fontSize: tokens.textUi,
    },
    center: {
      marginTop: 24,
    },
    list: {
      paddingHorizontal: 10,
    },
    card: {
      marginBottom: 6,
    },
    // The link under an open stack: small, the accent's, at the lines'
    // inset, and the cards' gap under it.
    goTo: {
      alignSelf: "flex-start",
      minHeight: 32,
      justifyContent: "center",
      marginLeft: 16,
      marginBottom: 6,
      paddingHorizontal: 10,
      borderRadius: tokens.radiusMd,
    },
    goToPressed: {
      backgroundColor: theme.hover,
    },
    goToText: {
      color: theme.accent,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    empty: {
      textAlign: "center",
      marginVertical: 24,
      marginHorizontal: 8,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
  });
}

import type { ReactionCard as Card } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { hostOf } from "../../api/probe";
import TabNotice from "../../components/TabNotice";
import { useServerChipRoom } from "../../hooks/useServerChipRoom";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import ReactionCard from "./ReactionCard";
import type { Places } from "./usePlaces";
import type { ReactionFeed } from "./useReactionCards";

// Under the last of the list, as the other tabs' (index.tsx).
const LIST_PADDING = 16;

// The Reactions tab, as web's ReactionList: one card per message of the
// reader's that others reacted to, newest reaction first, as the server
// sends them. No sections, no read state, nothing to mark or swipe. A
// pull loads it again; while its first load is out it is a spinner, and
// one that failed says so with a way to try again.
export default function ReactionList({
  server,
  token,
  feed,
  places,
  onOpen,
}: {
  server: SavedServer;
  token: string;
  feed: ReactionFeed;
  places: Places;
  onOpen: (card: Card) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const chipRoom = useServerChipRoom();
  const [refreshing, setRefreshing] = useState(false);

  const pull = async () => {
    setRefreshing(true);
    await feed.reload();
    setRefreshing(false);
  };

  if (feed.failed) {
    return (
      <TabNotice
        message={`Couldn't reach ${hostOf(server.origin)}.`}
        action={{ label: "Try again", onPress: () => void feed.reload() }}
      />
    );
  }
  if (!feed.cards) return <ActivityIndicator style={styles.center} color={theme.textMuted} />;
  return (
    <FlatList
      data={feed.cards}
      keyExtractor={(card) => card.messageId}
      renderItem={({ item: card }) => (
        <View style={styles.card}>
          <ReactionCard
            card={card}
            channelName={places.channelName(card)}
            spaceName={places.spaceName(card)}
            origin={server.origin}
            token={token}
            onPress={onOpen}
          />
        </View>
      )}
      ListEmptyComponent={<Text style={styles.empty}>No reactions to your messages in the last 30 days.</Text>}
      contentContainerStyle={[styles.list, { paddingBottom: LIST_PADDING + chipRoom }]}
      // Clear of the tab bar at any length, as the other tabs' lists.
      contentInsetAdjustmentBehavior="always"
      scrollIndicatorInsets={{ bottom: chipRoom }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} tintColor={theme.textMuted} />}
    />
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    center: {
      marginTop: 24,
    },
    list: {
      paddingTop: 2,
      paddingHorizontal: 10,
    },
    card: {
      marginBottom: 6,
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

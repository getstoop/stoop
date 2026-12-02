import { canManageChannels } from "@stoop/core/permissions";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { useIsFocused, useRouter } from "expo-router";
import { type ReactNode, useCallback } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePushOnce } from "../../hooks/usePushOnce";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import ChannelOutcome from "../Channel/ChannelOutcome";
import EdgeFade from "../Channel/EdgeFade";
import { channelRoute } from "../Channel/routes";
import ScreenHeader, { useHeaderClearance } from "../Channel/ScreenHeader";
import { useChannelLog } from "../Channel/useChannelLog";
import PinRow from "./PinRow";
import { pinsView } from "./pinRules";
import PinsSkeleton from "./PinsSkeleton";
import PinsTitle from "./PinsTitle";
import { usePins } from "./usePins";

// A space channel's pinned messages, pushed over the channel from its
// title menu: web's pins panel as a screen. The thread's floating
// header, with a plain title and nothing at the right, over the list,
// most recently pinned first, all of it (the server keeps at most
// fifty). A tap on a row pushes the channel opened at the message,
// ringed, so Back comes here again; that channel shares the log of the
// one under this screen, as this screen does for the channel's name,
// the session and the channel's own loss (useChannelLog). Every member
// reads the list; unpinning stays in the message's menu. While the list
// loads its skeleton stands in; an empty one says so in web's words,
// with where to pin for someone who may; the sign-in ended, the channel
// gone and the server out of reach are said as the channel says them.
// The list is kept current by usePins.
export default function Pins({
  server,
  spaceId,
  channelId,
}: {
  server: SavedServer;
  spaceId: string;
  channelId: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderClearance();
  const router = useRouter();
  const focused = useIsFocused();
  const pushOnce = usePushOnce();
  const { state, engine } = useChannelLog(server, spaceId, channelId);
  const { header, outcome, token } = state;
  const { load, retry } = usePins(server, outcome ? "" : token, channelId, focused);
  const view = pinsView(outcome, !!header, load);
  const open = useCallback(
    (message: Message) => pushOnce(() => router.push(channelRoute(server.id, spaceId, channelId, message.id))),
    [pushOnce, router, server.id, spaceId, channelId],
  );

  let body: ReactNode;
  if (view === "loading") {
    body = (
      <View style={{ paddingTop: headerHeight }}>
        <PinsSkeleton />
      </View>
    );
  } else if (view === "none") {
    body = (
      <View style={[styles.none, { paddingTop: headerHeight }]}>
        <Text style={styles.words}>Nothing pinned yet.</Text>
        {!!header?.space && canManageChannels(header.space) && (
          <Text style={styles.hint}>Pin a message from its menu to keep it here.</Text>
        )}
      </View>
    );
  } else if (view === "list") {
    body = (
      <FlatList
        data={load.pins ?? []}
        keyExtractor={(pin) => pin.message.id}
        renderItem={({ item }) => (
          <PinRow pin={item} myUserId={header?.myUserId ?? ""} origin={server.origin} token={token} onPress={open} />
        )}
        ItemSeparatorComponent={Rule}
        contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: insets.bottom + 16 }}
      />
    );
  } else {
    body = (
      <ChannelOutcome
        outcome={view}
        server={server}
        spaceId={spaceId}
        onRetry={() => {
          if (outcome) engine.retry();
          retry();
        }}
      />
    );
  }

  return (
    <View style={styles.screen}>
      {body}
      <EdgeFade edge="top" height={insets.top + 20} />
      <ScreenHeader title={<PinsTitle channel={header?.channel} />} />
    </View>
  );
}

// The hairline between two rows.
function Rule() {
  const styles = makeStyles(useTheme());
  return <View style={styles.rule} />;
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    none: {
      gap: 4,
      paddingHorizontal: 20,
    },
    words: {
      marginTop: 8,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
    hint: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    rule: {
      height: StyleSheet.hairlineWidth,
      marginHorizontal: 16,
      backgroundColor: theme.border,
    },
  });
}

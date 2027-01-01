import type { ChannelHeader } from "@stoop/core/channelHeader";
import { typingLine, typingNames } from "@stoop/core/typing";
import { StyleSheet, Text, View } from "react-native";
import { useBlockedIds, useBlockedPeople } from "../../blocks/BlocksProvider";
import { useTyping } from "../../realtime/RealtimeProvider";
import { type Theme, tokens, useTheme } from "../../theme";
import { TYPING_LINE } from "./composerPlace";

// "bea is typing…" under the composer (ComposerDock), in a channel or a
// conversation, or with `threadRootId` in that thread alone. The same
// height with nobody typing. The names are the header's people; nobody is
// named before the server's block list has loaded.
export default function TypingLine({
  serverId,
  header,
  threadRootId,
}: {
  serverId: string;
  header: ChannelHeader;
  threadRootId?: string;
}) {
  const styles = makeStyles(useTheme());
  const typing = useTyping(serverId, header.channel.id, threadRootId);
  const blocked = useBlockedIds(serverId);
  const blocksLoaded = useBlockedPeople(serverId) !== undefined;
  const line = typingLine(typingNames(typing, header.members, blocksLoaded ? blocked : undefined));
  return (
    <View style={styles.room}>
      {/* Drawn empty too: Android reads a live region when its words change. */}
      <Text
        style={styles.words}
        numberOfLines={1}
        maxFontSizeMultiplier={LARGEST_SCALE}
        accessible={line !== ""}
        accessibilityLiveRegion="polite"
        testID="typing-line"
      >
        {line}
      </Text>
    </View>
  );
}

// The most the reader's text size may grow the words within the line's
// fixed height.
const LARGEST_SCALE = 1.2;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    room: {
      height: TYPING_LINE,
      justifyContent: "center",
      paddingHorizontal: 28,
    },
    words: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
      fontStyle: "italic",
      includeFontPadding: false,
    },
  });
}

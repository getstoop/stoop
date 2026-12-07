import type { BlockedIds } from "@stoop/core/blocks";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { BlockIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import ThreadLine from "./ThreadLine";

// A message row's avatar column and gap (MessageRow), so the glyph sits
// where an avatar does and the words where a message's do.
const AVATAR = 36;
const GAP = 10;
const IGNORED = () => {};

// The placeholder for a message, poll or delivered reminder by someone
// the reader blocked (core/blocks.ts, core/grouping's "blocked" row), as
// web's BlockedRow: nothing of the row but that it is there. The whole
// line is one button, Show, which opens that one message as its own row
// (useBlockedRows); a long press does nothing, since a hidden message
// has no menu. One for each message, never run together. A root keeps
// the line that opens its thread, under the placeholder (`onOpenThread`;
// none in a thread), without the faces of anyone blocked. A jump that
// lands on it rings it for a moment (`flashed`), as it does a message.
export default memo(function BlockedMessage({
  message,
  origin,
  token,
  blocked,
  flashed = false,
  onShow,
  onOpenThread,
}: {
  message: Message;
  origin: string;
  token: string;
  // The people the reader blocked, for the thread line's faces.
  blocked: BlockedIds;
  flashed?: boolean;
  onShow: (messageId: string) => void;
  onOpenThread?: (message: Message) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <View style={[styles.row, flashed && styles.flashed]} testID={flashed ? "focus-target" : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Message from someone you blocked, show"
        testID={`blocked-message-${message.id}`}
        onPress={() => onShow(message.id)}
        // Taken and dropped: without a handler, a hold let go is a press.
        onLongPress={IGNORED}
        style={({ pressed }) => [styles.line, pressed && styles.pressed]}
      >
        <View style={styles.glyph}>
          <BlockIcon color={theme.textMuted} size={18} />
        </View>
        <Text style={styles.words}>Message from someone you blocked</Text>
        <Text style={styles.show}>Show</Text>
      </Pressable>
      {onOpenThread && message.thread && message.thread.replyCount > 0 && (
        <View style={styles.thread}>
          <ThreadLine
            thread={message.thread}
            origin={origin}
            token={token}
            blocked={blocked}
            onPress={() => onOpenThread(message)}
          />
        </View>
      )}
    </View>
  );
});

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // A message row's insets (MessageRow).
    row: {
      marginHorizontal: 8,
      borderRadius: tokens.radiusMd,
    },
    flashed: {
      backgroundColor: theme.panel,
      boxShadow: `inset 0 0 0 1.5px ${theme.accent}`,
    },
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: GAP,
      minHeight: 44,
      paddingHorizontal: 8,
      borderRadius: tokens.radiusMd,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    glyph: {
      width: AVATAR,
      alignItems: "center",
    },
    words: {
      flex: 1,
      minWidth: 0,
      color: theme.textMuted,
      fontSize: tokens.textUi,
      fontStyle: "italic",
    },
    show: {
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    // Under the words, where a message's own thread line goes.
    thread: {
      paddingLeft: 8 + AVATAR + GAP,
      paddingRight: 8,
      paddingBottom: 3,
    },
  });
}

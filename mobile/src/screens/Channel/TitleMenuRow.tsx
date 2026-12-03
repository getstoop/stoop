import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text } from "react-native";
import { ChevronRightIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// A row of a title menu (the channel's, ChannelTitleMenu; a
// conversation's, ConversationTitleMenu), ruled off from what is over
// it as a sheet's rows are: an icon, the words, how many once that is
// known, and a chevron on one that leaves for a screen of its own
// (Pinned messages, Members, View profile, People). One that acts where
// it stands (Leave channel, Close conversation, Block) has no chevron,
// wears the danger colour where it is one (`danger`, its icon the
// caller's to colour), and while the server is asked (`busy`) shows a
// spinner at the right and takes no press. `disabled` is a row that
// takes none while another's answer is waited for, dimmed. A row with
// nothing to do yet (no `onPress`) is drawn at full strength, takes no
// press and is announced as dimmed. The same height whatever it holds,
// until its words need a second line.
export default function TitleMenuRow({
  icon,
  words,
  count,
  label,
  danger = false,
  chevron = true,
  busy = false,
  disabled = false,
  onPress,
  testID,
}: {
  icon: ReactNode;
  words: string;
  count?: number;
  // For a screen reader, where the words alone don't say it: the
  // words with the count.
  label?: string;
  danger?: boolean;
  chevron?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const off = !onPress || busy || disabled;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? words}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.down, disabled && !busy && styles.dim]}
      testID={testID}
    >
      {icon}
      <Text style={[styles.words, danger && styles.danger]} numberOfLines={2}>
        {words}
      </Text>
      {count !== undefined && <Text style={styles.count}>{count}</Text>}
      {busy ? (
        <ActivityIndicator size="small" color={theme.textMuted} />
      ) : (
        chevron && <ChevronRightIcon color={theme.textMuted} size={18} />
      )}
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 52,
      paddingHorizontal: 4,
      // For the second line of long words (a long name to block).
      paddingVertical: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.border,
    },
    words: {
      flex: 1,
      color: theme.text,
      fontSize: 16,
    },
    count: {
      color: theme.textMuted,
      fontSize: tokens.textBody,
    },
    danger: {
      color: theme.danger,
    },
    down: {
      opacity: 0.6,
    },
    dim: {
      opacity: tokens.disabled,
    },
  });
}

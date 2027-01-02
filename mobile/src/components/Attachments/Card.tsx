import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { markdown, type Theme, tokens, useTheme } from "../../theme";

// Web's file card, the frame a file that isn't drawn inline gets: its
// icon, its name and, in the size's slot, its size or what is happening
// to it, on the panel behind a 1px border, at least a finger tall.
// `note` is a second, muted line under the name, as web's card of a
// clip that can't be played has.
// `progress` (0 to 1) draws a thin accent line along its foot while it
// downloads. Without `onPress` it is words only, as the expired
// placeholder is (`dashed`, in the muted colour). `action` is a button
// of its own at the card's right edge, beside what the tap covers, so a
// screen reader reaches both.
export default function Card({
  icon,
  name,
  note,
  meta,
  label,
  hint,
  progress,
  dashed = false,
  action,
  onPress,
  onLongPress,
  testID,
}: {
  icon: ReactNode;
  name?: string;
  note?: string;
  meta: string;
  label: string;
  hint?: string;
  progress?: number;
  dashed?: boolean;
  action?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  testID?: string;
}) {
  const styles = makeStyles(useTheme());
  const content = (
    <>
      {icon}
      {name !== undefined && note === undefined && (
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
      )}
      {name !== undefined && note !== undefined && (
        <View style={styles.words}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.note}>{note}</Text>
        </View>
      )}
      <Text style={dashed ? styles.expired : styles.meta} numberOfLines={1}>
        {meta}
      </Text>
    </>
  );
  const line = progress !== undefined && (
    <View style={[styles.progress, { width: `${Math.round(progress * 100)}%` }]} pointerEvents="none" />
  );
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={label} testID={testID} style={[styles.card, dashed && styles.dashed]}>
        {content}
        {line}
      </View>
    );
  }
  if (action) {
    return (
      <View style={[styles.card, styles.split]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={hint}
          testID={testID}
          onPress={onPress}
          onLongPress={onLongPress}
          style={({ pressed }) => [styles.main, pressed && styles.down]}
        >
          {content}
        </Pressable>
        {action}
        {line}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      testID={testID}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.card, pressed && styles.down]}
    >
      {content}
      {line}
    </Pressable>
  );
}

// Web's .attachment-card; the phone's 44 for the finger.
const MIN_HEIGHT = 44;
const PROGRESS = 2;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    card: {
      alignSelf: "flex-start",
      maxWidth: "100%",
      minHeight: MIN_HEIGHT,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: markdown.attachmentCardPadY,
      paddingHorizontal: markdown.attachmentCardPadX,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
      overflow: "hidden",
    },
    // The frame alone: the padding is the tap's part's, so the action
    // reaches the card's edge.
    split: {
      gap: 0,
      paddingVertical: 0,
      paddingHorizontal: 0,
    },
    main: {
      flexShrink: 1,
      alignSelf: "stretch",
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: markdown.attachmentCardPadY,
      paddingLeft: markdown.attachmentCardPadX,
    },
    dashed: {
      borderStyle: "dashed",
      backgroundColor: "transparent",
    },
    // As a reaction chip takes a press.
    down: {
      opacity: 0.85,
    },
    name: {
      flexShrink: 1,
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    words: {
      flexShrink: 1,
      gap: 2,
    },
    note: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    meta: {
      flexShrink: 0,
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    expired: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    progress: {
      position: "absolute",
      left: 0,
      bottom: 0,
      height: PROGRESS,
      backgroundColor: theme.accent,
    },
  });
}

import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { MessagesIcon, MoreIcon, PencilIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// Message, or on the reader's own profile Edit profile and Your notes,
// beside the button that opens the rest (ProfileMenu). Message only where
// the profile offers it (profileRules offersMessage).
export default function ProfileActions({
  name,
  self,
  message,
  busy,
  onMessage,
  onEdit,
  onMore,
}: {
  name: string;
  self: boolean;
  message: boolean;
  busy: boolean;
  onMessage: () => void;
  onEdit: () => void;
  onMore: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <View style={styles.row}>
      {self && (
        <Action
          words="Edit profile"
          icon={<PencilIcon color={theme.onAccent} size={16} />}
          primary
          onPress={onEdit}
          testID="profile-edit"
        />
      )}
      {message && (
        <Action
          words={self ? "Your notes" : "Message"}
          icon={<MessagesIcon color={self ? theme.text : theme.onAccent} size={16} />}
          primary={!self}
          disabled={busy}
          onPress={onMessage}
          testID="profile-message"
        />
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More actions for ${name}`}
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onMore}
        style={({ pressed }) => [styles.more, busy && styles.dim, pressed && styles.down]}
        testID="profile-more"
      >
        <MoreIcon color={theme.text} size={18} />
      </Pressable>
    </View>
  );
}

function Action({
  words,
  icon,
  primary,
  disabled = false,
  onPress,
  testID,
}: {
  words: string;
  icon: ReactNode;
  primary: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID: string;
}) {
  const styles = makeStyles(useTheme());
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={words}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        primary ? styles.primary : styles.quiet,
        disabled && styles.dim,
        pressed && styles.down,
      ]}
      testID={testID}
    >
      {icon}
      <Text style={[styles.words, primary && styles.primaryWords]} numberOfLines={2}>
        {words}
      </Text>
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      gap: 8,
    },
    action: {
      flex: 1,
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
    },
    primary: {
      borderColor: theme.accent,
      backgroundColor: theme.accent,
    },
    quiet: {
      borderColor: theme.border,
      backgroundColor: theme.raised,
    },
    words: {
      flexShrink: 1,
      textAlign: "center",
      color: theme.text,
      fontSize: tokens.textBody,
    },
    primaryWords: {
      color: theme.onAccent,
      fontWeight: "600",
    },
    more: {
      width: 44,
      minHeight: 44,
      // At the right even alone, on a bot's.
      marginLeft: "auto",
      alignItems: "center",
      justifyContent: "center",
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.raised,
    },
    dim: {
      opacity: tokens.disabled,
    },
    down: {
      opacity: 0.7,
    },
  });
}

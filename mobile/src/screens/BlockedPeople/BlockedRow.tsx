import { personName } from "@stoop/core/dms";
import type { MessageAuthor } from "@stoop/gen/stoop/chat/v1/message_pb";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Avatar from "../../components/Avatar";
import { type Theme, tokens, useTheme } from "../../theme";

const AVATAR = 36;

// One blocked person: their face, their name over their handle, and
// Unblock at the right. An account its owner deleted is marked as a
// message's author is, and can still be unblocked. While the server is
// asked, the button shows a spinner and takes no press; a refusal is
// said under the row until the next press.
export default function BlockedRow({
  person,
  origin,
  token,
  divided,
  busy,
  error,
  onUnblock,
}: {
  person: MessageAuthor;
  origin: string;
  token: string;
  // A line above it, for any row but the first.
  divided: boolean;
  busy: boolean;
  error: string | undefined;
  onUnblock: (person: MessageAuthor) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const name = personName(person);
  return (
    <View style={[styles.entry, divided && styles.divided]} testID={`blocked-${person.username}`}>
      <View style={styles.row}>
        <Avatar name={name} fileId={person.avatarFileId} origin={origin} token={token} size={AVATAR} />
        <View style={styles.main}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
            {person.deleted && <Text style={styles.mark}> (deleted)</Text>}
          </Text>
          <Text style={styles.handle} numberOfLines={1}>
            @{person.username}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Unblock ${name}`}
          accessibilityState={{ disabled: busy, busy }}
          disabled={busy}
          onPress={() => onUnblock(person)}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          testID={`unblock-${person.username}`}
        >
          {busy ? <ActivityIndicator color={theme.textMuted} /> : <Text style={styles.buttonLabel}>Unblock</Text>}
        </Pressable>
      </View>
      {error !== undefined && (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    entry: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      gap: 6,
    },
    divided: {
      borderTopWidth: 1,
      borderTopColor: theme.border,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    main: {
      flex: 1,
      minWidth: 0,
    },
    name: {
      color: theme.text,
      fontSize: 16,
      fontWeight: "600",
    },
    // As a message's author marks a deleted account.
    mark: {
      color: theme.textMuted,
      fontWeight: "400",
    },
    handle: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    button: {
      minWidth: 88,
      minHeight: 44,
      paddingHorizontal: 14,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.raised,
    },
    pressed: {
      opacity: 0.85,
    },
    buttonLabel: {
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
    error: {
      color: theme.danger,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
  });
}

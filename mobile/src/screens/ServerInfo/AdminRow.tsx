import type { InstanceAdmin } from "@stoop/gen/stoop/instance/v1/user_pb";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Avatar from "../../components/Avatar";
import Badge from "../../components/Badge";
import { MessagesIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

const AVATAR = 36;

export const adminName = (admin: InstanceAdmin) => admin.displayName || admin.username;

// One of the people who run the server, drawn as the Members screen
// draws a person: their face, their name, "you" after the reader's own,
// the owner's badge, their handle under it. Everyone but the reader has
// Message at the end, which opens the conversation with them.
export default function AdminRow({
  admin,
  self,
  divided,
  busy,
  origin,
  token,
  onMessage,
}: {
  admin: InstanceAdmin;
  self: boolean;
  divided: boolean;
  // A conversation is being asked for: nothing more is asked meanwhile.
  busy: boolean;
  origin: string;
  token: string;
  onMessage: (admin: InstanceAdmin) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const name = adminName(admin);
  return (
    <View style={[styles.row, divided && styles.divided]} testID={`server-admin-${admin.username}`}>
      <Avatar name={name} fileId={admin.avatarFileId} origin={origin} token={token} size={AVATAR} />
      <View style={styles.main}>
        <View style={styles.byline}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          {self && <Text style={styles.you}>you</Text>}
          {admin.owner && <Badge words="Owner" />}
        </View>
        <Text style={styles.handle} numberOfLines={1}>
          @{admin.username}
        </Text>
      </View>
      {!self && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Message ${name}`}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => onMessage(admin)}
          style={({ pressed }) => [styles.message, busy && styles.dim, pressed && styles.down]}
          testID={`server-admin-message-${admin.username}`}
        >
          <MessagesIcon color={theme.text} size={16} />
          <Text style={styles.words}>Message</Text>
        </Pressable>
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 60,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    divided: {
      borderTopWidth: 1,
      borderTopColor: theme.border,
    },
    main: {
      flex: 1,
      minWidth: 0,
    },
    byline: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    name: {
      flexShrink: 1,
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
    you: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    handle: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    // The least it takes: large text grows it.
    message: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 4,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.raised,
    },
    words: {
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    dim: {
      opacity: tokens.disabled,
    },
    down: {
      opacity: 0.7,
    },
  });
}

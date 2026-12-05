import { badgeCount } from "@stoop/core/unreads";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { hostOf } from "../../api/probe";
import ServerTile from "../../components/ServerTile";
import type { SavedServer } from "../../servers";
import type { Waiting } from "../../servers/useWaiting";
import { type Theme, tokens, useTheme } from "../../theme";

// A server in the You tab's list: its tile and name, and "Current",
// a count of what is new, or "Signed out" with its tile dimmed. Without onPress
// it only shows, as the card over its menu.
export default function ServerEntry({
  server,
  current,
  waiting,
  divided,
  onPress,
  onLongPress,
  onInfo,
  onRemove,
}: {
  server: SavedServer;
  current: boolean;
  waiting?: Waiting;
  divided?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  // What the long press's menu offers, as the row's own actions for a
  // screen reader.
  onInfo?: () => void;
  onRemove?: () => void;
}) {
  const styles = makeStyles(useTheme());
  const ended = !current && waiting?.state === "ended";
  const count = !current && waiting?.state === "ready" ? waiting.count : 0;
  const label = [
    server.name,
    hostOf(server.origin),
    current ? "current server" : ended ? "signed out" : count > 0 ? `${badgeCount(count)} new` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const actions = [
    ...(onInfo ? [{ name: "info", label: "Server info" }] : []),
    ...(onRemove ? [{ name: "remove", label: "Remove from this phone" }] : []),
  ];

  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={label}
      accessibilityActions={actions.length > 0 ? actions : undefined}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "info") onInfo?.();
        if (event.nativeEvent.actionName === "remove") onRemove?.();
      }}
      disabled={!onPress}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, divided && styles.divided, pressed && styles.pressed]}
    >
      <ServerTile name={server.name} origin={server.origin} iconFileId={server.iconFileId} dim={ended} />
      <Text style={styles.name} numberOfLines={1}>
        {server.name}
      </Text>
      {current && <Text style={styles.note}>Current</Text>}
      {ended && <Text style={styles.ended}>Signed out</Text>}
      {count > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{badgeCount(count)}</Text>
        </View>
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
      paddingHorizontal: 14,
      backgroundColor: theme.panel,
    },
    divided: {
      borderTopWidth: 1,
      borderTopColor: theme.border,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    name: {
      flex: 1,
      color: theme.text,
      fontSize: tokens.textBody,
    },
    note: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    ended: {
      color: theme.warn,
      fontSize: tokens.textUi,
    },
    badge: {
      minWidth: 22,
      height: 22,
      paddingHorizontal: 7,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.accent,
    },
    badgeText: {
      color: theme.onAccent,
      fontSize: tokens.textSm,
      fontWeight: "700",
    },
  });
}

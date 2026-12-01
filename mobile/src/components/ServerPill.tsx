import { StyleSheet, Text, View } from "react-native";
import { hostOf } from "../api/probe";
import { type Theme, tokens, useTheme } from "../theme";
import ServerTile from "./ServerTile";

// Which server this sign-in is for, in the header: its tile and its
// address.
export default function ServerPill({
  origin,
  name,
  iconFileId,
}: {
  origin: string;
  name: string;
  iconFileId?: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);

  return (
    <View style={styles.pill} accessible accessibilityLabel={`Server ${hostOf(origin)}`}>
      <ServerTile name={name} origin={origin} iconFileId={iconFileId} size={24} />
      <Text style={styles.host} numberOfLines={1}>
        {hostOf(origin)}
      </Text>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    pill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      maxWidth: 240,
      paddingVertical: 4,
      paddingLeft: 4,
      paddingRight: 12,
      borderRadius: tokens.radiusPill,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
    },
    host: {
      flexShrink: 1,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
  });
}

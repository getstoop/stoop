import { badgeCount } from "@stoop/core/unreads";
import { StyleSheet, Text, View } from "react-native";
import { MutedIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import type { RowMark as Mark } from "./rowMarkRules";

// The end of a channel's row on the Spaces tab (rowMarkRules): the muted
// icon or the mention count in the danger colour. Unread messages
// alone leave it empty: the row's bold name says them.
export default function RowMark({ mark, mentions }: { mark: Mark; mentions: number }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  if (mark === "muted") return <MutedIcon color={theme.textMuted} />;
  if (mark === "mentions") {
    return (
      <View style={styles.badge}>
        <Text style={styles.badgeText}>{badgeCount(mentions)}</Text>
      </View>
    );
  }
  return null;
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    badge: {
      minWidth: 22,
      height: 22,
      paddingHorizontal: 7,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.danger,
    },
    badgeText: {
      color: theme.onAccent,
      fontSize: tokens.textSm,
      fontWeight: "700",
    },
  });
}

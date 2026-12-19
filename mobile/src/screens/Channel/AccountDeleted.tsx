import { isLiquidGlassAvailable } from "expo-glass-effect";
import { Platform, StyleSheet, Text } from "react-native";
import { LockIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import Surface from "./Surface";

// Where the composer would be, in a one-to-one conversation with someone
// who has deleted their account (deletedPartner): it stays to read. On
// the composer's surface, as PostingClosed.
export default function AccountDeleted({ name }: { name: string }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <Surface glass={Platform.OS === "ios" && isLiquidGlassAvailable()} style={styles.card}>
      <LockIcon color={theme.textMuted} />
      <Text style={styles.words} testID="account-deleted">
        <Text style={styles.strong}>{name} deleted their account.</Text> You can still read this conversation.
      </Text>
    </Surface>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    card: {
      marginHorizontal: 8,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 24,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    words: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    strong: {
      color: theme.text,
      fontWeight: "600",
    },
  });
}

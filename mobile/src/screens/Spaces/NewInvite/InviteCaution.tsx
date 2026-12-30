import { useEffect } from "react";
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from "react-native";
import { AlertIcon } from "../../../components/Icons";
import { type Theme, tokens, useTheme } from "../../../theme";

// The New invite sheet's caution, as web's warn callout: what an invite
// with no limit on its uses, no expiry, or neither is open to. Said to a
// screen reader as it appears and as its words change, since it follows
// from a choice just made: Android by the live region, iOS, which has
// none, by an announcement.
export default function InviteCaution({ text }: { text: string }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  useEffect(() => {
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  return (
    <View style={styles.banner} accessibilityLiveRegion="polite" testID="invite-caution">
      <AlertIcon color={theme.warn} size={18} />
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    banner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
      borderColor: theme.warn,
      backgroundColor: theme.warnSoft,
    },
    text: {
      flex: 1,
      color: theme.text,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
  });
}

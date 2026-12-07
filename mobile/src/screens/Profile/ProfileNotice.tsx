import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type Theme, tokens, useTheme } from "../../theme";
import type { Notice } from "./useProfileNotice";

// What the profile says over its foot for a moment (useProfileNotice):
// "Report sent", or a report or block refused once the sheet that asked
// had gone. As the channel's notice: a refusal in the danger colour.
export default function ProfileNotice({ notice }: { notice: Notice }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[styles.toast, { bottom: Math.max(insets.bottom, 8) + 8 }]}
      accessibilityRole="alert"
      testID="profile-notice"
      pointerEvents="none"
    >
      <Text style={[styles.title, notice.done && styles.done]}>{notice.text}</Text>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    toast: {
      position: "absolute",
      left: 16,
      right: 16,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.panel,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
      boxShadow: theme.scheme === "dark" ? "0 6px 20px rgba(0, 0, 0, 0.35)" : "0 6px 20px rgba(30, 25, 20, 0.16)",
    },
    title: {
      color: theme.danger,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    done: {
      color: theme.text,
    },
  });
}

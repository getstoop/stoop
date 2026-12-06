import { Pressable, StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// Why Server info can't show the contact, in the Contact group where the
// contact would be, with the one thing to do about it.
export default function ContactNotice({
  message,
  action,
  onPress,
}: {
  message: string;
  action: string;
  onPress: () => void;
}) {
  const styles = makeStyles(useTheme());
  return (
    <View style={styles.notice}>
      <Text style={styles.message}>{message}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <Text style={styles.label}>{action}</Text>
      </Pressable>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    notice: {
      gap: 12,
      padding: 14,
    },
    message: {
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
    // The least it takes: large text grows it.
    button: {
      minHeight: 44,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: tokens.radiusMd,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.raised,
    },
    pressed: {
      opacity: 0.85,
    },
    label: {
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "600",
      textAlign: "center",
    },
  });
}

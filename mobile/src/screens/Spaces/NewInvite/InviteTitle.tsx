import { Pressable, StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../../theme";

// The New invite sheet's title, and the button at its end that closes it.
export default function InviteTitle({
  title,
  action,
  disabled = false,
  onPress,
  testID,
}: {
  title: string;
  action: string;
  disabled?: boolean;
  onPress: () => void;
  testID: string;
}) {
  const styles = makeStyles(useTheme());
  return (
    <View style={styles.title}>
      <Text style={styles.heading} accessibilityRole="header">
        {title}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action}
        accessibilityState={{ disabled }}
        disabled={disabled}
        testID={testID}
        onPress={onPress}
        style={[styles.action, disabled && styles.off]}
      >
        <Text style={styles.actionText}>{action}</Text>
      </Pressable>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    title: {
      flexDirection: "row",
      alignItems: "center",
      marginLeft: 12,
      marginRight: 4,
      marginBottom: 8,
    },
    heading: {
      flex: 1,
      color: theme.text,
      fontSize: 17,
      fontWeight: "700",
    },
    action: {
      minHeight: 44,
      paddingHorizontal: 8,
      justifyContent: "center",
    },
    actionText: {
      color: theme.accent,
      fontSize: 16,
    },
    off: {
      opacity: tokens.disabled,
    },
  });
}

import { Pressable, StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// The Delete account screen's full-width button: the danger one that
// deletes, or a plain one (Sign in again).
export default function ActionButton({
  label,
  danger = false,
  disabled,
  onPress,
  testID,
}: {
  label: string;
  danger?: boolean;
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  const styles = makeStyles(useTheme());
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        danger ? styles.danger : styles.plain,
        pressed && (danger ? styles.dangerPressed : styles.plainPressed),
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.label, danger ? styles.dangerLabel : styles.plainLabel]}>{label}</Text>
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    button: {
      minHeight: 50,
      borderRadius: tokens.radiusLg,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 8,
      paddingHorizontal: 14,
    },
    danger: {
      backgroundColor: theme.danger,
    },
    dangerPressed: {
      opacity: 0.85,
    },
    plain: {
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
    },
    plainPressed: {
      backgroundColor: theme.hover,
    },
    disabled: {
      opacity: tokens.disabled,
    },
    label: {
      fontSize: tokens.textBody,
      fontWeight: "600",
      textAlign: "center",
    },
    dangerLabel: {
      color: theme.onAccent,
    },
    plainLabel: {
      color: theme.text,
    },
  });
}

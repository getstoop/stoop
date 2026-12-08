import { Pressable, StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// As the terms gate's frame: the label stops growing here.
const FRAME_SCALE = 1.5;

// One of the step's buttons, in the terms gate's two looks: primary
// (Accept's) and secondary (Decline's).
export default function StepButton({
  label,
  accessibilityLabel,
  primary = false,
  disabled,
  onPress,
  testID,
}: {
  label: string;
  accessibilityLabel?: string;
  primary?: boolean;
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  const styles = makeStyles(useTheme());
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        primary ? styles.primary : styles.secondary,
        pressed && (primary ? styles.pressed : styles.secondaryPressed),
        disabled && styles.disabled,
      ]}
    >
      <Text
        style={[styles.label, primary ? styles.primaryLabel : styles.secondaryLabel]}
        maxFontSizeMultiplier={FRAME_SCALE}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // A height to grow from: large type takes a second line.
    button: {
      minHeight: 50,
      borderRadius: tokens.radiusMd,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 8,
      paddingHorizontal: 14,
    },
    primary: {
      backgroundColor: theme.accent,
    },
    pressed: {
      opacity: 0.85,
    },
    secondary: {
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
    },
    secondaryPressed: {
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
    primaryLabel: {
      color: theme.onAccent,
    },
    secondaryLabel: {
      color: theme.text,
    },
  });
}

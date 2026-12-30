import { Pressable, StyleSheet, Text, View } from "react-native";
import { EXPIRY_OPTIONS } from "@stoop/core/inviteForm";
import { type Theme, tokens, useTheme } from "../../../theme";

// How long a new invite lasts: one of web's list, as do not disturb's
// durations are picked (NotificationSettings/DurationChips).
export default function ExpiryChips({
  picked,
  locked,
  onPick,
}: {
  // In seconds; 0 is never.
  picked: number;
  locked: boolean;
  onPick: (seconds: number) => void;
}) {
  const styles = makeStyles(useTheme());
  return (
    <View>
      <Text style={styles.label}>Expires after</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Expires after" style={styles.chips}>
        {EXPIRY_OPTIONS.map(({ label, seconds }) => {
          const checked = seconds === picked;
          return (
            <Pressable
              key={seconds}
              accessibilityRole="radio"
              accessibilityState={{ checked, disabled: locked }}
              disabled={locked}
              testID={`invite-expiry-${seconds}`}
              onPress={() => onPick(seconds)}
              style={styles.target}
            >
              {({ pressed }) => (
                <View style={[styles.chip, checked && styles.checked, pressed && styles.pressed]}>
                  <Text style={[styles.chipLabel, checked && styles.checkedLabel]}>{label}</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    label: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    chips: {
      flexDirection: "row",
      flexWrap: "wrap",
      columnGap: 8,
    },
    // 44 high to tap, around a pill of 34.
    target: {
      justifyContent: "center",
      height: 44,
    },
    chip: {
      justifyContent: "center",
      height: 34,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusPill,
      borderWidth: 1,
      borderColor: theme.border,
    },
    checked: {
      borderColor: theme.accent,
      backgroundColor: theme.accentSoft,
    },
    pressed: {
      opacity: 0.85,
    },
    chipLabel: {
      color: theme.text,
      fontSize: tokens.textUi,
    },
    checkedLabel: {
      fontWeight: "600",
    },
  });
}

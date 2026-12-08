import { Pressable, StyleSheet, Text, View } from "react-native";
import { CheckIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// A labelled choice of one from a few, as segments of one control, the
// chosen one raised and ticked: a poll's one-or-several (PollChoice), an
// event's kind of place (EventPlaceFields). A screen reader hears a radio
// group.
export default function Segmented<Value extends string>({
  label,
  options,
  value,
  disabled,
  onChange,
  testID,
}: {
  // Said above it, and the group's name to a screen reader.
  label: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  disabled: boolean;
  onChange: (value: Value) => void;
  // Each segment's test id is this with "-" and its value.
  testID?: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.choice} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((option) => {
          const on = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityLabel={option.label}
              accessibilityState={{ checked: on, disabled }}
              disabled={disabled}
              testID={testID ? `${testID}-${option.value}` : undefined}
              onPress={() => onChange(option.value)}
              style={[styles.half, on && styles.halfOn]}
            >
              {on && <CheckIcon color={theme.text} size={14} />}
              <Text style={[styles.halfText, on && styles.halfTextOn]} numberOfLines={1}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    field: {
      gap: 6,
    },
    label: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    choice: {
      flexDirection: "row",
      padding: 2,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    half: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      minHeight: 44,
      paddingHorizontal: 8,
      borderRadius: tokens.radius,
    },
    halfOn: {
      backgroundColor: theme.raised,
    },
    halfText: {
      flexShrink: 1,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
    halfTextOn: {
      color: theme.text,
    },
  });
}

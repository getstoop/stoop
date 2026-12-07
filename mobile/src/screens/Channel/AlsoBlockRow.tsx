import { alsoBlockLabel, BLOCK_OFFER_BODY_MOBILE } from "@stoop/core/reports";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { CheckIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// The report sheet's "Also block <name>" checkbox (ReportSheet), off
// until ticked, with what a block does and where mobile undoes one
// under it, in web's words (core/reports).
export default function AlsoBlockRow({
  name,
  checked,
  disabled,
  testID,
  onChange,
}: {
  name: string;
  checked: boolean;
  disabled: boolean;
  testID: string;
  onChange: (checked: boolean) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <View style={styles.field}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={alsoBlockLabel(name)}
        accessibilityState={{ checked, disabled }}
        testID={testID}
        disabled={disabled}
        onPress={() => onChange(!checked)}
        style={({ pressed }) => [styles.row, checked && styles.rowOn, pressed && styles.pressed]}
      >
        <View style={[styles.mark, checked && styles.markOn]}>
          {checked && <CheckIcon color={theme.onAccent} size={13} />}
        </View>
        <Text style={styles.label}>{alsoBlockLabel(name)}</Text>
      </Pressable>
      <Text style={styles.muted}>{BLOCK_OFFER_BODY_MOBILE}</Text>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    field: {
      gap: 6,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 48,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    rowOn: {
      borderColor: theme.accent,
    },
    pressed: {
      backgroundColor: theme.raised,
    },
    mark: {
      width: 22,
      height: 22,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: theme.textMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    markOn: {
      borderColor: theme.accent,
      backgroundColor: theme.accent,
    },
    label: {
      flex: 1,
      color: theme.text,
      fontSize: 16,
    },
    muted: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
  });
}

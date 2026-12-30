import { Pressable, StyleSheet, Text, View } from "react-native";
import { CheckIcon } from "../../../components/Icons";
import { type Theme, tokens, useTheme } from "../../../theme";

// The New invite sheet's "Unlimited uses" checkbox, under Max uses: ticked,
// the invite has no limit and the number above it is set aside.
export default function UnlimitedRow({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel="Unlimited uses"
      accessibilityState={{ checked, disabled }}
      testID="invite-unlimited"
      disabled={disabled}
      hitSlop={8}
      onPress={() => onChange(!checked)}
      style={({ pressed }) => [styles.row, (disabled || pressed) && styles.dim]}
    >
      <View style={[styles.mark, checked && styles.markOn]}>
        {checked && <CheckIcon color={theme.onAccent} size={13} />}
      </View>
      <Text style={styles.label}>Unlimited uses</Text>
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 32,
    },
    dim: {
      opacity: tokens.disabled,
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
      color: theme.text,
      fontSize: tokens.textUi,
    },
  });
}

import { alsoBlockLabel, BLOCK_OFFER_BODY_MOBILE } from "@stoop/core/reports";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { BlockIcon, CheckIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// What a block does, in a few words, for a screen reader while the
// row's explanation is hidden (unticked).
const HINT = "Hides their messages and direct messages, and silences alerts from them.";

// The report sheet's "Also block <name>" checkbox (ReportSheet): one
// quiet dashed row, set apart from the form, until it is ticked; ticked,
// it turns danger-coloured and says what a block does and where mobile
// undoes one (BLOCK_OFFER_BODY_MOBILE, core/reports) inside it. Every
// border is one width and one colour in both states, which is what
// React Native draws dashed, alike on iOS and Android.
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
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={checked ? `${alsoBlockLabel(name)}. ${BLOCK_OFFER_BODY_MOBILE}` : alsoBlockLabel(name)}
      accessibilityHint={checked ? undefined : HINT}
      accessibilityState={{ checked, disabled }}
      testID={testID}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      style={({ pressed }) => [styles.row, checked ? styles.rowOn : styles.rowOff, pressed && styles.pressed]}
    >
      <View style={styles.line}>
        <View style={[styles.mark, checked && styles.markOn]}>
          {checked && <CheckIcon color={theme.onAccent} size={13} />}
        </View>
        <Text style={styles.label}>{alsoBlockLabel(name)}</Text>
        <BlockIcon color={checked ? theme.danger : theme.textMuted} size={20} />
      </View>
      {checked && <Text style={styles.body}>{BLOCK_OFFER_BODY_MOBILE}</Text>}
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      gap: 8,
      minHeight: 52,
      marginTop: 8,
      paddingHorizontal: 12,
      paddingVertical: 12,
      justifyContent: "center",
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
    },
    // No token is a step stronger than the fields' border: the muted
    // text colour is the closest.
    rowOff: {
      borderStyle: "dashed",
      borderColor: theme.textMuted,
      backgroundColor: "transparent",
    },
    rowOn: {
      borderStyle: "solid",
      borderColor: theme.danger,
      backgroundColor: theme.dangerSoft,
    },
    pressed: {
      opacity: 0.85,
    },
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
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
      borderColor: theme.danger,
      backgroundColor: theme.danger,
    },
    label: {
      flex: 1,
      color: theme.text,
      fontSize: 16,
      fontWeight: "600",
    },
    body: {
      color: theme.text,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
  });
}

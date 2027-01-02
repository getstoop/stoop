import { StyleSheet } from "react-native";
import { type Theme, tokens } from "../../theme";

// The looks the sheet's two steps share: the header, the field and the
// button at the foot.
export function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      paddingTop: 8,
      backgroundColor: theme.surface,
    },
    // As New message's: Cancel, the title, and Cancel's width again so
    // the title sits in the middle.
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      height: 44,
      paddingHorizontal: 8,
    },
    headerButton: {
      minWidth: 60,
      height: 44,
      paddingHorizontal: 8,
      justifyContent: "center",
    },
    headerLabel: {
      color: theme.accent,
      fontSize: tokens.textBody,
    },
    title: {
      color: theme.text,
      fontSize: 17,
      fontWeight: "700",
    },
    main: {
      gap: 18,
      paddingTop: 16,
      paddingHorizontal: 24,
      paddingBottom: 24,
    },
    field: {
      gap: 6,
    },
    label: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    input: {
      height: 48,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
      color: theme.text,
      fontSize: tokens.textBody,
    },
    inputFocused: {
      borderColor: theme.accent,
    },
    hint: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    footer: {
      paddingHorizontal: 24,
    },
    createRow: {
      minHeight: 44,
      marginBottom: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    createLabel: {
      color: theme.accent,
      fontSize: tokens.textBody,
    },
    button: {
      flexDirection: "row",
      gap: 10,
      height: 50,
      borderRadius: tokens.radiusMd,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.accent,
    },
    disabled: {
      opacity: tokens.disabled,
    },
    pressed: {
      opacity: 0.85,
    },
    // Shrinks, so a long space or server name is cut short inside the
    // button and not run past its edges.
    buttonLabel: {
      flexShrink: 1,
      color: theme.onAccent,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
  });
}

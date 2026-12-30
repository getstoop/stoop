import { type ReactNode, type RefObject, useState } from "react";
import {
  type KeyboardTypeOptions,
  type LayoutChangeEvent,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// One text field of the event's form (EventForm) and the new invite's
// (Spaces/NewInvite): its label, with a
// count or "Optional" at its end, the field, a hint under it, and the
// problem said under it in place of the hint, the field's border marked.
export default function EventTextField({
  label,
  labelShown = true,
  value,
  onChangeText,
  onBlur,
  onFocus,
  onLayout,
  inputRef,
  locked,
  off = false,
  placeholder,
  counter,
  hint,
  error,
  icon,
  multiline = false,
  keyboardType,
  url = false,
  maxLength,
  testID,
}: {
  // Said above the field, and to a screen reader.
  label: string;
  // Not above a place's field, whose kind is picked just above it.
  labelShown?: boolean;
  value: string;
  onChangeText: (text: string) => void;
  // The field was left: its problems are said from then on.
  onBlur?: () => void;
  // The field has the caret, for the form to bring it into view.
  onFocus?: () => void;
  onLayout?: (event: LayoutChangeEvent) => void;
  inputRef?: RefObject<TextInputInstance | null>;
  locked: boolean;
  // Set aside by a choice beside it: dimmed, its label too, and not to be
  // typed in.
  off?: boolean;
  placeholder?: string;
  counter?: string;
  hint?: string;
  error: string | null;
  // Before the words, in the field, as the design draws a place's.
  icon?: ReactNode;
  multiline?: boolean;
  keyboardType?: KeyboardTypeOptions;
  // A web address: no capitals, no corrections.
  url?: boolean;
  // A cap well past the limit, so a paste is not cut silently: the form
  // says what is too long.
  maxLength?: number;
  testID?: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field} onLayout={onLayout}>
      {labelShown && (
        <View style={styles.head}>
          <Text style={[styles.label, off && styles.off]}>{label}</Text>
          {counter !== undefined && <Text style={styles.counter}>{counter}</Text>}
        </View>
      )}
      <View
        style={[
          styles.box,
          multiline && styles.boxTall,
          focused && styles.focused,
          !!error && styles.bad,
          off && styles.off,
        ]}
      >
        {icon}
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChangeText}
          editable={!locked && !off}
          accessibilityState={{ disabled: off }}
          placeholder={placeholder}
          placeholderTextColor={theme.textMuted}
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          testID={testID}
          multiline={multiline}
          keyboardType={keyboardType}
          autoCapitalize={url ? "none" : "sentences"}
          autoCorrect={!url}
          maxLength={maxLength}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          style={[styles.input, multiline && styles.inputTall]}
        />
      </View>
      {error ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    field: {
      gap: 6,
    },
    head: {
      flexDirection: "row",
      justifyContent: "space-between",
    },
    label: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    counter: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    off: {
      opacity: tokens.disabled,
    },
    box: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 48,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    boxTall: {
      alignItems: "flex-start",
      paddingTop: 12,
    },
    focused: {
      borderColor: theme.accent,
    },
    bad: {
      borderColor: theme.danger,
    },
    input: {
      flex: 1,
      paddingVertical: 8,
      color: theme.text,
      fontSize: 16,
    },
    // Three lines or so, growing to six, then scrolling.
    inputTall: {
      minHeight: 72,
      maxHeight: 140,
      paddingTop: 0,
      textAlignVertical: "top",
    },
    hint: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    error: {
      color: theme.danger,
      fontSize: tokens.textSm,
    },
  });
}

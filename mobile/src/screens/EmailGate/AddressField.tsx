import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// The labelled address field, as Forgot password's.
export default function AddressField({
  value,
  onChange,
  onSubmit,
  editable,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  editable: boolean;
}) {
  const styles = makeStyles(useTheme());
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={styles.label} nativeID="email-gate-address">
        Email address
      </Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onSubmitEditing={onSubmit}
        editable={editable}
        accessibilityLabel="Email address"
        accessibilityLabelledBy="email-gate-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        returnKeyType="send"
        testID="email-gate-address"
        style={[styles.input, focused && styles.inputFocused]}
      />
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
  });
}

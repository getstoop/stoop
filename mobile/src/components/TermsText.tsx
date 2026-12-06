import { TERMS, TERMS_VERSION } from "@stoop/core/terms";
import { StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../theme";

// The terms of use as every screen that shows them draws them: the
// wording in web/src/core/terms.ts, which web bundles too, under its
// version, as web's TermsText. It scrolls nothing itself: the screen
// puts it in a scroll view of its own. `title` draws the terms' own
// title first, for a screen with no heading over them.
export default function TermsText({ title }: { title?: boolean }) {
  const styles = makeStyles(useTheme());
  return (
    <View style={styles.terms}>
      {title && (
        <Text style={styles.title} accessibilityRole="header">
          {TERMS.title}
        </Text>
      )}
      {TERMS.placeholder && (
        <View style={styles.placeholder}>
          <Text style={styles.placeholderLabel}>Placeholder wording</Text>
        </View>
      )}
      <Text style={styles.version}>Version {TERMS_VERSION}</Text>
      {TERMS.sections.map((section) => (
        <View key={section.heading} style={styles.section}>
          <Text style={styles.heading} accessibilityRole="header">
            {section.heading}
          </Text>
          {section.paragraphs.map((paragraph) => (
            <Text key={paragraph} style={styles.paragraph}>
              {paragraph}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

const GAP = 8;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    terms: {
      gap: GAP,
    },
    title: {
      marginBottom: 4,
      color: theme.text,
      fontSize: tokens.textXl,
      fontWeight: "700",
    },
    placeholder: {
      alignSelf: "flex-start",
      paddingVertical: 2,
      paddingHorizontal: 8,
      borderRadius: tokens.radiusPill,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: theme.warn,
    },
    placeholderLabel: {
      color: theme.warn,
      fontSize: tokens.textXs,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    version: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    // A section's heading stands a little further from what is above it
    // than its paragraphs do from each other.
    section: {
      gap: GAP,
      marginTop: GAP,
    },
    heading: {
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "700",
    },
    paragraph: {
      color: theme.text,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingBody,
    },
  });
}

import { useRouter } from "expo-router";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type Theme, tokens, useTheme } from "../theme";

// The first screen someone sees with no server added: the mark, a line
// on what Stoop is, the two ways in, and About (screens/About).

export default function Welcome() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const styles = makeStyles(theme);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}
    >
      <View style={styles.hero}>
        <Image
          source={require("../../assets/mark.png")}
          style={styles.mark}
          tintColor={theme.accent}
          accessibilityRole="image"
          accessibilityLabel="Stoop"
        />
        <Text style={styles.title} accessibilityRole="header">
          Stoop
        </Text>
        <Text style={styles.tagline}>
          Chat with your people, on a server one of you runs.
        </Text>
      </View>
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push("/add-server")}
          style={({ pressed }) => [styles.button, styles.primary, pressed && styles.pressed]}
        >
          <Text style={[styles.label, styles.primaryLabel]}>Add a server</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push("/invite")}
          style={({ pressed }) => [styles.button, styles.secondary, pressed && styles.pressed]}
        >
          <Text style={styles.label}>I have an invite link</Text>
        </Pressable>
        <Text style={styles.hint}>
          Whoever runs your community's server can give you its address or an
          invite link.
        </Text>
        <Pressable
          accessibilityRole="button"
          testID="about-link"
          onPress={() => router.push("/about")}
          style={({ pressed }) => [styles.about, pressed && styles.pressed]}
        >
          <Text style={styles.aboutLabel}>About Stoop</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    // Fills the screen, and scrolls when large text makes it taller.
    content: {
      flexGrow: 1,
      paddingHorizontal: 24,
    },
    hero: {
      flexGrow: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 16,
    },
    mark: {
      width: 96,
      height: 96,
    },
    title: {
      marginTop: 8,
      color: theme.text,
      fontSize: tokens.textDisplay,
      lineHeight: tokens.textDisplay * tokens.leadingTight,
      fontWeight: "700",
    },
    tagline: {
      maxWidth: 280,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
      textAlign: "center",
    },
    actions: {
      gap: 12,
    },
    button: {
      height: 50,
      borderRadius: tokens.radiusMd,
      alignItems: "center",
      justifyContent: "center",
    },
    primary: {
      backgroundColor: theme.accent,
    },
    secondary: {
      backgroundColor: theme.panel,
      borderWidth: 1,
      borderColor: theme.border,
    },
    pressed: {
      opacity: 0.85,
    },
    label: {
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
    primaryLabel: {
      color: theme.onAccent,
    },
    hint: {
      marginTop: 8,
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
      textAlign: "center",
    },
    about: {
      minHeight: 48,
      alignItems: "center",
      justifyContent: "center",
    },
    aboutLabel: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      fontWeight: "600",
      textDecorationLine: "underline",
    },
  });
}

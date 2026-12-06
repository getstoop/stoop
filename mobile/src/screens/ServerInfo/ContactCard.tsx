import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import type { ContactView } from "../../api/contact";
import { ExternalIcon, MailIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import ContactNotice from "./ContactNotice";

// What Server info's Contact group holds: the contact as a row that
// opens it (a link in the browser, an address in the mail app), "No
// contact set.", or why it can't be shown: the sign-in to that server
// ended, or the server didn't answer.
export default function ContactCard({
  view,
  name,
  onSignIn,
  onRetry,
}: {
  view: { state: "loading" } | ContactView;
  // The server's, for the sentence about signing in.
  name: string;
  onSignIn: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);

  if (view.state === "loading") {
    return (
      <View style={[styles.row, styles.loading]} accessible accessibilityLabel="Loading the contact">
        <ActivityIndicator color={theme.textMuted} />
      </View>
    );
  }

  if (view.state === "ended") {
    return <ContactNotice message={`Sign in to ${name} to see its contact.`} action="Sign in again" onPress={onSignIn} />;
  }

  if (view.state === "failed") {
    return <ContactNotice message="Couldn't load the contact." action="Try again" onPress={onRetry} />;
  }

  const { contact } = view;
  if (!contact) {
    return (
      <View style={styles.row}>
        <Text style={styles.none}>No contact set.</Text>
      </View>
    );
  }

  const link = contact.kind === "link";
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={contact.text}
      accessibilityHint={link ? "Opens in the browser" : "Starts an email"}
      testID="server-contact"
      onPress={() => Linking.openURL(contact.href).catch(() => {})}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Text style={styles.contact}>{contact.text}</Text>
      {link ? <ExternalIcon color={theme.textMuted} size={18} /> : <MailIcon color={theme.textMuted} size={18} />}
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // The least a row takes: a long contact, or large text, wraps and
    // the row grows.
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 52,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    loading: {
      justifyContent: "center",
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    contact: {
      flex: 1,
      color: theme.accent,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
    none: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textBody,
    },
  });
}

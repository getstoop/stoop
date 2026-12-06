import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type ContactView, loadContact } from "../../api/contact";
import Section from "../../components/Section";
import ServerTile from "../../components/ServerTile";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import ContactCard from "./ContactCard";

// What a saved server is and how to reach whoever runs it, from the
// server's menu on the You tab; web's is About this server
// (web/src/routes/Profile/AboutServerSection.tsx). The icon, name and
// description are the ones kept with the saved server, so they show
// whatever the server answers; the contact is asked of the server with
// its own sign-in (api/contact.ts), which need not be the server the app
// is on.

type State = { state: "loading" } | ContactView;

export default function ServerInfo({ server }: { server: SavedServer }) {
  const insets = useSafeAreaInsets();
  const styles = makeStyles(useTheme());
  const signInAgain = useSignInAgain(server.origin);
  const [view, setView] = useState<State>({ state: "loading" });

  // Only the latest load started is shown, and leaving makes none the
  // latest. Not asked again when the saved name or icon is refreshed
  // under the screen; a new sign-in to the server makes the screen anew
  // (the route's key).
  const { id, origin } = server;
  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    setView({ state: "loading" });
    const next = await loadContact({ id, origin });
    if (mine === latest.current) setView(next);
  }, [id, origin]);
  useEffect(() => {
    load();
    return () => {
      latest.current++;
    };
  }, [load]);

  const ended = view.state === "ended";
  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
      <View style={styles.server}>
        <ServerTile name={server.name} origin={origin} iconFileId={server.iconFileId} size={72} dim={ended} />
        <Text style={styles.title} accessibilityRole="header">
          {server.name}
        </Text>
        {!!server.description && <Text style={styles.description}>{server.description}</Text>}
      </View>
      <View style={styles.contact}>
        <Section title="Contact">
          <ContactCard view={view} name={server.name} onSignIn={signInAgain} onRetry={load} />
        </Section>
        {view.state === "ready" && view.contact && (
          <Text style={styles.caption}>
            Whoever runs this server. Ask them about anything on it: its people, its messages, your account.
          </Text>
        )}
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
    content: {
      gap: 20,
      paddingTop: 8,
      paddingHorizontal: 16,
    },
    // As over sign-in's options.
    server: {
      alignItems: "center",
      gap: 12,
      paddingBottom: 8,
    },
    title: {
      color: theme.text,
      fontSize: tokens.textDisplay,
      lineHeight: tokens.textDisplay * tokens.leadingTight,
      fontWeight: "700",
      textAlign: "center",
    },
    description: {
      maxWidth: 300,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
      textAlign: "center",
    },
    contact: {
      gap: 8,
    },
    caption: {
      marginHorizontal: 4,
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
  });
}

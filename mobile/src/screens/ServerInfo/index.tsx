import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type AdminsView, loadAdmins } from "../../api/admins";
import Section from "../../components/Section";
import ServerTile from "../../components/ServerTile";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import AdminsCard from "./AdminsCard";
import { useMessageAdmin } from "./useMessageAdmin";

// What a saved server is and who runs it, from the server's menu on the
// You tab; web's is About this server. The icon, name and description
// are the ones kept with the saved server, so they show whatever the
// server answers; its admins are asked of the server with its own
// sign-in (api/admins.ts), which need not be the server the app is on,
// and each but the reader can be messaged (useMessageAdmin.ts).

type State = { state: "loading" } | AdminsView;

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
    const next = await loadAdmins({ id, origin });
    if (mine === latest.current) setView(next);
  }, [id, origin]);
  useEffect(() => {
    load();
    return () => {
      latest.current++;
    };
  }, [load]);

  const { busy, message } = useMessageAdmin(id, origin);
  const token = view.state === "ready" ? view.token : "";

  // Nobody to message when the reader is the only admin.
  const others = view.state === "ready" && view.admins.some((admin) => admin.userId !== view.readerId);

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
      <View style={styles.admins}>
        <Section title="Server admins">
          <AdminsCard
            view={view}
            name={server.name}
            origin={origin}
            busy={busy}
            onMessage={(admin) => void message(token, admin)}
            onSignIn={signInAgain}
            onRetry={load}
          />
        </Section>
        {view.state === "ready" && view.admins.length > 0 && (
          <Text style={styles.caption}>
            {others
              ? "The people who run this server. Message them about anything on it: its people, its messages, your account."
              : "The people who run this server."}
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
    admins: {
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

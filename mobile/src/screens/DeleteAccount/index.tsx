import { InstanceRole } from "@stoop/gen/stoop/auth/v1/auth_pb";
import type { Bot } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import { Stack, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, BackHandler, ScrollView, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { botsGoing, loadBots } from "../../api/bots";
import { deleteAccount } from "../../api/deleteAccount";
import { loadSignedInMe } from "../../api/me";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import type { SavedServer } from "../../servers";
import { useLeaveServer } from "../../servers/useLeaveServer";
import { type Theme, tokens, useTheme } from "../../theme";
import ActionButton from "./ActionButton";
import BotsGoing from "./BotsGoing";
import { confirmDelete } from "./confirmDelete";

// Deleting your account on the current server, from the You tab: what
// stays and what goes, in web's words (DeleteAccountForm), then the
// system's second ask (confirmDelete). A server admin also sees the bots
// that stop with the account, and can't delete before that list is in
// (or has failed), so a fast press can't skip it. A sign-in too old for
// the server asks to sign in again, as the email step does; any other
// refusal (the owner, the last admin) is said in the server's words.
// While the delete is out the screen can't be left. Once deleted, the
// server comes off this phone as a sign-out takes it
// (useLeaveServer), drafts and all, and the route's guard leaves for the
// next server or the start.

// What is said under the paragraph after a press.
type Line = { kind: "confirm" } | { kind: "ended" } | { kind: "error"; text: string };

export default function DeleteAccount({ server }: { server: SavedServer }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const signInAgain = useSignInAgain(server.origin);
  const leave = useLeaveServer();
  // The bots that go with the account: undefined while still asked, empty
  // for anyone but a server admin, or when the list couldn't be had.
  const [bots, setBots] = useState<Bot[] | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<Line | null>(null);
  // An answer can come after the screen has gone.
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  useEffect(() => {
    let live = true;
    (async () => {
      const me = await loadSignedInMe(server);
      if (me.state !== "ready" || me.user.role !== InstanceRole.ADMIN) return [];
      const all = await loadBots(server.origin, me.token).catch(() => []);
      return botsGoing(all, me.user.id);
    })().then((going) => live && setBots(going));
    return () => {
      live = false;
    };
  }, [server]);

  const run = async () => {
    setBusy(true);
    setLine(null);
    const outcome = await deleteAccount(server);
    // A deleted account's server comes off this phone even if the screen
    // has gone meanwhile: its session, push keys and drafts are dead.
    if (outcome.state === "done") {
      try {
        await leave(server);
      } catch {
        if (!alive.current) return;
        setBusy(false);
        Alert.alert(`Couldn't sign out of ${server.name}`);
      }
      return;
    }
    if (!alive.current) return;
    setBusy(false);
    setLine(outcome.state === "failed" ? { kind: "error", text: outcome.message } : { kind: outcome.state });
  };

  // No leaving while the delete is out: no back button, no swipe, and
  // Android's back does nothing, so the answer lands on this screen.
  const latestBusy = useRef(busy);
  latestBusy.current = busy;
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => latestBusy.current);
      return () => sub.remove();
    }, []),
  );

  const signInFirst = line?.kind === "confirm" || line?.kind === "ended";

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 16 }]}
      testID="delete-account-screen"
    >
      <Stack.Screen options={{ gestureEnabled: !busy, headerBackVisible: !busy }} />
      <Text style={styles.about}>
        Your messages stay where they were, under your username with a “(deleted)” mark. Your profile, avatar, bio and
        pronouns go, every device is logged out, and your tokens stop working. Spaces you own pass to their
        longest-serving admin. Your username stays held unless an admin frees it.
      </Text>
      <Text style={styles.warning}>This can’t be undone, not even by an admin.</Text>
      {bots !== undefined && bots.length > 0 && <BotsGoing bots={bots} />}
      {line?.kind === "confirm" && (
        <Text style={styles.about}>Sign in again to confirm your identity, then delete your account.</Text>
      )}
      {line?.kind === "ended" && (
        <Text style={styles.about}>Your sign-in to {server.name} has ended. Sign in again to carry on.</Text>
      )}
      {line?.kind === "error" && (
        <Text style={styles.error} accessibilityRole="alert" testID="delete-account-error">
          {line.text}
        </Text>
      )}
      {signInFirst ? (
        <ActionButton label="Sign in again" disabled={false} onPress={signInAgain} testID="delete-account-sign-in" />
      ) : (
        <ActionButton
          danger
          label="Delete my account…"
          disabled={busy || bots === undefined}
          onPress={() => confirmDelete(server, run)}
          testID="delete-account-button"
        />
      )}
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
      gap: 16,
      paddingTop: 8,
      paddingHorizontal: 16,
    },
    about: {
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
    warning: {
      color: theme.danger,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
      fontWeight: "700",
    },
    error: {
      color: theme.danger,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
  });
}

import { botsGoing } from "@stoop/core/botAccess";
import { InstanceRole } from "@stoop/gen/stoop/auth/v1/auth_pb";
import type { Bot } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import { useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { loadBots } from "../../api/bots";
import { deleteAccount } from "../../api/deleteAccount";
import { loadSignedInMe } from "../../api/me";
import { useRecentSignIn } from "../../hooks/useRecentSignIn";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import type { SavedServer } from "../../servers";
import { useLeaveServer } from "../../servers/useLeaveServer";
import { type Theme, tokens, useTheme } from "../../theme";
import ActionButton from "./ActionButton";
import BotsGoing from "./BotsGoing";
import { confirmDelete } from "./confirmDelete";
import { formFace, type Line } from "./formFace";

// Deleting your account on a server: what stays and what goes, in web's
// words (DeleteAccountForm), then the system's second ask
// (confirmDelete). On the Delete account screen (index.tsx) and on the
// email step (screens/EmailGate), which holds the account away from
// every other screen. A server admin also sees the bots that stop with
// the account, and can't delete before that list is in (or has failed),
// so a fast press can't skip it. A sign-in too old for the server asks to
// sign in again from the start (useRecentSignIn, formFace), and so does
// the server's refusal of one that aged on the screen; any other refusal
// (the owner, the last admin) is said in the server's words. Once deleted, the
// server comes off this phone as a sign-out takes it (useLeaveServer),
// drafts and all, even if the form has gone meanwhile, and the route's
// guard leaves for the next server or the start. `onBusy` says while
// the delete is out, for the screen around it to stay put; `back` is the
// path Sign in again lands on afterwards, the screen's own (index.tsx),
// where it has one.

export default function DeleteAccountForm({
  server,
  onBusy,
  back,
}: {
  server: SavedServer;
  onBusy?: (busy: boolean) => void;
  back?: string;
}) {
  const styles = makeStyles(useTheme());
  const signInAgain = useSignInAgain(server.origin, back);
  const leave = useLeaveServer();
  const recent = useRecentSignIn(server);
  // The bots that go with the account: undefined while still asked, empty
  // for anyone but a server admin, or when the list couldn't be had.
  const [bots, setBots] = useState<Bot[] | undefined>(undefined);
  const [busy, setBusyHere] = useState(false);
  const [line, setLine] = useState<Line | null>(null);
  // An answer can come after the form has gone.
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const setBusy = (next: boolean) => {
    setBusyHere(next);
    onBusy?.(next);
  };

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
    // A deleted account's server comes off this phone even if the form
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

  const face = formFace(line, recent, busy, bots === undefined);

  return (
    <View style={styles.form}>
      <Text style={styles.about}>
        Your messages stay where they were, under your username with a “(deleted)” mark. Your profile, avatar, bio,
        pronouns and notes to self go, every device is logged out, and your tokens stop working. Spaces you own pass to their
        longest-serving admin. Your username stays held unless an admin frees it.
      </Text>
      <Text style={styles.warning}>This can’t be undone, not even by an admin.</Text>
      {bots !== undefined && bots.length > 0 && <BotsGoing bots={bots} />}
      {face.line?.kind === "confirm" && (
        <Text style={styles.about}>Sign in again to confirm your identity, then delete your account.</Text>
      )}
      {face.line?.kind === "ended" && (
        <Text style={styles.about}>Your sign-in to {server.name} has ended. Sign in again to carry on.</Text>
      )}
      {face.line?.kind === "error" && (
        <Text style={styles.error} accessibilityRole="alert" testID="delete-account-error">
          {face.line.text}
        </Text>
      )}
      {face.signInFirst ? (
        <ActionButton label="Sign in again" disabled={false} onPress={signInAgain} testID="delete-account-sign-in" />
      ) : (
        <ActionButton
          danger
          label="Delete my account…"
          disabled={face.waiting}
          onPress={() => confirmDelete(server, run)}
          testID="delete-account-button"
        />
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    form: {
      gap: 16,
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

import type { MyEmail } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type EmailOutcome, requestEmail, resendEmail, unreachedText } from "../../api/accountEmail";
import { RetryIcon } from "../../components/Icons";
import ServerTile from "../../components/ServerTile";
import { useKeyboardHeight } from "../../hooks/useKeyboardHeight";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import ServerChip from "../../components/ServerChip";
import type { Checked } from "../../email/gateRules";
import { forgetTyped, keepTyped, typedFor } from "../../email/typedAddress";
import { CurrentServer, type SavedServer, useServers } from "../../servers";
import { confirmSignOut } from "../../servers/confirmSignOut";
import { useLeaveServer } from "../../servers/useLeaveServer";
import { type Theme, tokens, useTheme } from "../../theme";
import DeleteAccountForm from "../DeleteAccount/DeleteAccountForm";
import AddressField from "./AddressField";
import StepButton from "./StepButton";
import { canCancel, canSend, checkedLine, chipShown, type Line, startsEditing, stepFor } from "./steps";

// The email step: what a server shows in place of its screens while it
// holds the account for a confirmed address (src/email/EmailGated.tsx
// decides). Laid out as the terms gate, with the server named, and,
// unlike it, the server switcher row at the foot: the step holds only
// this server, so the others stay in reach. Delete account, under Sign
// out as on web, puts the account's deletion in the step's place
// (DeleteAccountForm, as on the You tab's screen, which the step keeps
// out of reach), with Keep my account to come back.
export default function EmailGate({
  server,
  gate,
  onEmail,
  onCheck,
  onEnded,
}: {
  server: SavedServer;
  gate: { state: "add" } | { state: "sent"; address: string };
  // The account's addresses changed; undefined when the server didn't say.
  onEmail: (email: MyEmail | undefined) => void;
  // Asks the server now whether the address is confirmed; settles with
  // what it found once it has answered.
  onCheck: () => Promise<Checked>;
  // The sign-in turned out to be over: the server's screens say so.
  onEnded: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const styles = makeStyles(theme);
  const leave = useLeaveServer();
  const { servers } = useServers();
  // The server's own sign-in, over the step. A new sign-in ends this
  // session (servers/replacedSession.ts) and comes back to the step; backing
  // out leaves both as they were.
  const signInAgain = useSignInAgain(server.origin);
  // What was typed before a Sign in again, which mounts the step anew,
  // and may do so more than once before the person lands on it.
  const [kept] = useState(() => typedFor(server.id));
  const [address, setAddress] = useState(kept);
  const [confirming, setConfirming] = useState(false);
  // Use a different address: the field, over a link that stays good until
  // another is sent. Open from the start with an address kept for it.
  const [editing, setEditing] = useState(() => startsEditing(kept));
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [line, setLine] = useState<Line | null>(null);
  // Delete account's face, and whether its delete is out.
  const [deleting, setDeleting] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const backState = useRef({ deleting, deleteBusy });
  backState.current = { deleting, deleteBusy };
  // Counts the actions started and the faces shown, so an answer landing
  // after a later action began, or on another face, says nothing there.
  const actions = useRef(0);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  // As the terms gate: back leaves the app rather than uncover the server.
  // On Delete account's face it comes back to the step, and does nothing
  // while the delete is out.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        const held = backState.current;
        if (held.deleteBusy) return true;
        if (held.deleting) {
          setDeleting(false);
          return true;
        }
        BackHandler.exitApp();
        return true;
      });
      return () => sub.remove();
    }, []),
  );

  const say = (next: Line) => {
    setLine(next);
    AccessibilityInfo.announceForAccessibility(next.text);
  };

  const fail = (message: string) => {
    setBusy(false);
    say({ kind: "error", text: message });
  };

  const begin = () => {
    actions.current += 1;
    setLine(null);
    return actions.current;
  };

  const act = async (
    call: () => Promise<EmailOutcome>,
    // `current`: no later action began and the face is the one it started on.
    done: (outcome: EmailOutcome & { state: "done" }, current: boolean) => void,
    refused?: () => void,
  ) => {
    setBusy(true);
    const mine = begin();
    const outcome = await call();
    if (!here.current) return;
    if (outcome.state === "ended") return onEnded();
    const current = actions.current === mine;
    if (outcome.state === "failed") return current ? fail(outcome.message) : setBusy(false);
    setBusy(false);
    if (outcome.state === "confirm") {
      refused?.();
      return setConfirming(true);
    }
    done(outcome, current);
  };

  // The step asks by itself every few seconds (EmailGated); this is for
  // the person who has just confirmed elsewhere and would rather not wait.
  const check = async () => {
    if (checking) return;
    setChecking(true);
    const mine = begin();
    const checked = await onCheck();
    if (!here.current) return;
    setChecking(false);
    const found = checkedLine(checked, unreachedText(server));
    if (found && actions.current === mine) say(found);
  };

  // The kept address has done its work once the person touches it: what
  // they type or cancel from here is theirs, and a later visit to the step
  // must not bring the old one back.
  const edit = (next: string) => {
    forgetTyped(server.id);
    setAddress(next);
  };
  const cancel = () => {
    forgetTyped(server.id);
    setEditing(false);
  };

  const send = () => {
    if (busy || !canSend(address)) return;
    const typed = address.trim();
    act(
      () => requestEmail(server, typed),
      (outcome) => {
        forgetTyped(server.id);
        setEditing(false);
        onEmail(outcome.email);
      },
      () => keepTyped(server.id, typed),
    );
  };

  const resend = () =>
    act(
      () => resendEmail(server),
      (_, current) => {
        if (current) say({ kind: "note", text: "Sent." });
      },
    );

  const signOut = async () => {
    setBusy(true);
    begin();
    try {
      await leave(server);
    } catch {
      if (!here.current) return;
      fail(`Couldn't sign out of ${server.name}.`);
    }
  };

  const step = stepFor(gate.state, confirming, editing);
  // A line is about the face it arrived on, and on "sent" about its address.
  const face = gate.state === "sent" ? `${step} ${gate.address}` : step;
  const shownFace = useRef(face);
  useEffect(() => {
    if (shownFace.current === face) return;
    shownFace.current = face;
    actions.current += 1;
    setLine(null);
  }, [face]);
  // The tabs' server switcher row, at the foot, with more than one server
  // saved. Put away while the keyboard is up, so it never rides over the
  // field or the buttons.
  const docked = chipShown(servers.length) && keyboard === 0;
  const signOutButton = (
    <StepButton
      label="Sign out"
      accessibilityLabel={`Sign out of ${server.name}`}
      disabled={busy}
      onPress={() => confirmSignOut(server, signOut)}
      testID="email-gate-sign-out"
    />
  );

  return (
    <View
      style={[
        styles.screen,
        { paddingTop: insets.top + PADDING - CHECK_REACH, paddingBottom: docked ? 0 : Math.max(keyboard || insets.bottom, PADDING) },
      ]}
    >
      <ScrollView
        contentContainerStyle={[styles.content, docked && styles.contentOverChip]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.server}>
          <ServerTile name={server.name} origin={server.origin} iconFileId={server.iconFileId} />
          <Text style={styles.serverName} maxFontSizeMultiplier={FRAME_SCALE} numberOfLines={1}>
            {server.name}
          </Text>
          {step === "sent" && !deleting && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Check again"
              accessibilityState={{ busy: checking, disabled: busy }}
              disabled={busy}
              onPress={check}
              testID="email-gate-check"
              style={({ pressed }) => [styles.check, pressed && styles.checkPressed]}
            >
              {checking ? (
                <ActivityIndicator size="small" color={theme.textMuted} />
              ) : (
                <RetryIcon color={theme.textMuted} size={CHECK_ICON} />
              )}
            </Pressable>
          )}
        </View>
        {deleting ? (
          <>
            <Text style={styles.heading} maxFontSizeMultiplier={FRAME_SCALE} accessibilityRole="header">
              Delete your account
            </Text>
            <DeleteAccountForm server={server} onBusy={setDeleteBusy} />
            <StepButton
              label="Keep my account"
              disabled={deleteBusy}
              onPress={() => setDeleting(false)}
              testID="email-gate-keep-account"
            />
          </>
        ) : (
          <>
            <View style={styles.headings}>
              <Text style={styles.heading} maxFontSizeMultiplier={FRAME_SCALE} accessibilityRole="header">
                {step === "add" ? "Email address" : step === "sent" ? "Check your email" : "Confirm it's you"}
              </Text>
              <Text style={styles.sub} maxFontSizeMultiplier={FRAME_SCALE}>
                {step === "add" &&
                  `The admins of ${server.name} require an email address on member accounts. Add one to carry on.`}
                {gate.state === "sent" && step === "sent" && (
                  <>
                    Open the link sent to <Text style={styles.strong}>{gate.address}</Text> to carry on to {server.name}.
                  </>
                )}
                {step === "confirm" &&
                  `The admins of ${server.name} require an email address on member accounts. Sign in again to confirm your identity, then add one.`}
              </Text>
            </View>
            {step === "add" && (
              <AddressField value={address} onChange={edit} onSubmit={send} editable={!busy} />
            )}
            {line && (
              <Text
                style={line.kind === "error" ? styles.error : styles.note}
                maxFontSizeMultiplier={FRAME_SCALE}
                accessibilityRole={line.kind === "error" ? "alert" : undefined}
                testID={line.kind === "error" ? undefined : "email-gate-note"}
              >
                {line.text}
              </Text>
            )}
            <View style={styles.buttons}>
              {step === "add" && (
                <StepButton
                  primary
                  label="Send link"
                  disabled={busy || !canSend(address)}
                  onPress={send}
                  testID="email-gate-send"
                />
              )}
              {canCancel(gate.state, step) && (
                <StepButton label="Cancel" disabled={busy} onPress={cancel} testID="email-gate-cancel" />
              )}
              {step === "sent" && (
                <>
                  <StepButton
                    primary
                    label="Resend"
                    disabled={busy}
                    onPress={resend}
                    testID="email-gate-resend"
                  />
                  <StepButton
                    label="Use a different address"
                    disabled={busy}
                    onPress={() => setEditing(true)}
                    testID="email-gate-different"
                  />
                </>
              )}
              {step === "confirm" && (
                <StepButton primary label="Sign in again" disabled={busy} onPress={signInAgain} testID="email-gate-sign-in" />
              )}
              {signOutButton}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() => {
                setLine(null);
                setDeleting(true);
              }}
              testID="email-gate-delete-account"
              style={({ pressed }) => [styles.aside, pressed && styles.asidePressed]}
            >
              <Text style={styles.asideText} maxFontSizeMultiplier={FRAME_SCALE}>
                Delete account
              </Text>
            </Pressable>
          </>
        )}
      </ScrollView>
      {docked && (
        <CurrentServer server={server}>
          <ServerChip />
          <View style={[styles.chipInset, { height: insets.bottom }]} />
        </CurrentServer>
      )}
    </View>
  );
}

const PADDING = 16;

// The check button: a 20pt mark in a 44pt box. The server's row is as
// tall, so the whole box takes touches, and both reach CHECK_REACH past
// the 28pt tile each way without moving anything: the row by a negative
// margin, into padding the scrolling content keeps for it at the top.
const CHECK_ICON = 20;
const CHECK_BOX = 44;
const CHECK_REACH = (CHECK_BOX - 28) / 2;

// As the terms gate: the frame stops growing here at the largest text sizes.
const FRAME_SCALE = 1.5;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    content: {
      gap: 16,
      paddingTop: CHECK_REACH,
      paddingHorizontal: 24,
    },
    contentOverChip: {
      paddingBottom: 20,
    },
    // The home indicator's strip under the row, in the row's colour.
    chipInset: {
      backgroundColor: theme.panel,
    },
    server: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: CHECK_BOX,
      marginVertical: -CHECK_REACH,
    },
    serverName: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
    headings: {
      gap: 6,
    },
    check: {
      width: CHECK_BOX,
      height: CHECK_BOX,
      // The mark's right edge on the content's.
      marginRight: -(CHECK_BOX - CHECK_ICON) / 2,
      alignItems: "center",
      justifyContent: "center",
    },
    checkPressed: {
      opacity: 0.5,
    },
    heading: {
      color: theme.text,
      fontSize: tokens.textXl,
      fontWeight: "700",
    },
    sub: {
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingUi,
    },
    strong: {
      color: theme.text,
      fontWeight: "700",
    },
    // Delete account, a link under the buttons, as web's way out.
    aside: {
      alignSelf: "center",
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 12,
    },
    asidePressed: {
      opacity: 0.5,
    },
    asideText: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      textDecorationLine: "underline",
    },
    error: {
      color: theme.danger,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    note: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    buttons: {
      gap: 12,
    },
  });
}

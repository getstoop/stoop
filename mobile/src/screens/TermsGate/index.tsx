import { TERMS } from "@stoop/core/terms";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { acceptTerms } from "../../api/terms";
import ServerTile from "../../components/ServerTile";
import TermsText from "../../components/TermsText";
import type { SavedServer } from "../../servers";
import { useLeaveServer } from "../../servers/useLeaveServer";
import { type Theme, tokens, useTheme } from "../../theme";

// The terms gate: what a server shows in place of its screens until its
// account has accepted the terms of use this app bundles
// (src/terms/TermsGated.tsx decides). As web's TermsGate, with the
// server named, since the app may hold several. Accept records it on
// the server and the screens follow; Decline signs out of this server
// alone, as You's Sign out does, and the route's guard then leaves for
// the next server or the start. `changed` is an account that accepted
// an older version. Nothing here reaches another server: the person
// accepts or declines first.
export default function TermsGate({
  server,
  changed,
  onAccepted,
  onEnded,
}: {
  server: SavedServer;
  changed: boolean;
  onAccepted: () => void;
  // The sign-in turned out to be over: the server's screens say so.
  onEnded: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(theme);
  const leave = useLeaveServer();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An answer that lands after the gate has gone is nobody's.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  // Android's back has nothing of this server to go back to, and must
  // not uncover its screens: it leaves the app, as on the first screen
  // of any app. Only while the gate is the screen in front, so a screen
  // pushed over it (an invite) still closes.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        BackHandler.exitApp();
        return true;
      });
      return () => sub.remove();
    }, []),
  );

  // Said aloud as well as shown: iOS reads out nothing that only appears.
  const fail = (message: string) => {
    setError(message);
    setBusy(false);
    AccessibilityInfo.announceForAccessibility(message);
  };

  const accept = async () => {
    setBusy(true);
    setError(null);
    const outcome = await acceptTerms(server);
    if (!here.current) return;
    if (outcome.state === "accepted") return onAccepted();
    if (outcome.state === "ended") return onEnded();
    fail(outcome.message);
  };

  const decline = async () => {
    setBusy(true);
    setError(null);
    try {
      // Forgotten, the server's route leaves by itself.
      await leave(server);
    } catch {
      if (!here.current) return;
      fail(`Couldn't sign out of ${server.name}.`);
    }
  };

  return (
    <View
      style={[
        styles.screen,
        { paddingTop: insets.top + PADDING, paddingBottom: Math.max(insets.bottom, PADDING) },
      ]}
    >
      <View style={styles.server}>
        <ServerTile name={server.name} origin={server.origin} iconFileId={server.iconFileId} />
        <Text style={styles.serverName} maxFontSizeMultiplier={FRAME_SCALE} numberOfLines={1}>
          {server.name}
        </Text>
      </View>
      <View style={styles.headings}>
        <Text style={styles.heading} maxFontSizeMultiplier={FRAME_SCALE} accessibilityRole="header">
          {changed ? "The terms have changed" : TERMS.title}
        </Text>
        <Text style={styles.sub} maxFontSizeMultiplier={FRAME_SCALE}>
          {changed ? "Accept the new terms to carry on." : "Accept these to carry on."}
        </Text>
      </View>
      <ScrollView style={styles.box} contentContainerStyle={styles.boxContent} testID="terms-text">
        <TermsText />
      </ScrollView>
      {error && (
        <Text style={styles.error} maxFontSizeMultiplier={FRAME_SCALE} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <View style={styles.buttons}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Accept the terms of use"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={accept}
          testID="terms-accept"
          style={({ pressed }) => [styles.button, styles.accept, pressed && styles.pressed, busy && styles.busy]}
        >
          <Text style={[styles.label, styles.acceptLabel]} maxFontSizeMultiplier={FRAME_SCALE}>Accept</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Decline the terms of use and sign out of ${server.name}`}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={decline}
          testID="terms-decline"
          style={({ pressed }) => [styles.button, styles.decline, pressed && styles.declinePressed, busy && styles.busy]}
        >
          <Text style={[styles.label, styles.declineLabel]} maxFontSizeMultiplier={FRAME_SCALE}>Decline and sign out</Text>
        </Pressable>
      </View>
    </View>
  );
}

const PADDING = 16;

// The terms grow with the system's text size as far as it goes. What
// frames them (the server, the headings, the buttons) stops here, so at
// the largest sizes the box of terms still has room and Decline stays
// on the screen.
const FRAME_SCALE = 1.5;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      gap: 16,
      paddingHorizontal: 24,
      backgroundColor: theme.surface,
    },
    server: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    serverName: {
      flexShrink: 1,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
    headings: {
      gap: 6,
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
    // The terms scroll in the room the rest leaves, so the buttons stay
    // in reach however long the wording runs.
    box: {
      flex: 1,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
    },
    boxContent: {
      padding: 16,
    },
    error: {
      color: theme.danger,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    buttons: {
      gap: 12,
    },
    // A height to grow from: large type takes a second line.
    button: {
      minHeight: 50,
      borderRadius: tokens.radiusMd,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 8,
      paddingHorizontal: 14,
    },
    accept: {
      backgroundColor: theme.accent,
    },
    pressed: {
      opacity: 0.85,
    },
    decline: {
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
    },
    declinePressed: {
      backgroundColor: theme.hover,
    },
    busy: {
      opacity: tokens.disabled,
    },
    label: {
      fontSize: tokens.textBody,
      fontWeight: "600",
      textAlign: "center",
    },
    acceptLabel: {
      color: theme.onAccent,
    },
    declineLabel: {
      color: theme.text,
    },
  });
}

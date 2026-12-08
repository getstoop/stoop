import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { loadSignedInMe, nextQuestion, type Stamped } from "../api/me";
import { useServerEvents } from "../realtime/RealtimeProvider";
import TermsGate from "../screens/TermsGate";
import type { SavedServer } from "../servers";
import { sessionKey } from "../servers/sessionKey";
import { useTheme } from "../theme";
import { type Gate, gateFor, gateShown, hasPassed, markPassed } from "./gateRules";

// Around a server's screens, in its layout (src/app/s/[id]/_layout.tsx):
// nothing under it is mounted until the server has said this account
// accepted the terms of use the app bundles (web/src/core/terms.ts), so
// none of what the layout starts runs before then. The app keeps no
// "who am I" of its own, so the account is asked for here first
// (api/me.ts), with a spinner meanwhile; a session already known to have
// accepted (gateRules.ts) is not asked about again while the app runs.
//
// Without an answer (the sign-in has ended, or the server can't be
// reached) the screens show, as they did before there was a gate: they
// say which it is and what to do, and the gate has nothing true to
// show. The question is put again when the server's socket next says
// Ready, and the gate takes the screens' place then if it must.
//
// Mounted per session: the layout keys it on sessionKey, since the next
// sign-in under the same ID may be another account's.
//
// children is given the latest answer, or null when none was asked for,
// so the email step (src/email/EmailGated.tsx) reads the same GetMe.
export default function TermsGated({
  server,
  children,
}: {
  server: SavedServer;
  children: (asked: Stamped | null) => ReactNode;
}) {
  const theme = useTheme();
  const session = sessionKey(server);
  const [gate, showGate] = useState<Gate>(() => (hasPassed(session) ? "open" : "loading"));
  const [answer, setAnswer] = useState<Stamped | null>(null);
  // The gate as it was last set, ahead of the render that shows it: a
  // Ready can arrive between the two, and must not read the old one.
  const gateNow = useRef(gate);
  const setGate = useCallback((next: Gate) => {
    gateNow.current = next;
    showGate(next);
  }, []);

  // The saved server is a new object whenever its name or icon is
  // refreshed; the question only needs its ID and origin, which stay.
  const asked = useRef(server);
  asked.current = server;
  // Only the latest question's answer counts, and none after leaving.
  const latest = useRef(0);
  // A Ready that arrives while a question is out: the server was in
  // reach, so an answer of "couldn't reach it" is asked about once more
  // rather than left until the socket next reconnects.
  const asking = useRef(false);
  const readyMeanwhile = useRef(false);
  const ask = useCallback(async () => {
    const mine = ++latest.current;
    asking.current = true;
    readyMeanwhile.current = false;
    const at = nextQuestion();
    const answer = await loadSignedInMe(asked.current);
    if (mine !== latest.current) return;
    asking.current = false;
    const next = gateFor(answer);
    if (next === "open") markPassed(session);
    setAnswer({ answer, at });
    setGate(next);
    if (answer.state === "failed" && readyMeanwhile.current) ask();
  }, [session, setGate]);

  useEffect(() => {
    if (!hasPassed(session)) ask();
    return () => {
      latest.current++;
    };
  }, [ask, session]);

  useServerEvents(server.id, (event) => {
    if (event.payload.case !== "ready") return;
    if (asking.current) readyMeanwhile.current = true;
    else if (gateNow.current === "unchecked") ask();
  });

  if (gate === "loading") {
    return (
      <View style={[styles.loading, { backgroundColor: theme.surface }]}>
        <ActivityIndicator color={theme.textMuted} accessibilityLabel="Loading" />
      </View>
    );
  }
  if (gateShown(gate)) {
    return (
      <TermsGate
        server={server}
        changed={gate === "changed"}
        onAccepted={() => {
          markPassed(session);
          setGate("open");
        }}
        onEnded={() => setGate("unchecked")}
      />
    );
  }
  return children(answer);
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});

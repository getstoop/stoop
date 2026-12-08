import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, StyleSheet, View } from "react-native";
import { onEmailHeld } from "../api/emailHeld";
import { loadSignedInMe, type SignedInMe } from "../api/me";
import { useServerEvents } from "../realtime/RealtimeProvider";
import EmailGate from "../screens/EmailGate";
import type { SavedServer } from "../servers";
import { sessionKey } from "../servers/sessionKey";
import { useTheme } from "../theme";
import {
  type EmailGate as Gate,
  emailGateShown,
  forgetPassed,
  gateAfterAsking,
  hasPassed,
  heldGate,
  markPassed,
} from "./gateRules";

// Inside the terms gate (src/terms/TermsGated.tsx), around a server's
// screens: while the server holds this account for a confirmed email
// address (GetMe's email_required), the email step (screens/EmailGate)
// stands in their place. `asked` is the terms gate's own GetMe answer,
// or null when it asked nothing. Asked again when the app comes back to
// the front with the step up (the link was opened in the browser), when
// any call to the server is refused for want of an address
// (api/emailHeld.ts), and as the terms gate does on the socket's Ready.
//
// Mounted per session, as the terms gate is.
export default function EmailGated({
  server,
  asked: given,
  children,
}: {
  server: SavedServer;
  asked: SignedInMe | null;
  children: ReactNode;
}) {
  const theme = useTheme();
  const session = sessionKey(server);
  const [gate, showGate] = useState<Gate>(() =>
    hasPassed(session) ? { state: "open" } : given ? gateAfterAsking({ state: "loading" }, given) : { state: "loading" },
  );
  const gateNow = useRef(gate);
  const setGate = useCallback(
    (next: Gate) => {
      if (next.state === "open") markPassed(session);
      gateNow.current = next;
      showGate(next);
    },
    [session],
  );

  const asked = useRef(server);
  asked.current = server;
  const latest = useRef(0);
  const asking = useRef(false);
  const ask = useCallback(async () => {
    if (asking.current) return;
    const mine = ++latest.current;
    asking.current = true;
    const answer = await loadSignedInMe(asked.current);
    if (mine !== latest.current) return;
    asking.current = false;
    setGate(gateAfterAsking(gateNow.current, answer));
  }, [setGate]);

  // The terms gate's answer, first and whenever it asks again.
  useEffect(() => {
    if (!given) return;
    latest.current++;
    asking.current = false;
    setGate(gateAfterAsking(gateNow.current, given));
  }, [given, setGate]);

  useEffect(() => {
    if (gateNow.current.state === "loading") ask();
    return () => {
      latest.current++;
      asking.current = false;
    };
  }, [ask]);

  useEffect(
    () =>
      onEmailHeld(server.origin, () => {
        if (emailGateShown(gateNow.current)) return;
        forgetPassed(session);
        ask();
      }),
    [server.origin, session, ask],
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && emailGateShown(gateNow.current)) ask();
    });
    return () => sub.remove();
  }, [ask]);

  useServerEvents(server.id, (event) => {
    if (event.payload.case === "ready" && gateNow.current.state === "unchecked") ask();
  });

  if (gate.state === "loading") {
    return (
      <View style={[styles.loading, { backgroundColor: theme.surface }]}>
        <ActivityIndicator color={theme.textMuted} accessibilityLabel="Loading" />
      </View>
    );
  }
  if (emailGateShown(gate)) {
    return (
      <EmailGate
        server={server}
        gate={gate}
        onEmail={(email) => (email ? setGate(heldGate(email)) : ask())}
        onEnded={() => setGate({ state: "unchecked" })}
      />
    );
  }
  return children;
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});

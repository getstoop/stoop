import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, StyleSheet, View } from "react-native";
import { isEmailHeld, noteEmailReleased, onEmailHeld } from "../api/emailHeld";
import { loadSignedInMe, nextQuestion, type Stamped } from "../api/me";
import { useLeaveCallForEmailStep } from "../call/CallProvider";
import { useServerEvents } from "../realtime/RealtimeProvider";
import EmailGate from "../screens/EmailGate";
import type { SavedServer } from "../servers";
import { sessionKey } from "../servers/sessionKey";
import { useTheme } from "../theme";
import { forgetTyped } from "./typedAddress";
import {
  answerWins,
  checkedFor,
  type EmailGate as Gate,
  emailGateShown,
  firstGate,
  forgetPassed,
  gateAfterAsking,
  gateAfterChange,
  hasPassed,
  markPassed,
  retryGap,
  type Trigger,
  shouldAsk,
  waitingAnswerCounts,
  WAITING_GAP_MS,
} from "./gateRules";

// Inside the terms gate (src/terms/TermsGated.tsx), around a server's
// screens: while the server holds this account for a confirmed email
// address (GetMe's email_required), the email step (screens/EmailGate)
// stands in their place. `asked` is the terms gate's own GetMe answer,
// or null when it asked nothing. When it asks again is shouldAsk
// (gateRules.ts); the newest question's answer wins. The step takes the
// call's controls with the screens, so a call on this server is left
// while it shows.
//
// Mounted per session, as the terms gate is.
export default function EmailGated({
  server,
  asked: given,
  children,
}: {
  server: SavedServer;
  asked: Stamped | null;
  children: ReactNode;
}) {
  const theme = useTheme();
  const session = sessionKey(server);
  const origin = server.origin;
  const id = server.id;
  const [gate, showGate] = useState<Gate>(() =>
    firstGate(hasPassed(session) && !isEmailHeld(server.origin), given?.answer ?? null),
  );
  const gateNow = useRef(gate);
  // The number of the question whose answer the gate shows; the terms
  // gate's first answer is shown through the effect below, which keeps
  // the session as passed when it is.
  const shownAt = useRef(0);
  const show = useCallback(
    (next: Gate, at: number): boolean => {
      if (!answerWins(shownAt.current, at)) return false;
      shownAt.current = at;
      if (next.state === "open") {
        markPassed(session);
        // A socket held back for the address dials again.
        noteEmailReleased(origin);
        forgetTyped(id);
      }
      gateNow.current = next;
      showGate(next);
      return true;
    },
    [session, origin, id],
  );

  const asked = useRef(server);
  asked.current = server;
  const here = useRef(true);
  const out = useRef(0);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Settles with the answer and whether the gate now shows it, or null
  // when nothing was asked or the answer was left alone.
  const ask = useCallback(
    async (trigger: Trigger, tries = 0) => {
      if (!shouldAsk(trigger, gateNow.current, out.current)) return null;
      const at = nextQuestion();
      out.current += 1;
      const answer = await loadSignedInMe(asked.current);
      out.current -= 1;
      if (!here.current) return null;
      // Whoever signs in next is not shown this account's typed address.
      if (answer.state === "ended") forgetTyped(id);
      if (trigger === "waiting" && !waitingAnswerCounts(answer)) return null;
      const newest = show(gateAfterAsking(gateNow.current, answer), at);
      const gap = retryGap(trigger, gateNow.current, answer, newest, tries);
      if (gap !== null) {
        clearTimeout(retry.current);
        retry.current = setTimeout(() => askLater.current("retry", tries + 1), gap);
      }
      return { answer, newest };
    },
    [show, id],
  );
  const askLater = useRef(ask);
  askLater.current = ask;

  // The terms gate's answer, whenever it asks again.
  useEffect(() => {
    if (!given) return;
    if (given.answer.state === "ended") forgetTyped(id);
    show(gateAfterAsking(gateNow.current, given.answer), given.at);
  }, [given, show, id]);

  useEffect(() => {
    here.current = true;
    ask("mount");
    return () => {
      here.current = false;
      clearTimeout(retry.current);
    };
  }, [ask]);

  useEffect(
    () =>
      onEmailHeld(server.origin, () => {
        if (emailGateShown(gateNow.current)) return;
        forgetPassed(session);
        ask("refusal");
      }),
    [server.origin, session, ask],
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") ask("foreground");
    });
    return () => sub.remove();
  }, [ask]);

  // On the sent step with the app open, the link may be opened on another
  // device: nothing above would notice, and a held account's socket is
  // stopped, so ask every so often.
  const waiting = gate.state === "sent";
  useEffect(() => {
    if (!waiting) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const start = () => {
      stop();
      timer = setInterval(() => ask("waiting"), WAITING_GAP_MS);
    };
    if (AppState.currentState === "active") start();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") start();
      else stop();
    });
    return () => {
      sub.remove();
      stop();
    };
  }, [waiting, ask]);

  useServerEvents(server.id, (event) => {
    if (event.payload.case === "ready") ask("ready");
  });

  useLeaveCallForEmailStep(server.id, emailGateShown(gate));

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
        onEmail={(email) => {
          const next = gateAfterChange(email);
          if (next) show(next, nextQuestion());
          else ask("changed");
        }}
        onCheck={async () => {
          const before = gateNow.current;
          const got = await ask("changed");
          return got ? checkedFor(before, got.answer, got.newest) : "moved";
        }}
        onEnded={() => {
          forgetTyped(id);
          show({ state: "unchecked" }, nextQuestion());
        }}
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

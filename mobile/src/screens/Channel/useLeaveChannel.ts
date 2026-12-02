import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { leaveChannel } from "../../api/channels";
import { errorText } from "../../api/errors";
import { dismissNotifications } from "../../notifications/dismiss";
import { useLocalEvent } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import type { ChannelEngine } from "./channelEngine";
import { afterLeaveAnswer, channelLeftEvent, LEAVE_ACTION, LEAVE_REFUSED, leaveConfirm } from "./leaveRules";

// The server's answer to a leave, held until the screen may act on it.
type Answer = {
  channelId: string;
  // Closes the title menu the leave was asked from.
  close: () => void;
  // The server's reason, for a refusal; undefined once left.
  refused?: string;
};

// Leave channel, from a private channel's title menu (ChannelTitleMenu).
// It asks first, in web's words, and is not optimistic: `busy` from the
// confirm until the server answers, and a second press meanwhile does
// nothing. Left, the menu closes and the screen goes back to where the
// reader came from; refused, or the server not reached, the menu closes
// and a line over the composer says so with the server's reason
// (`notify`), and the reader stays. An answer that lands under another
// screen waits for the reader to come back to this one, and one for a
// channel the screen no longer shows, or after it has gone, does
// nothing here (leaveRules afterLeaveAnswer).
//
// Whatever the screen shows by then, a leave the server took is told to
// this device as the server tells it (ChannelDeleted, which every
// screen of the channel, the Spaces tab and the badges act on), unless
// the server's own word got here first, and the channel's
// notifications, its threads' too, are taken out of the system's list.
export function useLeaveChannel({
  server,
  spaceId,
  channelId,
  token,
  engine,
  focused,
  notify,
}: {
  server: SavedServer;
  spaceId: string;
  channelId: string;
  token: string;
  engine: Pick<ChannelEngine, "current">;
  focused: boolean;
  notify: (title: string, body?: string) => void;
}): { busy: boolean; onPress: (close: () => void) => void } {
  const router = useRouter();
  const tell = useLocalEvent();
  // The channels a leave is out for, and the one of them drawn busy.
  const out = useRef(new Set<string>()).current;
  const [busyFor, setBusyFor] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const shown = useRef(channelId);
  shown.current = channelId;
  const onTop = useRef(focused);
  onTop.current = focused;
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const ask = useCallback(
    (close: () => void) => {
      if (out.has(channelId) || !mounted.current || shown.current !== channelId) return;
      out.add(channelId);
      setBusyFor(channelId);
      const answered = (refused?: string) => {
        out.delete(channelId);
        if (!mounted.current) return;
        setBusyFor((now) => (now === channelId ? null : now));
        const what = afterLeaveAnswer({
          mounted: true,
          sameChannel: shown.current === channelId,
          focused: onTop.current,
        });
        // Held even to act on at once: the effect below does both.
        if (what !== "drop") setAnswer({ channelId, close, refused });
      };
      leaveChannel(server.origin, token, channelId).then(
        () => {
          if (engine.current().outcome !== "gone") tell(server.id, channelLeftEvent(spaceId, channelId));
          void dismissNotifications({ serverId: server.id, channelId, threads: true });
          answered();
        },
        (err: unknown) => answered(errorText(err)),
      );
    },
    [out, server, spaceId, channelId, token, engine, tell],
  );

  const onPress = useCallback(
    (close: () => void) => {
      const header = engine.current().header;
      if (out.has(channelId) || !header) return;
      const { title, body } = leaveConfirm(header.channel.name);
      Alert.alert(title, body, [
        { text: "Cancel", style: "cancel" },
        { text: LEAVE_ACTION, style: "destructive", onPress: () => ask(close) },
      ]);
    },
    [out, channelId, engine, ask],
  );

  // The answer acted on once this is the screen on top, or let go.
  useEffect(() => {
    if (!answer) return;
    const what = afterLeaveAnswer({ mounted: true, sameChannel: answer.channelId === channelId, focused });
    if (what === "wait") return;
    setAnswer(null);
    if (what === "drop") return;
    answer.close();
    if (answer.refused !== undefined) notify(LEAVE_REFUSED, answer.refused);
    // With nowhere to go back to, the screen says the channel isn't
    // available any more.
    else if (router.canGoBack()) router.back();
  }, [answer, channelId, focused, notify, router]);

  return { busy: busyFor === channelId, onPress };
}

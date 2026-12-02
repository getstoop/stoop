import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { leaveChannel } from "../../api/channels";
import { errorText } from "../../api/errors";
import { dismissNotifications } from "../../notifications/dismiss";
import { useLocalEvent } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import type { ChannelEngine } from "./channelEngine";
import {
  afterLeaveAnswer,
  channelLeftEvent,
  LEAVE_ACTION,
  LEAVE_REFUSED,
  leaveConfirm,
  leaveKey,
} from "./leaveRules";

// The leaves out to a server (leaveKey), whichever screen of the
// channel asked: a second, from another screen of it in the stack,
// would only be refused.
const out = new Set<string>();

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
// confirm until the server answers, and a second press meanwhile, on
// any screen of the channel, does nothing. Left, the menu closes and the screen goes back to where the
// reader came from; refused, or the server not reached, the menu closes
// and a line over the composer says so with the server's reason
// (`notify`), and the reader stays. An answer that lands under another
// screen waits for the reader to come back to this one, and one for a
// channel the screen no longer shows, or after it has gone, does
// nothing here (leaveRules afterLeaveAnswer).
//
// Whatever the screen shows by then, a leave the server took is told to
// this device as the server tells it (ChannelDeleted, which every
// screen of the channel, the Spaces tab and the badges act on, twice
// without harm when the server's own comes too), and the channel's
// notifications, its threads' too, are taken out of the system's list;
// neither once the server has been signed in to again meanwhile.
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
  // For the channel's name as held when the row is pressed.
  engine: Pick<ChannelEngine, "current">;
  focused: boolean;
  notify: (title: string, body?: string) => void;
}): { busy: boolean; onPress: (close: () => void) => void } {
  const router = useRouter();
  const tell = useLocalEvent();
  // The channel whose leave, asked from this screen, is drawn busy.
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
      const key = leaveKey(server.id, channelId);
      if (out.has(key) || !mounted.current || shown.current !== channelId) return;
      out.add(key);
      setBusyFor(channelId);
      const answered = (refused?: string) => {
        out.delete(key);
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
          // This hook's own state first: a listener that threw must not
          // leave the row busy.
          answered();
          // Neither for a session replaced meanwhile: the server's ID
          // would be another account's by now.
          if (!tell(server, channelLeftEvent(spaceId, channelId))) return;
          void dismissNotifications({ serverId: server.id, goneChannelId: channelId });
        },
        (err: unknown) => answered(errorText(err)),
      );
    },
    [server, spaceId, channelId, token, tell],
  );

  const onPress = useCallback(
    (close: () => void) => {
      const header = engine.current().header;
      if (out.has(leaveKey(server.id, channelId)) || !header) return;
      const { title, body } = leaveConfirm(header.channel.name);
      Alert.alert(title, body, [
        { text: "Cancel", style: "cancel" },
        { text: LEAVE_ACTION, style: "destructive", onPress: () => ask(close) },
      ]);
    },
    [server.id, channelId, engine, ask],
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

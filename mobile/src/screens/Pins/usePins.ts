import { useCallback, useEffect, useRef, useState } from "react";
import { listPinnedMessages } from "../../api/pins";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { afterAnswer, NO_PINS, type PinsLoad, pinsFailure } from "./pinRules";

// The Pinned messages screen's list, kept current as web's panel keeps
// its own: asked for once there is a session (`token`), again whenever
// the screen comes back to the front, and, while it is in front, on
// every message_pinned for the channel (which carries the change, not
// the list) and on Ready, which follows a reconnect. The latest request
// is the one that counts; an answer to an earlier one, or to one the
// screen has left or been covered since, is dropped. `retry` starts
// over from the skeleton.
export function usePins(server: SavedServer, token: string, channelId: string, focused: boolean) {
  const [load, setLoad] = useState<PinsLoad>(NO_PINS);
  const latest = useRef(0);
  const { origin } = server;
  const ask = useCallback(() => {
    if (!token) return;
    const mine = ++latest.current;
    listPinnedMessages(origin, token, channelId).then(
      (pins) => {
        if (mine === latest.current) setLoad((before) => afterAnswer(before, { pins }));
      },
      (err: unknown) => {
        if (mine === latest.current) setLoad((before) => afterAnswer(before, { failure: pinsFailure(err) }));
      },
    );
  }, [origin, token, channelId]);
  useEffect(() => {
    if (focused) ask();
    return () => {
      latest.current++;
    };
  }, [focused, ask]);
  useServerEvents(server.id, ({ payload }) => {
    if (!focused) return;
    if (payload.case === "ready" || (payload.case === "messagePinned" && payload.value.channelId === channelId)) ask();
  });
  const retry = useCallback(() => {
    setLoad(NO_PINS);
    ask();
  }, [ask]);
  return { load, retry };
}

import { useCallback, useEffect, useRef, useState } from "react";
import { listPinnedMessages } from "../../api/pins";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { afterAnswer, NO_PINS, type PinsLoad, pinsFailure, staleAfter } from "./pinRules";

// The Pinned messages screen's list, kept current as web's panel keeps
// its own: asked for once there is a session (`token`), again whenever
// the screen comes back to the front, and, while it is in front, on
// each event that may have changed it (pinRules staleAfter: a pin or
// an unpin in the channel, a pinned message deleted or edited, Ready
// after a reconnect; while a request is out, any message of the
// channel deleted or edited, since the answer on its way may predate
// it). The latest request
// is the one that counts; an answer to an earlier one, or to one the
// screen has left or been covered since, is dropped. `retry` starts
// over from the skeleton.
export function usePins(server: SavedServer, token: string, channelId: string, focused: boolean) {
  const [load, setLoad] = useState<PinsLoad>(NO_PINS);
  const latest = useRef(0);
  // Whether the latest request is still out.
  const pending = useRef(false);
  const { origin } = server;
  const ask = useCallback(() => {
    if (!token) return;
    const mine = ++latest.current;
    pending.current = true;
    listPinnedMessages(origin, token, channelId).then(
      (pins) => {
        if (mine !== latest.current) return;
        pending.current = false;
        setLoad((before) => afterAnswer(before, { pins }));
      },
      (err: unknown) => {
        if (mine !== latest.current) return;
        pending.current = false;
        setLoad((before) => afterAnswer(before, { failure: pinsFailure(err) }));
      },
    );
  }, [origin, token, channelId]);
  useEffect(() => {
    if (focused) ask();
    return () => {
      latest.current++;
      pending.current = false;
    };
  }, [focused, ask]);
  useServerEvents(server.id, ({ payload }) => {
    if (focused && staleAfter(payload, channelId, load.pins, pending.current)) ask();
  });
  const retry = useCallback(() => {
    setLoad(NO_PINS);
    ask();
  }, [ask]);
  return { load, retry };
}

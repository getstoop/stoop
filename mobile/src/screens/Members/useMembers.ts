import { useCallback, useEffect, useRef, useState } from "react";
import { listChannelPeople } from "../../api/members";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { pinsFailure } from "../Pins/pinRules";
import { afterAnswer, type MembersLoad, NO_LIST, staleAfter } from "./memberRules";

// The Members screen's list, kept current as the Pinned messages
// screen's is (usePins): asked for once there is a session (`token`)
// and the channel is known to be private or not (`closed`), again
// whenever the screen comes back to the front, and, while it is in
// front, on each event that may have changed it (memberRules
// staleAfter). The latest request is the one that counts. A failure is
// read as the pins list's is. `retry` starts over from the skeleton.
// Presence is not held here: the screen reads it from the socket's
// roster.
export function useMembers(
  server: SavedServer,
  token: string,
  spaceId: string,
  channelId: string,
  closed: boolean | undefined,
  focused: boolean,
) {
  const [load, setLoad] = useState<MembersLoad>(NO_LIST);
  const latest = useRef(0);
  const { origin } = server;
  const ask = useCallback(() => {
    if (!token || closed === undefined) return;
    const mine = ++latest.current;
    listChannelPeople(origin, token, spaceId, channelId, closed).then(
      (members) => {
        if (mine === latest.current) setLoad((before) => afterAnswer(before, { members }));
      },
      (err: unknown) => {
        if (mine === latest.current) setLoad((before) => afterAnswer(before, { failure: pinsFailure(err) }));
      },
    );
  }, [origin, token, spaceId, channelId, closed]);
  useEffect(() => {
    if (focused) ask();
    return () => {
      latest.current++;
    };
  }, [focused, ask]);
  useServerEvents(server.id, ({ payload }) => {
    if (focused && staleAfter(payload, spaceId, channelId, closed ?? true)) ask();
  });
  const retry = useCallback(() => {
    setLoad(NO_LIST);
    ask();
  }, [ask]);
  return { load, retry };
}

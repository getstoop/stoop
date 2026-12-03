import type { SharedSpace } from "@stoop/core/profile";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadMe } from "../../api/me";
import { isBlocked, loadProfile, loadSharedSpaces } from "../../api/profiles";
import { sessionToken } from "../../api/servers";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { afterFailure, NOTHING_YET, profileFailure, type ProfileState, staleAfter } from "./profileRules";

const RELOAD_DELAY_MS = 300;

// Someone's profile, loaded whenever the screen comes to the front and,
// while it is there, on the events that may have changed it. The spaces
// shared and the block are asked for beside it and drawn as they come;
// one that fails leaves what was known. Only the latest load counts.
export function useProfile(server: SavedServer, userId: string, focused: boolean) {
  const [state, setState] = useState<ProfileState>(NOTHING_YET);
  const [spaces, setSpaces] = useState<SharedSpace[]>([]);
  // Undefined until known.
  const [blocked, setBlocked] = useState<boolean | undefined>(undefined);
  const latest = useRef(0);
  const blockAsk = useRef(0);
  const known = useRef(spaces);
  known.current = spaces;

  const load = useCallback(async () => {
    const mine = ++latest.current;
    const current = () => mine === latest.current;
    const token = await sessionToken(server.id).catch(() => null);
    if (!current()) return;
    if (!token) return setState({ person: null, failure: "ended" });
    const { origin } = server;
    loadSharedSpaces(origin, token, userId, known.current).then(
      (next) => current() && setSpaces(next),
      () => {},
    );
    const myBlockAsk = ++blockAsk.current;
    isBlocked(origin, token, userId).then(
      (next) => current() && myBlockAsk === blockAsk.current && setBlocked(next),
      () => {},
    );
    try {
      const [profile, me] = await Promise.all([loadProfile(origin, token, userId), loadMe(origin, token)]);
      if (!current()) return;
      if (!me) setState({ person: null, failure: "ended" });
      else if (!profile) setState({ person: null, failure: "gone" });
      else setState({ person: { profile, me, token }, failure: null });
    } catch (err) {
      if (current()) setState((before) => afterFailure(before, profileFailure(err)));
    }
  }, [server, userId]);

  const reload = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (focused) void load();
    return () => {
      latest.current++;
      clearTimeout(reload.current);
    };
  }, [focused, load]);
  // One change to a person arrives once per space, so a moment's quiet
  // goes before one reload.
  useServerEvents(server.id, ({ payload }) => {
    if (!focused || !staleAfter(payload, userId, state.person?.me.id)) return;
    clearTimeout(reload.current);
    reload.current = setTimeout(load, RELOAD_DELAY_MS);
  });

  const retry = useCallback(() => {
    setState(NOTHING_YET);
    void load();
  }, [load]);
  // A block the server has just taken: a load still out may be older.
  const onBlocked = useCallback((next: boolean) => {
    blockAsk.current++;
    setBlocked(next);
  }, []);
  return { state, spaces, blocked, onBlocked, retry };
}

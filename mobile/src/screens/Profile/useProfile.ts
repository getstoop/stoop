import { isBot } from "@stoop/core/identity";
import type { SharedSpace } from "@stoop/core/profile";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BotAccess } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import { loadBotAccess } from "../../api/botAccess";
import { loadMe } from "../../api/me";
import { loadProfile, loadSharedSpaces } from "../../api/profiles";
import { sessionToken } from "../../api/servers";
import { useBlockedIds, useBlockedPeople, useBlocks } from "../../blocks/BlocksProvider";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { afterFailure, NOTHING_YET, profileFailure, type ProfileState, staleAfter } from "./profileRules";

const RELOAD_DELAY_MS = 300;

// Someone's profile, loaded whenever the screen comes to the front and,
// while it is there, on the events that may have changed it. The spaces
// shared are asked for beside it and drawn as they come; a load that
// fails leaves what was known. A bot's profile asks too what it may do
// in the spaces the reader oversees (api/botAccess.ts). Only the latest load counts. Whether the
// person is blocked is read from the server's held list (src/blocks),
// asked for here only while it has never loaded.
export function useProfile(server: SavedServer, userId: string, focused: boolean) {
  const [state, setState] = useState<ProfileState>(NOTHING_YET);
  const [spaces, setSpaces] = useState<SharedSpace[]>([]);
  const [bot, setBot] = useState<BotAccess | undefined>(undefined);
  const blocks = useBlocks();
  const blockedPeople = useBlockedPeople(server.id);
  const blockedIds = useBlockedIds(server.id);
  // Undefined until known: the list has loaded, or the block was made
  // in this app.
  const blocked = blockedIds.has(userId) ? true : blockedPeople ? false : undefined;
  const blocksUnknown = useRef(true);
  blocksUnknown.current = !blockedPeople;
  const latest = useRef(0);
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
    if (blocksUnknown.current) void blocks.load(server.id);
    try {
      const [profile, me] = await Promise.all([loadProfile(origin, token, userId), loadMe(origin, token)]);
      if (!current()) return;
      if (!me) setState({ person: null, failure: "ended" });
      else if (!profile) setState({ person: null, failure: "gone" });
      else {
        setState({ person: { profile, me, token }, failure: null });
        // Only a bot's profile asks what it may do; a failed ask leaves
        // what was known, and nothing is said of it.
        if (isBot(profile.kind)) {
          loadBotAccess(origin, token, userId).then(
            (next) => current() && setBot(next),
            () => {},
          );
        }
      }
    } catch (err) {
      if (current()) setState((before) => afterFailure(before, profileFailure(err)));
    }
  }, [server, userId, blocks]);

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
  return { state, spaces, bot, blocked, retry };
}

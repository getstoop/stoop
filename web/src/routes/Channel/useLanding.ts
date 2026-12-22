import { useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import type { Channel } from "../../gen/stoop/chat/v1/channel_pb";

// Where a channel page's timeline lands: the message a link names, and
// the "New messages" line from the read marker as it was when the page
// opened. The page works it out (useLanding) and its own timeline takes
// it; a voice room's chat, which sits in the side panel beside the
// stage, reads the same through useChatLanding, so it lands and divides
// as the page's timeline would.
//
// A link lands once, and the line is landed on once per opening: a list
// that mounts later (the chat shown again, back from a thread, the
// channel returned to by a plain click) neither jumps nor scrolls to the
// line again, except in a window that stops short of the newest message
// (landsOnNewLine in MessageList/edges.ts). Links and openings are
// numbered for the app's life, so each is its own.

let links = 0;
let openings = 0;

// MessageList's props for it.
export interface ListLanding {
  newAfterId: string | null;
  jumpTarget?: string;
  jumpVisit?: number;
  jumpQuiet?: boolean;
  onJumped?: () => void;
  dividerLanded?: boolean;
  onDividerLanded?: () => void;
}

interface Landing {
  channelId: string;
  jump: { id: string; visit: number; quiet: boolean } | null;
  newAfterId: string | null;
  opening: number;
  // The number of the last link followed to a message in the channel's
  // own timeline (?m= without a thread), 0 for none: each one asks for
  // the timeline to be shown.
  reveal: number;
}

const useLandingStore = create<{
  landing: Landing | null;
  jumped: ReadonlySet<number>;
  divided: ReadonlySet<number>;
}>(() => ({ landing: null, jumped: new Set(), divided: new Set() }));

const markJumped = (visit: number) =>
  useLandingStore.setState((s) => ({ jumped: new Set(s.jumped).add(visit) }));
const markDivided = (opening: number) =>
  useLandingStore.setState((s) => ({
    divided: new Set(s.divided).add(opening),
  }));

export function useLanding(
  channelId: string,
  channel: Channel | undefined,
): Landing {
  // ?m=<messageId>: open the view around that message rather than the
  // newest page (activity, shared links).
  // A thread link opens the channel at its root, which ?t= names (the
  // server centres a bare ?m= reply's window there too); the side panel
  // opens the thread itself.
  const { m, t, at } = useSearch({ strict: false }) as {
    m?: string;
    t?: string;
    at?: string;
  };
  // Held for the channel it arrived in: the side panel takes a thread
  // link's ?t= and ?m= out of the address before the first page may have
  // landed, and the channel must still land on the root. `visit` counts
  // the links followed, so the same message linked twice lands twice.
  // `quiet` for ?at=, a place kept rather than a link followed: no flash.
  const [arrival, setArrival] = useState<{
    channelId: string;
    id: string;
    inAddress: boolean;
    visit: number;
    quiet: boolean;
    reveal: boolean;
  } | null>(null);
  const linked = t ?? m ?? at;
  if (
    linked &&
    (!arrival?.inAddress ||
      arrival.id !== linked ||
      arrival.channelId !== channelId)
  ) {
    setArrival({
      channelId,
      id: linked,
      inAddress: true,
      visit: ++links,
      quiet: !t && !m,
      reveal: !t && !!m,
    });
  } else if (!linked && arrival?.inAddress) {
    setArrival({ ...arrival, inAddress: false });
  }
  const here = arrival?.channelId === channelId ? arrival : null;
  // Where "new" starts: the read marker as it was when this channel was
  // opened. Snapshotted so the divider doesn't chase the marker as the
  // page reads the channel.
  const [divider, setDivider] = useState<{
    channelId: string;
    afterId: string;
    opening: number;
  } | null>(null);
  if (channel && divider?.channelId !== channelId) {
    setDivider({
      channelId,
      afterId: channel.lastReadMessageId,
      opening: ++openings,
    });
  }
  const shown = divider?.channelId === channelId ? divider : null;
  const newAfterId = shown?.afterId ?? null;
  const opening = shown?.opening ?? 0;
  const reveal = here?.reveal ? here.visit : 0;

  const jumpId = here?.id;
  const jumpVisit = here?.visit ?? 0;
  const jumpQuiet = here?.quiet ?? false;
  const landing = useMemo(
    () => ({
      channelId,
      jump: jumpId ? { id: jumpId, visit: jumpVisit, quiet: jumpQuiet } : null,
      newAfterId,
      opening,
      reveal,
    }),
    [channelId, jumpId, jumpVisit, jumpQuiet, newAfterId, opening, reveal],
  );
  // Published for the voice room's chat panel while this page shows the
  // channel.
  useEffect(() => {
    useLandingStore.setState({ landing });
    return () => {
      if (useLandingStore.getState().landing === landing)
        useLandingStore.setState({ landing: null });
    };
  }, [landing]);
  return landing;
}

// A landing as MessageList's props: the jump until it has landed, and the
// line with whether it was landed on already.
export function useListLanding(landing: Landing | null): ListLanding {
  const visit = landing?.jump?.visit ?? 0;
  const opening = landing?.opening ?? 0;
  const jumped = useLandingStore((s) => s.jumped.has(visit));
  const dividerLanded = useLandingStore((s) => s.divided.has(opening));
  return useMemo(() => {
    const jump = !jumped ? landing?.jump : null;
    return {
      newAfterId: landing?.newAfterId ?? null,
      jumpTarget: jump?.id,
      jumpVisit: jump?.visit,
      jumpQuiet: jump?.quiet,
      onJumped: () => markJumped(visit),
      dividerLanded,
      onDividerLanded: () => markDivided(opening),
    };
  }, [landing, jumped, dividerLanded, visit, opening]);
}

// The landing of the page showing this channel, for its chat in the side
// panel; nothing to land on and no divider until the page has one.
export function useChatLanding(channelId: string): ListLanding {
  const landing = useLandingStore((s) =>
    s.landing?.channelId === channelId ? s.landing : null,
  );
  return useListLanding(landing);
}

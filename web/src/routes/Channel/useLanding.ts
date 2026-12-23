import { useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import type { Channel } from "../../gen/stoop/chat/v1/channel_pb";
import { type NewLine, newLineFrom } from "./newLine";

// Where a channel page's timeline lands: the message a link names, and
// the "New messages" line from the read marker as it was when the
// timeline came on screen (newLine.ts). The page works it out (useLink,
// useLanding) and its own timeline takes it; a voice room's chat, which
// sits in the side panel beside the stage, reads the same through
// useChatLanding, so it lands and divides as the page's timeline would.
//
// A link lands once, and so does an opening. A voice room's chat that
// comes back on screen is a new opening. A list that mounts later in the
// same one (the chat moving between the side panel and the page as the
// window is resized) takes the place the one before it had. Links and
// openings are numbered for the app's life, so each is its own.

let links = 0;

// Where a list stands: the message across its middle, or null at the
// newest, and how many arrivals its pill counts.
export interface Place {
  messageId: string | null;
  unseen: number;
}

// Of the last opening that had a list on screen.
let kept: { opening: number; place: Place } | null = null;

// MessageList's props for it.
export interface ListLanding {
  newAfterId: string | null;
  jumpTarget?: string;
  jumpVisit?: number;
  jumpQuiet?: boolean;
  onJumped?: () => void;
  placeNow?: () => Place | undefined;
  onPlace?: (place: Place) => void;
}

interface Landing {
  channelId: string;
  jump: { id: string; visit: number; quiet: boolean } | null;
  newAfterId: string | null;
  opening: number;
}

// The link followed to this channel, if any.
interface Link {
  jump: { id: string; visit: number; quiet: boolean } | null;
  // The number of the last link followed to a message in the channel's
  // own timeline (?m= without a thread), 0 for none: each one asks for
  // the timeline to be shown.
  reveal: number;
}

const useLandingStore = create<{
  landing: Landing | null;
  jumped: ReadonlySet<number>;
}>(() => ({ landing: null, jumped: new Set() }));

const markJumped = (visit: number) =>
  useLandingStore.setState((s) => ({ jumped: new Set(s.jumped).add(visit) }));

export function useLink(channelId: string): Link {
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
  const id = here?.id;
  const visit = here?.visit ?? 0;
  const quiet = here?.quiet ?? false;
  const jump = useMemo(
    () => (id ? { id, visit, quiet } : null),
    [id, visit, quiet],
  );
  return { jump, reveal: here?.reveal ? visit : 0 };
}

// `away` while the page shows the channel without its timeline.
export function useLanding(
  channelId: string,
  channel: Channel | undefined,
  jump: Link["jump"],
  away: boolean,
): Landing {
  const [held, setLine] = useState<NewLine | null>(null);
  if (channel) {
    const markerId = channel.lastReadMessageId;
    const line = newLineFrom(held, { channelId, markerId, away });
    if (line !== held) setLine(line);
  }
  const line = held?.channelId === channelId ? held : null;
  const newAfterId = line?.afterId ?? null;
  const opening = line?.opening ?? 0;
  const landing = useMemo(
    () => ({ channelId, jump, newAfterId, opening }),
    [channelId, jump, newAfterId, opening],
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
// line with the place an earlier list had in the same opening.
export function useListLanding(landing: Landing | null): ListLanding {
  const visit = landing?.jump?.visit ?? 0;
  const opening = landing?.opening ?? 0;
  const jumped = useLandingStore((s) => s.jumped.has(visit));
  return useMemo(() => {
    const jump = !jumped ? landing?.jump : null;
    return {
      newAfterId: landing?.newAfterId ?? null,
      jumpTarget: jump?.id,
      jumpVisit: jump?.visit,
      jumpQuiet: jump?.quiet,
      onJumped: () => markJumped(visit),
      placeNow: () => (kept?.opening === opening ? kept.place : undefined),
      onPlace: (place) => {
        kept = { opening, place };
      },
    };
  }, [landing, jumped, visit, opening]);
}

// The landing of the page showing this channel, for its chat in the side
// panel; nothing to land on and no divider until the page has one. A chat
// sliding out (`leaving`) keeps the one it had: the page's is by then for
// the next time it shows.
export function useChatLanding(
  channelId: string,
  leaving: boolean,
): ListLanding {
  const landing = useLandingStore((s) =>
    s.landing?.channelId === channelId ? s.landing : null,
  );
  const [shown, setShown] = useState(landing);
  if (!leaving && shown !== landing) setShown(landing);
  return useListLanding(leaving ? shown : landing);
}

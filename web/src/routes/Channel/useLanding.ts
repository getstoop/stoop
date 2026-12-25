import { useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import type { Channel } from "../../gen/stoop/chat/v1/channel_pb";
import { useSidePanelStore } from "../../stores/sidePanel";
import { type FollowedLink, followedLinkFrom } from "./followedLink";
import { type NewLine, newLineFrom } from "./newLine";
import { isChatOf } from "./useVoiceChat";

// Where a channel page's timeline lands: the message a link names, and
// the "New messages" line from the read marker as it was when the
// timeline came on screen (newLine.ts). The page works it out (useLink,
// useLanding) and its own timeline takes it; a voice room's chat, which
// sits in the side panel beside the stage, reads the same through
// useChatLanding, so it lands and divides as the page's timeline would.
//
// A link lands once, and the line is landed on once per opening. A voice
// room's chat that comes back on screen is a new opening. A list that
// mounts later in the same one (the chat moving from the side panel to the
// page as the window narrows) neither jumps nor scrolls to the line again,
// except in a window that stops short of the newest message (landsOnNewLine
// in MessageList/edges.ts). Links and openings are numbered for the app's
// life, so each is its own.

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
  jump: FollowedLink["jump"];
  newAfterId: string | null;
  opening: number;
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

// The link that brought the reader to this channel. ?m=<messageId> opens
// the view around that message rather than the newest page (activity,
// shared links). A thread link opens the channel at its root, which ?t=
// names (the server centres a bare ?m= reply's window there too), and the
// side panel opens the thread itself; with the channel already on the page
// only the panel opens, and the timeline stays where it is. `turnTo` says
// the reader has turned to a channel opened as a thread's backdrop; closing
// the panel is that too, and so is a voice room's chat taking the thread's
// place in it.
export function useLink(
  channelId: string,
): FollowedLink & { turnTo: () => void } {
  const { m, t, at } = useSearch({ strict: false }) as {
    m?: string;
    t?: string;
    at?: string;
  };
  const [held, setLink] = useState<FollowedLink | null>(null);
  const link = followedLinkFrom(held, { channelId, m, t, at });
  if (link !== held) setLink(link);
  const { backdrop } = link;
  const turnTo = useCallback(
    () => setLink((now) => now && { ...now, backdrop: false }),
    [],
  );
  useEffect(() => {
    if (!backdrop) return;
    return useSidePanelStore.subscribe((state, before) => {
      const closed = before.open && !state.open;
      // Over a thread only the reader puts it there: a room arrived at
      // opens its chat in an empty panel, before the link's thread.
      const chat =
        before.open?.kind === "thread" && isChatOf(state.open, channelId);
      if (closed || chat) turnTo();
    });
  }, [backdrop, channelId, turnTo]);
  return { ...link, turnTo };
}

// `away` while the page shows the channel without its timeline.
export function useLanding(
  channelId: string,
  channel: Channel | undefined,
  jump: FollowedLink["jump"],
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

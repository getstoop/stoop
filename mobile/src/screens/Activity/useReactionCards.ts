import type { ReactionCard } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadReactionCards } from "../../api/activity";
import { useInBackground } from "../../hooks/useInBackground";

export type ReactionFeed = {
  // As last loaded; none until the first load lands.
  cards?: ReactionCard[];
  // The first load failed, so there are no cards to show.
  failed: boolean;
  // Loads now; resolves once it has landed.
  reload: () => Promise<void>;
};

// The Reactions tab's cards from ListReactionCards, as web fetches them:
// loaded when the tab opens and again whenever it comes back into sight
// (the app from the background, the screen from under another), never
// on an event. Kept while the tab is closed and shown as it loads again;
// a load that fails keeps what was held, the last one asked for winning.
export function useReactionCards(origin: string, token: string | null, open: boolean): ReactionFeed {
  const [feed, setFeed] = useState<{ cards?: ReactionCard[]; failed: boolean }>({ failed: false });
  const loads = useRef(0);
  const focused = useIsFocused();
  const inBackground = useInBackground();
  const showing = open && focused && !inBackground;

  const reload = useCallback(async () => {
    if (!token) return;
    const mine = ++loads.current;
    setFeed((held) => (held.failed ? { failed: false } : held));
    try {
      const cards = await loadReactionCards(origin, token);
      if (mine === loads.current) setFeed({ cards, failed: false });
    } catch {
      if (mine === loads.current) setFeed((held) => (held.cards ? held : { failed: true }));
    }
  }, [origin, token]);

  useEffect(() => {
    if (showing) void reload();
  }, [showing, reload]);

  return { ...feed, reload };
}

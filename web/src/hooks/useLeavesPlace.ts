import { useEffect } from "react";
import { leftPlace } from "../api/shownRead";

// Tells the ledger of arrivals shown read (api/shownRead.ts) that the
// reader left a place whose arrivals they were shown reading: the place
// changing, its list leaving the screen or the page, or the list no
// longer following its bottom (`follows`: the reader scrolled up, or a
// jump took the view elsewhere). An arrival there that no read sent
// covers is then set right from the server at once, not at the ledger's
// limit. Keyed on the place and on following, never on the read target,
// which a tall arrival takes away for as long as its follow scroll is on
// its way to the end, with the read still to come.
export function useLeavesPlace(
  spaceId: string,
  channelId: string,
  rootId: string | undefined,
  onScreen: boolean,
  follows: boolean,
) {
  useEffect(() => {
    if (!onScreen) return;
    return () => leftPlace({ spaceId, channelId, rootId });
  }, [spaceId, channelId, rootId, onScreen]);
  useEffect(() => {
    if (onScreen && !follows) leftPlace({ spaceId, channelId, rootId });
  }, [spaceId, channelId, rootId, onScreen, follows]);
}

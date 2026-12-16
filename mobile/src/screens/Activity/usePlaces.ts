import type { ActivityCard } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadChannelList, loadSpaceList } from "../../api/activity";

export type Places = {
  // A card's channel's name, or undefined while it isn't known.
  channelName: (card: ActivityCard) => string | undefined;
  // A card's space's name, or undefined while it isn't known.
  spaceName: (card: ActivityCard) => string | undefined;
};

// Where the cards point: a card carries only IDs, so the spaces are
// listed once and each space's channels once a card shows in it, kept
// for as long as the tab is mounted. A card naming a channel or a space
// the lists didn't have (made since) asks for its list once more; a
// failed ask goes again when the cards next change.
export function usePlaces(origin: string, token: string | null, cards: ActivityCard[]): Places {
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [channels, setChannels] = useState<Record<string, Channel[]>>({});
  // What each list was asked for, by space ("" for the spaces), so an ID
  // still missing after its ask isn't asked for again.
  const asked = useRef(new Map<string, Set<string>>());
  const inFlight = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  const ask = useCallback(
    (key: string, wanted: string[]) => {
      if (!token || inFlight.current.has(key)) return;
      const before = asked.current.get(key);
      if (before && wanted.every((id) => before.has(id))) return;
      inFlight.current.add(key);
      asked.current.set(key, new Set([...(before ?? []), ...wanted]));
      const done = () => inFlight.current.delete(key);
      const failed = () => {
        done();
        asked.current.set(key, before ?? new Set());
      };
      if (key === "") {
        loadSpaceList(origin, token)
          .then((list) => alive.current && setSpaces(list))
          .then(done, failed);
      } else {
        loadChannelList(origin, token, key)
          .then((list) => alive.current && setChannels((all) => ({ ...all, [key]: list })))
          .then(done, failed);
      }
    },
    [origin, token],
  );

  useEffect(() => {
    const missingSpaces = cards
      .map((card) => card.spaceId)
      .filter((id) => !spaces?.some((space) => space.id === id));
    if (!spaces || missingSpaces.length > 0) ask("", missingSpaces);
    const bySpace = new Map<string, string[]>();
    for (const card of cards) {
      if (channels[card.spaceId]?.some((channel) => channel.id === card.channelId)) continue;
      bySpace.set(card.spaceId, [...(bySpace.get(card.spaceId) ?? []), card.channelId]);
    }
    for (const [spaceId, wanted] of bySpace) ask(spaceId, wanted);
  }, [cards, spaces, channels, ask]);

  const channelName = useCallback(
    (card: ActivityCard) => channels[card.spaceId]?.find((channel) => channel.id === card.channelId)?.name,
    [channels],
  );
  const spaceName = useCallback(
    (card: ActivityCard) => spaces?.find((space) => space.id === card.spaceId)?.name,
    [spaces],
  );
  return { channelName, spaceName };
}

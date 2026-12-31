import { type ActivityCard, ActivityCardKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { DirectMessage } from "@stoop/gen/stoop/chat/v1/chat_pb";
import type { Channel, ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadChannelList, loadDirectMessageList, loadSpaceList } from "../../api/activity";

// What a place is looked up by: an Activity card, or a reaction's, which
// has no kind and whose conversation is never asked for.
export type Placed = { spaceId: string; channelId: string; kind?: ActivityCardKind };

export type Places = {
  // A card's channel's name, or undefined while it isn't known.
  channelName: (card: Placed) => string | undefined;
  // A space's channel's kind, or undefined while it isn't known.
  channelKind: (spaceId: string, channelId: string) => ChannelKind | undefined;
  // A card's space's name, or undefined while it isn't known.
  spaceName: (card: Placed) => string | undefined;
  // A conversation's card's conversation, or undefined while not known.
  conversation: (card: ActivityCard) => DirectMessage | undefined;
};

// Where the cards point: a card carries only IDs, so the spaces are
// listed once and each space's channels once a card shows in it, and
// the conversations once a conversation's card shows, kept
// for as long as the tab is mounted. A card naming a channel or a space
// the lists didn't have (made since) asks for its list once more; a
// failed ask goes again when the cards next change.
export function usePlaces(origin: string, token: string | null, cards: Placed[]): Places {
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [channels, setChannels] = useState<Record<string, Channel[]>>({});
  const [dms, setDms] = useState<DirectMessage[] | null>(null);
  // What each list was asked for, by space ("" for the spaces, "dm" for
  // the conversations), so an ID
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
      if (key === "dm") {
        loadDirectMessageList(origin, token)
          .then((list) => alive.current && setDms(list))
          .then(done, failed);
      } else if (key === "") {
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
    const conversations = cards.filter((card) => card.kind === ActivityCardKind.DM);
    const missingDms = conversations
      .map((card) => card.channelId)
      .filter((id) => !dms?.some((dm) => dm.channel?.id === id));
    if (missingDms.length > 0) ask("dm", missingDms);
    const placed = cards.filter((card) => card.spaceId);
    const missingSpaces = placed
      .map((card) => card.spaceId)
      .filter((id) => !spaces?.some((space) => space.id === id));
    if (!spaces || missingSpaces.length > 0) ask("", missingSpaces);
    const bySpace = new Map<string, string[]>();
    for (const card of placed) {
      if (channels[card.spaceId]?.some((channel) => channel.id === card.channelId)) continue;
      bySpace.set(card.spaceId, [...(bySpace.get(card.spaceId) ?? []), card.channelId]);
    }
    for (const [spaceId, wanted] of bySpace) ask(spaceId, wanted);
  }, [cards, spaces, channels, dms, ask]);

  const channelName = useCallback(
    (card: Placed) => channels[card.spaceId]?.find((channel) => channel.id === card.channelId)?.name,
    [channels],
  );
  const channelKind = useCallback(
    (spaceId: string, channelId: string) => channels[spaceId]?.find((channel) => channel.id === channelId)?.kind,
    [channels],
  );
  const spaceName = useCallback(
    (card: Placed) => spaces?.find((space) => space.id === card.spaceId)?.name,
    [spaces],
  );
  const conversation = useCallback(
    (card: ActivityCard) =>
      card.kind === ActivityCardKind.DM ? dms?.find((dm) => dm.channel?.id === card.channelId) : undefined,
    [dms],
  );
  return { channelName, channelKind, spaceName, conversation };
}

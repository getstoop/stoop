import type { QueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { dmMembers } from "../core/dms";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import type { Member } from "../gen/stoop/chat/v1/member_pb";
import { chatClient } from "./clients";
import { useChannels, useMembers } from "./queries";
import { keepReadOnArrival } from "./readOnArrival";
import { patchList } from "./stale";

// Direct messages are channels with no space. The channel view, unread
// bookkeeping and realtime handling all key on `spaceId === ""` to reach
// the ["dms"] cache instead of a space's ["channels", id] list; the
// helpers here are that seam.

export const directMessagesQuery = {
  queryKey: ["dms"],
  queryFn: async () =>
    (await chatClient.listDirectMessages({})).directMessages.map((dm) =>
      dm.channel ? { ...dm, channel: keepReadOnArrival(dm.channel) } : dm,
    ),
};

export function useDirectMessages(enabled = true) {
  return useQuery({ ...directMessagesQuery, enabled });
}

// The channel record for a view, from whichever list holds it. `loaded`
// says the list has arrived, so a missing channel means "gone".
export function useChannelRecord(
  spaceId: string,
  channelId: string,
): { channel: Channel | undefined; loaded: boolean } {
  const channels = useChannels(spaceId);
  const dms = useDirectMessages(spaceId === "");
  if (spaceId) {
    return {
      channel: channels.data?.find((c) => c.id === channelId),
      loaded: !!channels.data,
    };
  }
  return {
    channel: dms.data?.find((d) => d.channel?.id === channelId)?.channel,
    loaded: !!dms.data,
  };
}

// The same record as the cache holds it now, for code outside a render.
export function heldChannel(
  queryClient: QueryClient,
  spaceId: string,
  channelId: string,
): Channel | undefined {
  if (!spaceId) return cachedDM(queryClient, channelId)?.channel;
  return queryClient
    .getQueryData<Channel[]>(["channels", spaceId])
    ?.find((c) => c.id === channelId);
}

// The people who can be mentioned, shown typing, or looked up by name in a
// conversation: the space's members, or a DM's participants dressed as
// members (no role, no join date). `addressable` is for a composer: a
// deactivated participant is left out, as the space's list leaves them.
export function usePeople(
  spaceId: string,
  channelId: string,
  addressable = false,
): Member[] | undefined {
  const members = useMembers(spaceId);
  const dms = useDirectMessages(spaceId === "");
  const dm = spaceId
    ? undefined
    : dms.data?.find((d) => d.channel?.id === channelId);
  // The same array until the conversation's record changes.
  const participants = useMemo(
    () => dm && dmMembers(dm, addressable),
    [dm, addressable],
  );
  return spaceId ? members.data : participants;
}

// Opens the conversation with these people, creating it if it does not
// exist — a conversation is its participants, so there is only ever one
// with a given set. Returns its channel id.
export async function openDirectMessage(
  queryClient: QueryClient,
  userIds: string[],
): Promise<string> {
  const res = await chatClient.openDirectMessage({ userIds });
  const id = res.directMessage?.channel?.id ?? "";
  await queryClient.invalidateQueries({ queryKey: ["dms"] });
  return id;
}

// The people the caller can start a conversation with. Fetched when a
// picker opens, not held: it is a list of names and it goes stale.
export function useDMCandidates(enabled = true) {
  return useQuery({
    queryKey: ["dm-candidates"],
    queryFn: async () =>
      (await chatClient.listDirectMessageCandidates({})).users,
    enabled,
    gcTime: 0,
  });
}

// A row's preview line is its newest message as the server words it
// (mentions as names, a poll by its question), so it is not patched from
// an event: the list is asked again, as the phone's Messages tab does.
export function refetchDirectMessages(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: ["dms"] });
}

// Asks again when a conversation's preview is not the newest message its
// channel record names: one that landed while it was being read, which
// waits for the read (api/ws.ts, messageCreated).
export function refetchIfPreviewBehind(
  queryClient: QueryClient,
  channelId: string,
) {
  const dm = cachedDM(queryClient, channelId);
  if (!dm?.channel) return;
  if ((dm.lastMessage?.messageId ?? "") !== dm.channel.lastMessageId) {
    refetchDirectMessages(queryClient);
  }
}

// Asks again when the message edited or deleted is the one a
// conversation's preview shows; an older one changes no row.
export function refetchIfPreviewShows(
  queryClient: QueryClient,
  channelId: string,
  messageId: string,
) {
  const shown = cachedDM(queryClient, channelId)?.lastMessage?.messageId;
  if (shown === messageId) refetchDirectMessages(queryClient);
}

// The conversation as the cache holds it now; undefined for a space's
// channel, or before the list has loaded.
export function cachedDM(
  queryClient: QueryClient,
  channelId: string,
): DirectMessage | undefined {
  return queryClient
    .getQueryData<DirectMessage[]>(["dms"])
    ?.find((d) => d.channel?.id === channelId);
}

// Patches one DM's channel in the cache and keeps the list in activity
// order (newest message first), the order the server lists them in.
// `ahead` as in patchList.
export function patchDirectMessage(
  queryClient: QueryClient,
  channelId: string,
  patch: (c: Channel) => Partial<Channel>,
  ahead = false,
) {
  patchList<DirectMessage>(
    queryClient,
    ["dms"],
    (dms) =>
      dms
        .map((d) =>
          d.channel?.id === channelId
            ? { ...d, channel: { ...d.channel, ...patch(d.channel) } }
            : d,
        )
        .sort((a, b) =>
          (b.channel?.lastMessageId ?? "").localeCompare(
            a.channel?.lastMessageId ?? "",
          ),
        ),
    ahead,
  );
}

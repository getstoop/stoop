import type { QueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { dmMembers } from "../core/dms";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import type { Member } from "../gen/stoop/chat/v1/member_pb";
import { ACTIVITY_REFETCH_MAX_MS, ACTIVITY_REFETCH_MS } from "./activity";
import { chatClient } from "./clients";
import { useChannels, useMembers } from "./queries";
import { pausedRefetch } from "./stale";

// Direct messages are channels with no space. The channel view, unread
// bookkeeping and realtime handling all key on `spaceId === ""` to reach
// the ["dms"] cache instead of a space's ["channels", id] list; the
// helpers here are that seam.

export function useDirectMessages(enabled = true) {
  return useQuery({
    queryKey: ["dms"],
    queryFn: async () =>
      (await chatClient.listDirectMessages({})).directMessages,
    enabled,
  });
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

// A conversation's unread_count is the reader's unread activity items
// there, thread items included (docs/architecture/messaging.md → Direct
// messages), which only the server knows, so no event moves it here: the
// list is asked again when the server says the reader's items there
// changed (api/ws.ts): an item written, a read of the conversation, a
// thread in it or Activity, a mute, a deletion. Events come in bursts,
// so this waits for them to pause, as the Activity refetch does.
export const refetchConversationCounts = pausedRefetch(
  ["dms"],
  ACTIVITY_REFETCH_MS,
  ACTIVITY_REFETCH_MAX_MS,
);

// The same at once, for a read of a conversation or a thread there (its
// ChannelRead or ThreadRead, from this device or another): the reader is
// looking at the number it lowers.
export const refetchConversationCountsNow = refetchConversationCounts.now;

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

function cachedDM(
  queryClient: QueryClient,
  channelId: string,
): DirectMessage | undefined {
  return queryClient
    .getQueryData<DirectMessage[]>(["dms"])
    ?.find((d) => d.channel?.id === channelId);
}

// Patches one DM's channel in the cache and keeps the list in activity
// order (newest message first), the order the server lists them in.
export function patchDirectMessage(
  queryClient: QueryClient,
  channelId: string,
  patch: (c: Channel) => Partial<Channel>,
) {
  queryClient.setQueryData<DirectMessage[]>(["dms"], (old) =>
    old
      ?.map((d) =>
        d.channel?.id === channelId
          ? { ...d, channel: { ...d.channel, ...patch(d.channel) } }
          : d,
      )
      .sort((a, b) =>
        (b.channel?.lastMessageId ?? "").localeCompare(
          a.channel?.lastMessageId ?? "",
        ),
      ),
  );
}

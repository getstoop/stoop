import type { QueryClient } from "@tanstack/react-query";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
  const queryClient = useQueryClient();
  return useQuery({ ...directMessagesQuery(queryClient), enabled });
}

// The list as every reader of ["dms"] fetches it, with the counts that
// are held kept (holdCount).
export const directMessagesQuery = (queryClient: QueryClient) => ({
  queryKey: ["dms"],
  queryFn: async () =>
    withHeldCounts(
      queryClient,
      (await chatClient.listDirectMessages({})).directMessages,
    ),
});

// A conversation's count while it is read as messages land in it. The
// rule, which lives here alone: from the moment an arrival there is shown
// read (api/landsRead.ts readAsItLands, taken by api/ws.ts
// messageCreated) until the server has a read that covers it, no list
// answer moves that conversation's count; it keeps the one held. Any
// answer in that window may have been worked out before the read and
// would count the arrival unread for a moment, whoever asked for it: an
// item's event, a preview refresh, or a component mounting the list.
//
// One hold per conversation's timeline and per thread in it, each up to
// the newest arrival shown read there, raised by every later one. It is
// let go by a ChannelRead or ThreadRead whose marker reaches that arrival
// (confirmRead: an earlier read's leaves a newer arrival held); by the
// read hooks when the read that covers it fails (readFailed), or when the
// page leaves the place with no such read sent (releaseUnsent); or after
// HOLD_MS whatever happens, which is also what a reader scrolling up
// before the read went out falls to. Letting go asks for the counts at
// once, restarting any answer still out, so the count catches up from
// the server either way.
const HOLD_MS = 5_000;
type Hold = {
  channelId: string;
  // The newest arrival shown read, and the newest read sent for it.
  upTo: string;
  sentTo: string;
  timer: ReturnType<typeof setTimeout>;
};
const held = new Map<string, Hold>();
const holdKey = (channelId: string, rootId?: string) =>
  rootId ? `${channelId}/${rootId}` : channelId;

export function holdCount(
  queryClient: QueryClient,
  channelId: string,
  messageId: string,
  rootId?: string,
) {
  const key = holdKey(channelId, rootId);
  const was = held.get(key);
  clearTimeout(was?.timer);
  held.set(key, {
    channelId,
    upTo: was && was.upTo > messageId ? was.upTo : messageId,
    sentTo: was?.sentTo ?? "",
    timer: setTimeout(() => letGo(queryClient, key), HOLD_MS),
  });
}

// A read is out for the place, up to messageId.
export function readSent(
  channelId: string,
  rootId: string | undefined,
  id: string,
) {
  const hold = held.get(holdKey(channelId, rootId));
  if (hold && id > hold.sentTo) hold.sentTo = id;
}

// The server moved the place's marker (a ChannelRead or a ThreadRead): a
// hold it reaches goes; the counts are asked for either way.
export function confirmRead(
  queryClient: QueryClient,
  channelId: string,
  rootId: string | undefined,
  marker: string,
) {
  const key = holdKey(channelId, rootId);
  const hold = held.get(key);
  if (hold && marker >= hold.upTo) {
    clearTimeout(hold.timer);
    held.delete(key);
  }
  refetchConversationCountsNow(queryClient);
}

// The read up to id failed for good: a hold it would have covered goes.
export function readFailed(
  queryClient: QueryClient,
  channelId: string,
  rootId: string | undefined,
  id: string,
) {
  const hold = held.get(holdKey(channelId, rootId));
  if (hold && id >= hold.upTo) letGo(queryClient, holdKey(channelId, rootId));
}

// The page left the place: a hold no read sent covers goes; one a read
// sent covers waits for that read's event, its failure or HOLD_MS.
export function releaseUnsent(
  queryClient: QueryClient,
  channelId: string,
  rootId?: string,
) {
  const hold = held.get(holdKey(channelId, rootId));
  if (hold && hold.sentTo < hold.upTo) {
    letGo(queryClient, holdKey(channelId, rootId));
  }
}

function letGo(queryClient: QueryClient, key: string) {
  clearTimeout(held.get(key)?.timer);
  held.delete(key);
  refetchConversationCountsNow(queryClient);
}

function withHeldCounts(
  queryClient: QueryClient,
  answer: DirectMessage[],
): DirectMessage[] {
  if (held.size === 0) return answer;
  const holding = new Set([...held.values()].map((hold) => hold.channelId));
  const cached = queryClient.getQueryData<DirectMessage[]>(["dms"]);
  return answer.map((dm) => {
    const id = dm.channel?.id ?? "";
    const before = holding.has(id)
      ? cached?.find((d) => d.channel?.id === id)?.channel
      : undefined;
    return dm.channel && before
      ? { ...dm, channel: { ...dm.channel, unreadCount: before.unreadCount } }
      : dm;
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

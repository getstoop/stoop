import { Code, ConnectError } from "@connectrpc/connect";
import {
  type QueryClient,
  queryOptions,
  useQueries,
  useQuery,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { type SharedSpace, sharedSpaces } from "../core/profile";
import { serverOrigins } from "../core/shareLinks";
import { ActivityTab } from "../gen/stoop/chat/v1/activity_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";
import type { GetInstanceStatusResponse } from "../gen/stoop/instance/v1/instance_pb";
import { activityCardsKey } from "./activity";
import {
  authClient,
  chatClient,
  instanceClient,
  integrationsClient,
} from "./clients";
import { isSignedOut } from "./errors";
import {
  INSTANCE_STATUS_KEY,
  keepUnchangedStatus,
  refreshInstanceStatus as refreshStatus,
} from "./instanceStatus";
import { serverOrigin } from "./origin";
import { keepReadOnArrival } from "./readOnArrival";
import { clockOffset } from "./serverClock";

// Server-state hooks. Query keys are the vocabulary the WS client uses to
// apply realtime events, so keep them in sync with src/api/ws.ts.

// Public: whether the instance still needs first-run setup (no users yet).
export const instanceStatusQuery = queryOptions({
  queryKey: INSTANCE_STATUS_KEY,
  queryFn: async () => instanceClient.getInstanceStatus({}),
  staleTime: Number.POSITIVE_INFINITY,
  structuralSharing: (held, next) =>
    keepUnchangedStatus(
      held as GetInstanceStatusResponse | undefined,
      next as GetInstanceStatusResponse,
    ),
});

// A background re-read of the status that can only succeed or do nothing
// (api/instanceStatus.ts).
export function refreshInstanceStatus(queryClient: QueryClient) {
  return refreshStatus(queryClient, () => instanceClient.getInstanceStatus({}));
}

export function useInstanceStatus() {
  return useQuery(instanceStatusQuery);
}

// The same status for a part that mounts after its page has already
// waited for it (the front door's nameplate, the provider buttons). It
// never asks again on mount: a status that failed would otherwise be
// fetched afresh, the page would go back to loading, unmount this part,
// fail again and remount it, round and round.
export function useLoadedInstanceStatus() {
  return useQuery({ ...instanceStatusQuery, retryOnMount: false });
}

// The people who run this server, the owner first: whom a member
// messages about anything on it. Signed-in callers only.
export function useInstanceAdmins() {
  return useQuery({
    queryKey: ["instance-admins"],
    queryFn: async () => (await instanceClient.listInstanceAdmins({})).admins,
  });
}

// The origins a link to this server may carry: the one this tab is on,
// and the configured public address.
export function useServerOrigins(): string[] {
  return serverOrigins(serverOrigin(), useInstanceStatus().data?.publicUrl);
}

// Whether this server has voice: off when the operator turned it off or
// no LiveKit is configured, and until the status has loaded.
export function useVoiceAvailable(): boolean {
  return useInstanceStatus().data?.voiceAvailable ?? false;
}

// Whether a space's voice channels are in use: the server has voice and
// the space has not turned it off.
export function useSpaceVoice(space: Space | undefined): boolean {
  return useVoiceAvailable() && !!space?.voiceEnabled;
}

// The configured login providers with secrets elided, for the admin
// page's Login tab. Admin-only, so gated on the tab being open.
export function useLoginProviders(enabled: boolean) {
  return useQuery({
    queryKey: ["login-providers"],
    queryFn: async () => await instanceClient.getLoginProviders({}),
    enabled,
  });
}

// The caller's linked sign-in providers (login providers), for the
// profile page's Linked accounts card.
export function useIdentities() {
  return useQuery({
    queryKey: ["identities"],
    queryFn: async () => (await authClient.listIdentities({})).identities,
  });
}

// The space behind an invite code, before the holder has an account.
// Public, so it works on the login page; a spent or unknown code errors
// rather than resolving, which is what the page shows.
export function useInvitePreview(code: string | undefined) {
  return useQuery({
    queryKey: ["invite-preview", code],
    queryFn: async () =>
      (await chatClient.lookupInvite({ code })).preview ?? null,
    enabled: !!code,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

// One cached GetMe answers both: the signed-in user, and what they may do
// on the instance with the credential in use. A failure that isn't "signed
// out" is retried, then tried again on an interval until it answers.
const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async () => authClient.getMe({}),
  retry: (failures, error) => !isSignedOut(error) && failures < 3,
  refetchInterval: (query) =>
    query.state.status === "error" && !isSignedOut(query.state.error)
      ? 15_000
      : false,
  staleTime: Number.POSITIVE_INFINITY,
});

export function useMe() {
  return useQuery({ ...meQuery, select: (r) => r.user ?? null });
}

export function useMyEmail() {
  return useQuery({ ...meQuery, select: (r) => r.email });
}

// True while this server holds the account at its email step.
export function useEmailRequired() {
  return useQuery({ ...meQuery, select: (r) => r.emailRequired });
}

export function useMyPermissions() {
  return useQuery({ ...meQuery, select: (r) => r.permissions });
}

export function useSpaces(enabled = true) {
  return useQuery({
    queryKey: ["spaces"],
    queryFn: async () => (await chatClient.listSpaces({})).spaces,
    enabled,
  });
}

// Every space on the server, for an instance admin placing a bot.
export function useAllSpaces(enabled: boolean) {
  return useQuery({
    queryKey: ["spaces", "all"],
    queryFn: async () => (await chatClient.listSpaces({ all: true })).spaces,
    enabled,
  });
}

// Every space with the counts the admin page shows. The key sits under
// ["spaces"] so a join or a delete refreshes it, while useSpaces reads
// the exact key — these rows are not the caller's spaces and must never
// reach the rail.
export function useAdminSpaces() {
  return useQuery({
    queryKey: ["spaces", "admin"],
    queryFn: async () => (await chatClient.listAllSpaces({})).spaces,
  });
}

// Split out so a caller with several spaces in hand can ask for all of
// their channel lists at once (`useQueries`) instead of a hook per space.
export function channelsQuery(spaceId: string) {
  return {
    queryKey: ["channels", spaceId],
    queryFn: async () =>
      (await chatClient.listChannels({ spaceId })).channels.map(
        keepReadOnArrival,
      ),
    enabled: spaceId !== "",
  };
}

export function useChannels(spaceId: string) {
  return useQuery(channelsQuery(spaceId));
}

// A channel's messages live in the channel log (api/channelLog.ts), not
// here; these are the one-message copies fetched on their own, which the
// realtime client asks for again when an event names the message
// (api/ws.ts).
export const linkedMessageKey = (channelId: string, messageId: string) => [
  "messages",
  channelId,
  messageId,
  "root",
];

// A thread's root, for a thread opened before its channel's page holds
// it; the panel hands the answer to the channel log (holdThreadRoot), and asks
// only while the log lacks it. An empty page is a root that is gone.
export function useThreadRoot(
  channelId: string,
  rootId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: linkedMessageKey(channelId, rootId),
    queryFn: async () => {
      const res = await chatClient.listMessages({
        channelId,
        aroundId: rootId,
        limit: 1,
      });
      return res.messages.filter((m) => m.id === rootId);
    },
    enabled: enabled && channelId !== "" && rootId !== "",
    retry: false,
  });
}

// One message by id, for the card under a link to it. An empty page is a
// message that is gone; an error is one the reader can't see.
export function useLinkedMessage(
  channelId: string,
  messageId: string,
  threadRootId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: linkedMessageKey(channelId, messageId),
    queryFn: async () => {
      const res = await chatClient.listMessages({
        channelId,
        threadId: threadRootId,
        aroundId: messageId,
        limit: 1,
      });
      return res.messages.filter((m) => m.id === messageId);
    },
    enabled,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useInvites(spaceId: string, enabled = true) {
  return useQuery({
    queryKey: ["invites", spaceId],
    queryFn: async () => (await chatClient.listInvites({ spaceId })).invites,
    enabled: enabled && spaceId !== "",
  });
}

// Who joined through one invite, fetched when its row is opened.
export function useInviteUses(inviteId: string) {
  return useQuery({
    queryKey: ["invite-uses", inviteId],
    queryFn: async () => (await chatClient.listInviteUses({ inviteId })).uses,
    enabled: inviteId !== "",
  });
}

// One person's public face: their profile card, and the author of a
// message by someone no longer a member (api/authors.ts). The same query
// serves a space and a DM, which is why neither needs a fallback.
export const userProfileKey = (userId: string) => ["user-profile", userId];

export function userProfileQuery(userId: string) {
  return queryOptions({
    queryKey: userProfileKey(userId),
    queryFn: async () =>
      (await authClient.getUserProfile({ userId })).profile ?? null,
    enabled: userId !== "",
  });
}

// Fetched per card, so a renamed user shows their current name. "No such
// person" is an answer, said at once on a profile page, not retried.
export function useUserProfile(userId: string) {
  return useQuery({
    ...userProfileQuery(userId),
    staleTime: 30_000,
    retry: (failures, err) =>
      ConnectError.from(err).code !== Code.NotFound && failures < 3,
  });
}

// One person's standing in one space, or null when they are not in it:
// "not a member" is an answer the profile page lists spaces by, not a
// failure to retry.
export function memberQuery(spaceId: string, userId: string) {
  return queryOptions({
    queryKey: ["member", spaceId, userId],
    queryFn: async () => {
      try {
        return (await chatClient.getMember({ spaceId, userId })).member ?? null;
      } catch (err) {
        if (ConnectError.from(err).code === Code.NotFound) return null;
        throw err;
      }
    },
    enabled: spaceId !== "" && userId !== "",
    staleTime: 30_000,
  });
}

export function useMember(spaceId: string, userId: string) {
  return useQuery(memberQuery(spaceId, userId));
}

// The spaces the reader shares with someone, with that person's role and
// join date in each: one GetMember per space the reader is in.
export function useSharedSpaces(userId: string): SharedSpace[] {
  const { data: spaces } = useSpaces();
  const members = useQueries({
    queries: (spaces ?? []).map((space) => memberQuery(space.id, userId)),
  });
  return sharedSpaces(
    spaces ?? [],
    members.map((query) => query.data),
  );
}

export function useMembers(spaceId: string) {
  return useQuery({
    queryKey: ["members", spaceId],
    queryFn: async () => (await chatClient.listMembers({ spaceId })).members,
    enabled: spaceId !== "",
  });
}

// Instance admins only.
export function useInstanceUsers(enabled: boolean) {
  return useQuery({
    queryKey: ["instance-users"],
    queryFn: async () => (await instanceClient.listUsers({})).users,
    enabled,
  });
}

// The caller's personal tokens (Profile → Security).
export function usePersonalTokens() {
  return useQuery({
    queryKey: ["personal-tokens"],
    queryFn: async () => (await authClient.listPersonalTokens({})).tokens,
  });
}

// Where the signed-in person is signed in (Profile → Security).
// The sessions, with the server's clock against this browser's as it was
// when they were read (serverClock.ts): the two hooks below share the one
// call and cache entry.
const sessionsQuery = {
  queryKey: ["sessions"],
  queryFn: async () => {
    let offset = 0;
    const { sessions } = await authClient.listSessions(
      {},
      {
        onHeader: (headers) =>
          (offset = clockOffset(headers.get("date"), Date.now())),
      },
    );
    return { sessions, offset };
  },
};

export function useSessions() {
  return useQuery({ ...sessionsQuery, select: (data) => data.sessions });
}

// How far the server's clock is ahead of this browser's; 0 until the
// sessions have loaded.
export function useServerClockOffset(): number {
  return (
    useQuery({ ...sessionsQuery, select: (data) => data.offset }).data ?? 0
  );
}

// A space's webhooks (any member), or every webhook on the server when
// spaceId is "" (instance admins).
export function useWebhooks(spaceId: string, enabled = true) {
  return useQuery({
    queryKey: ["webhooks", spaceId],
    queryFn: async () => await integrationsClient.listWebhooks({ spaceId }),
    enabled,
  });
}

// Every bot on the server with its tokens. Instance admins only.
export const botsQuery = queryOptions({
  queryKey: ["bots"],
  queryFn: async () => (await integrationsClient.listBots({})).bots,
});

export function useBots(enabled: boolean) {
  return useQuery({ ...botsQuery, enabled });
}

// What a bot may do in each space the reader oversees. Kept under
// ["bots"], so whatever refreshes the bots after a change to them, their
// tokens or their webhooks refreshes this too; the realtime client asks
// again when roles, membership or channels change (api/ws.ts).
export const BOT_ACCESS_KEY = ["bots", "access"] as const;

// What a bot may do in each space the reader oversees, for its profile;
// nothing (access unset) for anyone else.
export function useBotAccess(botId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...BOT_ACCESS_KEY, botId],
    queryFn: async () =>
      (await integrationsClient.getBotAccess({ botUserId: botId })).access ??
      null,
    enabled: enabled && botId !== "",
    staleTime: 30_000,
  });
}

// An outgoing webhook's recent deliveries, fetched when its log is open.
export function useDeliveries(webhookId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["deliveries", webhookId],
    queryFn: async () =>
      (await integrationsClient.listDeliveries({ webhookId, limit: 10 }))
        .deliveries,
    enabled,
    refetchInterval: enabled ? 5000 : false,
  });
}

// Another account's personal tokens, fetched when an admin opens them.
export function useUserTokens(userId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["user-tokens", userId],
    queryFn: async () =>
      (await instanceClient.listUserTokens({ userId })).tokens,
    enabled,
  });
}

// One tab of the Activity sidebar: its cards, and both tabs' badge flags.
export function useActivityCards(tab: ActivityTab) {
  return useQuery({
    queryKey: activityCardsKey(tab),
    queryFn: () => chatClient.listActivityCards({ tab }),
  });
}

// What the badges go by: something addressed to the reader in each tab,
// and a thread unread. Read off For you's answer, which carries both
// tabs'.
export function useActivityFlags() {
  const { data } = useActivityCards(ActivityTab.FOR_YOU);
  if (!data) return undefined;
  return {
    forYouAlert: data.forYouAlert,
    threadsAlert: data.threadsAlert,
    threadsUnread: data.threadsUnread,
  };
}

// The Activity sidebar's Reactions tab: the reader's messages others
// reacted to lately. No event refetches it (it is kept out of
// ["activity"]); it is fetched again each time the tab opens, when the
// page comes back into view (the query defaults) and when the window
// takes focus while it stayed in view (side by side, the desktop shell),
// which the defaults miss.
export function useReactionCards() {
  const query = useQuery({
    queryKey: ["reaction-cards"],
    queryFn: async () => (await chatClient.listReactionCards({})).cards,
  });
  const { refetch } = query;
  useEffect(() => {
    // Joins a fetch already out (the defaults' own, on coming into view).
    const refresh = () => void refetch({ cancelRefetch: false });
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refetch]);
  return query;
}

// Instance admins only: which Stoop this is. Fixed for the life of the
// process, so never refetched.
export function useBuildInfo(enabled: boolean) {
  return useQuery({
    queryKey: ["build-info"],
    queryFn: async () => instanceClient.getBuildInfo({}),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

// Instance admins only: the newest release and whether this server is
// outdated. The server caches the answer for hours, so asking again
// sooner learns nothing.
export function useUpdate(enabled: boolean) {
  return useQuery({
    queryKey: ["update"],
    queryFn: async () => instanceClient.getUpdate({}),
    enabled,
    staleTime: 60 * 60 * 1000,
  });
}

// Instance admins only: how people reach this server.
export function useReachability(enabled: boolean) {
  return useQuery({
    queryKey: ["reachability"],
    queryFn: async () => instanceClient.getReachability({}),
    enabled,
    // Everything here is live state — the Tailscale node's progress and
    // login URL, whether LiveKit is up — so the page keeps looking while
    // it is open.
    refetchInterval: 5000,
  });
}

// Instance admins only: the SMTP server, the password left out.
export function useEmailSettings() {
  return useQuery({
    queryKey: ["email-settings"],
    queryFn: async () => instanceClient.getEmailSettings({}),
  });
}

// Instance admins only: the Diagnostics tab's Health panel. Polled while
// the tab is open and the page is in front; each panel has its own key
// so one failing does not blank the others.
export function useDiagHealth() {
  return useQuery({
    queryKey: ["diag", "health"],
    queryFn: async () => instanceClient.getHealth({}),
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
}

// The admin nav's dot: the same health, read once a minute at most and
// never polled, so the shell does not run the checks from every tab.
export function useDiagHealthOnce(enabled: boolean) {
  return useQuery({
    queryKey: ["diag", "health"],
    queryFn: async () => instanceClient.getHealth({}),
    enabled,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
}

export function useDiagLiveStats() {
  return useQuery({
    queryKey: ["diag", "live"],
    queryFn: async () => instanceClient.getLiveStats({}),
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
}

export function useDiagDatabase() {
  return useQuery({
    queryKey: ["diag", "database"],
    queryFn: async () => instanceClient.getDatabaseStats({}),
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
}

// Instance admins only: the Requests panel, the last five minutes.
export function useDiagRequests() {
  return useQuery({
    queryKey: ["diag", "requests"],
    queryFn: async () => instanceClient.getRequestStats({}),
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
}

export function useDiagJobs() {
  return useQuery({
    queryKey: ["diag", "jobs"],
    queryFn: async () => instanceClient.listJobs({}),
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
}

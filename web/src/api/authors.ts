import { useQueries, useQuery } from "@tanstack/react-query";
import { authorShown } from "../core/author";
import type { MentionMembers } from "../core/mentions";
import type { PublicProfile } from "../gen/stoop/auth/v1/auth_pb";
import type { MessageAuthor } from "../gen/stoop/chat/v1/message_pb";
import { userProfileQuery } from "./queries";

// Someone not on the members list (deactivated, left, or deleted their
// account; a conversation's participants stand in for members in a DM)
// is shown from their profile, fetched once per person and held for the
// session: member_updated and member_removed ask for it again. Such
// people are few; for everyone else the query is off.
const departedProfile = (userId: string, departed: boolean) => ({
  ...userProfileQuery(userId),
  enabled: departed,
  staleTime: Number.POSITIVE_INFINITY,
});

// A row's author as they are now (core/author.ts): the member from the
// list, or for someone no longer on it their profile, since it alone says
// the account was deleted.
export function useAuthorShown(
  author: MessageAuthor | undefined,
  members: MentionMembers,
): MessageAuthor | undefined {
  const userId = author?.id ?? "";
  const departed = userId !== "" && !members.has(userId);
  const { data: profile } = useQuery(departedProfile(userId, departed));
  return authorShown(author, members, departed ? profile : undefined);
}

// The profile of someone a mention names who is not on the members list:
// their current handle. Null while it loads, when they are on the list,
// or when there is no such account to show. An empty list asks nothing:
// it is one still loading (a space always lists the reader), or a place
// whose mentions name nobody (a space's welcome text).
export function useDepartedProfile(
  userId: string,
  members: MentionMembers,
): PublicProfile | null {
  const departed = userId !== "" && members.size > 0 && !members.has(userId);
  const { data } = useQuery(departedProfile(userId, departed));
  return departed ? (data ?? null) : null;
}

// useDepartedProfile for several people at once, by user ID; only those
// off the list and found are in it. Nothing is asked while the list
// itself is still loading (members undefined).
export function useDepartedProfiles(
  userIds: readonly string[],
  members: MentionMembers | undefined,
): ReadonlyMap<string, PublicProfile> {
  const departed = members
    ? [...new Set(userIds)].filter((id) => id !== "" && !members.has(id))
    : [];
  return useQueries({
    queries: departed.map((id) => departedProfile(id, true)),
    combine: (results) => {
      const found = new Map<string, PublicProfile>();
      for (const { data } of results) if (data) found.set(data.id, data);
      return found;
    },
  });
}

import { Code, ConnectError } from "@connectrpc/connect";
import { type SharedSpace, sharedSpaces } from "@stoop/core/profile";
import type { PublicProfile } from "@stoop/gen/stoop/auth/v1/auth_pb";
import type { Member } from "@stoop/gen/stoop/chat/v1/member_pb";
import { authClient, chatClient } from "./clients";

// One person as anyone signed in may see them (GetUserProfile), and what
// their profile screen adds to it.

const TIMEOUT_MS = 10000;

export async function loadProfile(origin: string, token: string, userId: string): Promise<PublicProfile | undefined> {
  const { profile } = await authClient(origin, token).getUserProfile({ userId }, { timeoutMs: TIMEOUT_MS });
  return profile;
}

// The reader's spaces this person is in too, with their standing in
// each: one GetMember per space, as web asks. A space that doesn't
// answer keeps the row `known` has of it, if any.
export async function loadSharedSpaces(
  origin: string,
  token: string,
  userId: string,
  known: SharedSpace[],
): Promise<SharedSpace[]> {
  const chat = chatClient(origin, token);
  const options = { timeoutMs: TIMEOUT_MS };
  const { spaces } = await chat.listSpaces({}, options);
  const members = await Promise.all(
    spaces.map(async (space): Promise<Member | undefined> => {
      try {
        return (await chat.getMember({ spaceId: space.id, userId }, options)).member;
      } catch (err) {
        const code = err instanceof ConnectError ? err.code : undefined;
        if (code === Code.NotFound || code === Code.PermissionDenied) return undefined;
        return known.find((row) => row.space.id === space.id)?.member;
      }
    }),
  );
  return sharedSpaces(spaces, members);
}

export async function isBlocked(origin: string, token: string, userId: string): Promise<boolean> {
  const { users } = await chatClient(origin, token).listBlockedUsers({}, { timeoutMs: TIMEOUT_MS });
  return users.some((user) => user.id === userId);
}

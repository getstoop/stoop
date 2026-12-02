import type { PublicProfile } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { authClient } from "./clients";

// One person as anyone signed in may see them (GetUserProfile, web's
// profile card): what a conversation's people don't carry, their
// pronouns among it.

const TIMEOUT_MS = 10000;

export async function loadProfile(origin: string, token: string, userId: string): Promise<PublicProfile | undefined> {
  const { profile } = await authClient(origin, token).getUserProfile({ userId }, { timeoutMs: TIMEOUT_MS });
  return profile;
}

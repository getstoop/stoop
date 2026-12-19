import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { type BlockedIds, blockedIds } from "../core/blocks";
import { chatClient } from "./clients";
import { errorText } from "./errors";
import { recheckAtYou } from "./threads";

const blockedQuery = {
  queryKey: ["blocked"],
  queryFn: async () => (await chatClient.listBlockedUsers({})).users,
  staleTime: 60_000,
};

// The people the signed-in user has blocked: their messages in channels
// are hidden, there are no direct messages either way, and no
// mention/reply/DM alerts from them. Small and rarely changing, so one
// query shared by the card, the profile page and the app shell, which
// holds it from sign-in so the realtime client can tell a blocked
// author's message apart before any card has opened.
export function useBlocked(enabled = true) {
  return useQuery({ ...blockedQuery, enabled });
}

// The same list for a timeline's rows, which mount and unmount as the
// view scrolls: a row mounting never asks again, the shell's hold keeps
// the list fresh.
const useBlockedForRows = () =>
  useQuery({ ...blockedQuery, refetchOnMount: false });

// Their ids, for the timelines, which draw a placeholder in place of what
// they wrote (core/blocks.ts). Empty until the list has loaded.
export function useBlockedIds(): BlockedIds {
  const { data } = useBlockedForRows();
  return useMemo(() => blockedIds(data), [data]);
}

// Whether the list has had its answer. A timeline draws no message before
// it has, or a blocked person's would show until it lands. A list that
// could not be fetched counts as answered: the messages show.
export const useBlockedLoaded = (): boolean => !useBlockedForRows().isPending;

export async function setBlocked(
  queryClient: QueryClient,
  userId: string,
  blocked: boolean,
) {
  if (blocked) await chatClient.blockUser({ userId });
  else await chatClient.unblockUser({ userId });
  await queryClient.invalidateQueries({ queryKey: ["blocked"] });
  // Every conversation they are in is hidden while blocked, the server
  // drops the activity that pointed at them, and the alert counts leave
  // out what they wrote (or count it again once unblocked), so every
  // list that carries a count goes again.
  await queryClient.invalidateQueries({ queryKey: ["dms"] });
  await queryClient.invalidateQueries({ queryKey: ["activity"] });
  await queryClient.invalidateQueries({ queryKey: ["spaces"] });
  await queryClient.invalidateQueries({ queryKey: ["channels"] });
  // The mention or reply that made a thread's line red may have been theirs.
  if (blocked) recheckAtYou();
}

// A block that rides on another action (the report forms' "Also block"):
// the server's reason when it fails, else null, never a throw.
export async function blockQuietly(
  queryClient: QueryClient,
  userId: string,
): Promise<string | null> {
  try {
    await setBlocked(queryClient, userId, true);
    return null;
  } catch (err) {
    return errorText(err);
  }
}

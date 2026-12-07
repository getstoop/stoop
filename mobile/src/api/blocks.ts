import type { MessageAuthor } from "@stoop/gen/stoop/chat/v1/message_pb";
import { chatClient } from "./clients";

const TIMEOUT_MS = 10000;

// Everyone this account has blocked on the server (ListBlockedUsers),
// newest block first as the server lists them. Blocking and unblocking
// are in ./conversations.ts, beside what they do to the Messages tab.
export async function loadBlockedPeople(origin: string, token: string): Promise<MessageAuthor[]> {
  const { users } = await chatClient(origin, token).listBlockedUsers({}, { timeoutMs: TIMEOUT_MS });
  return users;
}

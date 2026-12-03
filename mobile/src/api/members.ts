import { channelPeople } from "@stoop/core/members";
import type { Member } from "@stoop/gen/stoop/chat/v1/member_pb";
import { chatClient } from "./clients";

// Who is in a space channel, for its Members screen (screens/Members):
// the space's members in the server's role order, or, for a private
// channel (`closed`), the channel's own people in the order they were
// added, as web lists each.

const TIMEOUT_MS = 10000;

export async function listChannelPeople(
  origin: string,
  token: string,
  spaceId: string,
  channelId: string,
  closed: boolean,
): Promise<Member[]> {
  const chat = chatClient(origin, token);
  const options = { timeoutMs: TIMEOUT_MS };
  const [{ members }, people] = await Promise.all([
    chat.listMembers({ spaceId }, options),
    closed ? chat.listChannelMembers({ channelId }, options) : null,
  ]);
  return people ? channelPeople(members, people.userIds) : members;
}

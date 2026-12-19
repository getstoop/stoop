import { dmMembers } from "@stoop/core/dms";
import type { DirectMessage } from "@stoop/gen/stoop/chat/v1/chat_pb";
import type { Member } from "@stoop/gen/stoop/chat/v1/member_pb";

// Who a mention typed in a conversation may name: its people, less any
// whose account an admin deactivated, as a space's member list leaves
// them out. The conversation's People list (Members) still shows them.
export function conversationMentionMembers(dm: DirectMessage): Member[] {
  const away = new Set(dm.participants.filter((person) => person.deactivated).map((person) => person.id));
  return dmMembers(dm).filter((member) => !away.has(member.userId));
}

import { dmIsGroup, dmIsNotes, dmOther } from "@stoop/core/dms";
import type { DirectMessage } from "@stoop/gen/stoop/chat/v1/chat_pb";
import type { MessageAuthor } from "@stoop/gen/stoop/chat/v1/message_pb";

// The other person in a one-to-one conversation, once they have deleted
// their account or an admin has deactivated it: the conversation is then
// read-only (AccountClosed takes the composer's place), and live again
// when a deactivated account comes back. Undefined for a channel, a
// group (unchanged when one of its people goes), your notes, or a
// partner still here.
export function readOnlyPartner(dm: DirectMessage | undefined, myUserId: string): MessageAuthor | undefined {
  if (!dm || dmIsGroup(dm) || dmIsNotes(dm)) return undefined;
  const other = dmOther(dm, myUserId);
  return other?.deleted || other?.deactivated ? other : undefined;
}

import { create } from "@bufbuild/protobuf";
import type { PublicProfile } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { type MessageAuthor, MessageAuthorSchema } from "@stoop/gen/stoop/chat/v1/message_pb";

// Someone's row in the block list, made of their profile: what the
// profile screen notes a block with (BlocksProvider useBlocks), until
// the server's own list answers.
export function blockedRow(profile: PublicProfile): MessageAuthor {
  return create(MessageAuthorSchema, {
    id: profile.id,
    username: profile.username,
    displayName: profile.displayName,
    avatarFileId: profile.avatarFileId,
    kind: profile.kind,
    deleted: profile.deleted,
  });
}

import { create } from "@bufbuild/protobuf";
import { Permission } from "@stoop/gen/stoop/access/v1/access_pb";
import { MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { SpaceSchema } from "@stoop/gen/stoop/chat/v1/space_pb";
import { describe, expect, it } from "vitest";
import { mayDeleteThread } from "./deleteThread";

const ROOT = "m-root";
const root = create(MessageSchema, { id: ROOT, thread: { replyCount: 2 } });
const reply = create(MessageSchema, { id: "m-reply", threadRootId: ROOT });
const moderated = create(SpaceSchema, { myPermissions: [Permission.MESSAGES_MODERATE] });
const joined = create(SpaceSchema, { myPermissions: [Permission.CHANNELS_MANAGE] });

describe("mayDeleteThread", () => {
  it("is a moderator's, on the thread's first message", () => {
    expect(mayDeleteThread({ message: root, rootId: ROOT, space: moderated })).toBe(true);
  });

  it("is offered on a first message nobody has replied to yet", () => {
    const bare = create(MessageSchema, { id: ROOT });
    expect(mayDeleteThread({ message: bare, rootId: ROOT, space: moderated })).toBe(true);
  });

  it("is not for someone who can't moderate messages there", () => {
    expect(mayDeleteThread({ message: root, rootId: ROOT, space: joined })).toBe(false);
  });

  it("is never offered in a direct message", () => {
    expect(mayDeleteThread({ message: root, rootId: ROOT, space: undefined })).toBe(false);
  });

  it("is not on a reply's menu, also sent to the channel or not", () => {
    expect(mayDeleteThread({ message: reply, rootId: ROOT, space: moderated })).toBe(false);
    const alsoSent = create(MessageSchema, { id: "m-also", threadRootId: ROOT, inChannel: true });
    expect(mayDeleteThread({ message: alsoSent, rootId: ROOT, space: moderated })).toBe(false);
  });

  it("is not on the same message's menu in the channel's list", () => {
    expect(mayDeleteThread({ message: root, rootId: undefined, space: moderated })).toBe(false);
  });
});

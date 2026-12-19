import { create } from "@bufbuild/protobuf";
import { DirectMessageSchema } from "@stoop/gen/stoop/chat/v1/chat_pb";
import { MessageAuthorSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it } from "vitest";
import { deletedPartner } from "./deletedPartner";

const me = create(MessageAuthorSchema, { id: "me", username: "me" });
const ada = create(MessageAuthorSchema, { id: "ada", username: "ada" });
const gone = create(MessageAuthorSchema, { id: "gone", username: "grace", deleted: true });
const dm = (...participants: (typeof me)[]) => create(DirectMessageSchema, { participants });

describe("deletedPartner", () => {
  it("is the other person in a one-to-one conversation once their account is deleted", () => {
    expect(deletedPartner(dm(me, gone), "me")).toBe(gone);
    expect(deletedPartner(dm(gone, me), "me")).toBe(gone);
  });

  it("is nobody while the other person is still here", () => {
    expect(deletedPartner(dm(me, ada), "me")).toBeUndefined();
  });

  it("leaves a group as it is, even with a deleted account in it", () => {
    expect(deletedPartner(dm(me, ada, gone), "me")).toBeUndefined();
  });

  it("is nobody in your notes or in a channel", () => {
    expect(deletedPartner(dm(me), "me")).toBeUndefined();
    expect(deletedPartner(undefined, "me")).toBeUndefined();
  });
});

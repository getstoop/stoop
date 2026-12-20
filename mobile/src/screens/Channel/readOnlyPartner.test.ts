import { create } from "@bufbuild/protobuf";
import { DirectMessageSchema } from "@stoop/gen/stoop/chat/v1/chat_pb";
import { MessageAuthorSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it } from "vitest";
import { readOnlyPartner } from "./readOnlyPartner";

const me = create(MessageAuthorSchema, { id: "me", username: "me" });
const ada = create(MessageAuthorSchema, { id: "ada", username: "ada" });
const gone = create(MessageAuthorSchema, { id: "gone", username: "grace", deleted: true });
const away = create(MessageAuthorSchema, { id: "away", username: "alan", deactivated: true });
const dm = (...participants: (typeof me)[]) => create(DirectMessageSchema, { participants });

describe("readOnlyPartner", () => {
  it("is the other person in a one-to-one conversation once their account is deleted", () => {
    expect(readOnlyPartner(dm(me, gone), "me")).toBe(gone);
    expect(readOnlyPartner(dm(gone, me), "me")).toBe(gone);
  });

  it("is the other person in a one-to-one conversation while their account is deactivated", () => {
    expect(readOnlyPartner(dm(me, away), "me")).toBe(away);
    expect(readOnlyPartner(dm(away, me), "me")).toBe(away);
  });

  it("is nobody while the other person is still here, or once reactivated", () => {
    expect(readOnlyPartner(dm(me, ada), "me")).toBeUndefined();
    const back = create(MessageAuthorSchema, { id: "away", username: "alan" });
    expect(readOnlyPartner(dm(me, back), "me")).toBeUndefined();
  });

  it("leaves a group as it is, even with a deleted or deactivated account in it", () => {
    expect(readOnlyPartner(dm(me, ada, gone), "me")).toBeUndefined();
    expect(readOnlyPartner(dm(me, ada, away), "me")).toBeUndefined();
  });

  it("is nobody in your notes or in a channel", () => {
    expect(readOnlyPartner(dm(me), "me")).toBeUndefined();
    expect(readOnlyPartner(undefined, "me")).toBeUndefined();
  });
});

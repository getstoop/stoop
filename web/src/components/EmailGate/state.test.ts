import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { MyEmailSchema } from "../../gen/stoop/auth/v1/auth_pb";
import { gateStep } from "./state";

const none = create(MyEmailSchema, {});
const waiting = create(MyEmailSchema, { pendingAddress: "ada@example.com" });
const at = (
  email: typeof none | undefined,
  flags: Partial<{
    editing: boolean;
    needsConfirm: boolean;
    oldSignIn: boolean;
    deleting: boolean;
  }> = {},
) =>
  gateStep({
    email,
    editing: false,
    needsConfirm: false,
    oldSignIn: false,
    deleting: false,
    ...flags,
  });

describe("gateStep", () => {
  it("asks for an address when there is none", () => {
    expect(at(undefined)).toBe("address");
    expect(at(none)).toBe("address");
  });

  it("waits for the link once one is sent", () => {
    expect(at(waiting)).toBe("sent");
  });

  it("goes back to the field for a different address", () => {
    expect(at(waiting, { editing: true })).toBe("address");
  });

  it("offers Confirm it's you once the server asks for a recent sign-in", () => {
    expect(at(none, { needsConfirm: true })).toBe("confirm");
    expect(at(waiting, { editing: true, needsConfirm: true })).toBe("confirm");
  });

  it("offers Confirm it's you up front when the sign-in is old", () => {
    expect(at(none, { oldSignIn: true })).toBe("confirm");
    expect(at(waiting, { editing: true, oldSignIn: true })).toBe("confirm");
    expect(at(none, { oldSignIn: true, deleting: true })).toBe("delete");
  });

  it("keeps a link already out in view whatever the sign-in's age", () => {
    expect(at(waiting, { oldSignIn: true })).toBe("sent");
  });

  it("shows the delete form over everything else", () => {
    expect(at(none, { deleting: true })).toBe("delete");
    expect(at(waiting, { deleting: true })).toBe("delete");
    expect(at(none, { needsConfirm: true, deleting: true })).toBe("delete");
  });
});

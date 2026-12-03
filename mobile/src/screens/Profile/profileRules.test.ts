import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { InstanceRole, PublicProfileSchema, UserSchema } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { MemberSchema } from "@stoop/gen/stoop/chat/v1/member_pb";
import { SpaceSchema } from "@stoop/gen/stoop/chat/v1/space_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { OFFLINE } from "../../realtime/presence";
import { afterFailure, isServerAdmin, NOTHING_YET, presenceWords, profileFailure, staleAfter } from "./profileRules";

const person = (id: string, me: MessageInitShape<typeof UserSchema>) => ({
  profile: create(PublicProfileSchema, { id }),
  me: create(UserSchema, me),
  token: "t",
});

describe("profileFailure", () => {
  it("tells the sign-in over and nobody there from a server out of reach", () => {
    expect(profileFailure(new ConnectError("", Code.Unauthenticated))).toBe("ended");
    expect(profileFailure(new ConnectError("", Code.NotFound))).toBe("gone");
    expect(profileFailure(new ConnectError("", Code.Unavailable))).toBe("failed");
    expect(profileFailure(new Error("no network"))).toBe("failed");
  });
});

describe("afterFailure", () => {
  const shown = { person: person("ada", { id: "bea" }), failure: null };

  it("keeps a profile already shown when the server can't be reached", () => {
    expect(afterFailure(shown, "failed")).toBe(shown);
    expect(afterFailure(NOTHING_YET, "failed")).toEqual({ person: null, failure: "failed" });
  });

  it("drops it when the sign-in has ended or the person has gone", () => {
    expect(afterFailure(shown, "ended")).toEqual({ person: null, failure: "ended" });
    expect(afterFailure(shown, "gone")).toEqual({ person: null, failure: "gone" });
  });
});

describe("staleAfter", () => {
  const stale = (payload: unknown) => staleAfter(payload as ServerEvent["payload"], "ada", "me");

  it("asks again after a reconnect and when the reader's spaces change", () => {
    for (const kind of ["ready", "spaceJoined", "spaceUpdated", "spaceDeleted"]) {
      expect(stale({ case: kind, value: {} })).toBe(true);
    }
    expect(stale({ case: "memberRemoved", value: { spaceId: "s", userId: "me" } })).toBe(true);
    expect(stale({ case: "memberUpdated", value: { spaceId: "s", userId: "me" } })).toBe(false);
  });

  it("asks again for this person's membership or profile only", () => {
    for (const kind of ["memberJoined", "memberRoleChanged", "memberUpdated", "memberRemoved"]) {
      expect(stale({ case: kind, value: { spaceId: "s", userId: "ada" } })).toBe(true);
      expect(stale({ case: kind, value: { spaceId: "s", userId: "bea" } })).toBe(false);
    }
  });

  it("never asks again for presence", () => {
    expect(stale({ case: "presenceChanged", value: { userId: "ada", online: true } })).toBe(false);
  });
});

describe("isServerAdmin", () => {
  const shared = (instanceAdmin: boolean) => [
    { space: create(SpaceSchema, { id: "s" }), member: create(MemberSchema, { userId: "ada", instanceAdmin }) },
  ];

  it("is told of someone else by a space shared with them", () => {
    const reader = person("ada", { id: "bea", role: InstanceRole.ADMIN });
    expect(isServerAdmin(reader, shared(true))).toBe(true);
    expect(isServerAdmin(reader, shared(false))).toBe(false);
    expect(isServerAdmin(reader, [])).toBe(false);
  });

  it("is the reader's own role on their own profile", () => {
    expect(isServerAdmin(person("ada", { id: "ada", role: InstanceRole.ADMIN }), [])).toBe(true);
    expect(isServerAdmin(person("ada", { id: "ada", role: InstanceRole.MEMBER }), [])).toBe(false);
  });
});

describe("presenceWords", () => {
  it("writes the dot's label as a sentence", () => {
    expect(presenceWords(OFFLINE)).toBe("Offline");
    expect(presenceWords({ online: true, dnd: true, mobile: false })).toBe("Do not disturb");
    expect(presenceWords({ online: true, dnd: false, mobile: true })).toBe("Online on mobile");
  });
});

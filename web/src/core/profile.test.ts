import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { MemberSchema } from "../gen/stoop/chat/v1/member_pb";
import { SpaceSchema } from "../gen/stoop/chat/v1/space_pb";
import { profileEdits, sharedSpaces } from "./profile";

const me = {
  displayName: "Ada",
  username: "ada",
  pronouns: "she/her",
  bio: "",
  showLocalTime: true,
};

describe("profileEdits", () => {
  it("is null when nothing differs, spaces around the names aside", () => {
    expect(
      profileEdits(me, { ...me, displayName: " Ada ", username: "ada " }),
    ).toBeNull();
  });

  it("is null for a stored display name with stray spaces, left as it is", () => {
    const stored = { ...me, displayName: "Ada " };
    expect(profileEdits(stored, stored)).toBeNull();
  });

  it("counts spaces in the pronouns and bio, which go as typed", () => {
    expect(profileEdits(me, { ...me, bio: " " })?.bio).toBe(" ");
    expect(profileEdits(me, { ...me, pronouns: "she/her " })?.pronouns).toBe(
      "she/her ",
    );
  });

  it("counts a display name of only spaces as a change", () => {
    expect(profileEdits(me, { ...me, displayName: "  " })?.displayName).toBe(
      "",
    );
  });

  it("always sends the display name and only the rest that changed", () => {
    expect(profileEdits(me, { ...me, bio: "Reads a lot" })).toEqual({
      displayName: "Ada",
      username: undefined,
      pronouns: undefined,
      bio: "Reads a lot",
      showLocalTime: undefined,
    });
  });

  it("sends the local time switch only when it changed", () => {
    expect(profileEdits(me, { ...me, showLocalTime: false })).toMatchObject({
      displayName: "Ada",
      showLocalTime: false,
    });
    const { showLocalTime: _left, ...withoutSwitch } = me;
    expect(
      profileEdits({ ...me, showLocalTime: false }, withoutSwitch),
    ).toBeNull();
  });

  it("sends an emptied field, which clears it", () => {
    expect(profileEdits(me, { ...me, pronouns: "" })?.pronouns).toBe("");
  });

  it("sends trimmed names", () => {
    expect(
      profileEdits(me, { ...me, displayName: " Ada L ", username: " ada2 " }),
    ).toMatchObject({
      displayName: "Ada L",
      username: "ada2",
    });
  });
});

describe("sharedSpaces", () => {
  const space = (id: string) => create(SpaceSchema, { id, name: id });
  const member = (joined: string) =>
    create(MemberSchema, {
      userId: "ada",
      joinedAt: timestampFromDate(new Date(joined)),
    });

  it("keeps the spaces the person is in, longest-held first", () => {
    const rows = sharedSpaces(
      [space("garden"), space("tools"), space("party")],
      [member("2025-06-02"), null, member("2025-03-14")],
    );
    expect(rows.map((row) => row.space.id)).toEqual(["party", "garden"]);
  });

  it("leaves out a space whose answer has not arrived", () => {
    const rows = sharedSpaces(
      [space("garden"), space("tools")],
      [undefined, member("2025-03-14")],
    );
    expect(rows.map((row) => row.space.id)).toEqual(["tools"]);
  });

  it("is empty when nothing is shared", () => {
    expect(sharedSpaces([space("garden")], [null])).toEqual([]);
    expect(sharedSpaces([], [])).toEqual([]);
  });
});

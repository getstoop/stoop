import { Permission } from "@stoop/gen/stoop/access/v1/access_pb";
import { type Space, SpaceRole } from "@stoop/gen/stoop/chat/v1/space_pb";
import { SpaceCreationPolicy } from "@stoop/gen/stoop/instance/v1/instance_pb";
import { describe, expect, it } from "vitest";
import type { SpaceCreation } from "../../api/spaces";
import { createdSpace, offersCreate } from "./createRules";

const space = (id: string, myRole: SpaceRole) => ({ id, myRole }) as Space;

describe("offersCreate", () => {
  const admin: SpaceCreation = {
    permissions: [Permission.SPACES_CREATE],
    policy: SpaceCreationPolicy.ADMINS,
    spaces: [],
  };

  it("waits until what decides it is known", () => {
    expect(offersCreate(null, "")).toBe(false);
    expect(offersCreate(admin, "")).toBe(true);
  });

  it("gives way to anything in the invite field", () => {
    expect(offersCreate(admin, "https://chat.example.org/join/k3Xq9TzR")).toBe(false);
    expect(offersCreate(admin, " ")).toBe(false);
  });

  it("is for a space's owner or admin only where the server lets them", () => {
    const owner = { permissions: [], spaces: [space("books", SpaceRole.OWNER)] };
    expect(offersCreate({ ...owner, policy: SpaceCreationPolicy.SPACE_ADMINS }, "")).toBe(true);
    expect(offersCreate({ ...owner, policy: SpaceCreationPolicy.ADMINS }, "")).toBe(false);
  });

  it("is not for a plain member", () => {
    const member = { permissions: [], spaces: [space("books", SpaceRole.MEMBER)] };
    expect(offersCreate({ ...member, policy: SpaceCreationPolicy.SPACE_ADMINS }, "")).toBe(false);
  });
});

describe("createdSpace", () => {
  const books = space("books", SpaceRole.OWNER);

  it("is the owned space that wasn't there before", () => {
    expect(createdSpace([books], [books, space("garden", SpaceRole.OWNER)])).toBe("garden");
    expect(createdSpace([], [books])).toBe("books");
  });

  it("is none when the list is as it was", () => {
    expect(createdSpace([books], [books])).toBeUndefined();
  });

  it("passes over a space joined meanwhile", () => {
    const joined = [space("garden", SpaceRole.MEMBER), space("chess", SpaceRole.ADMIN)];
    expect(createdSpace([books], [books, ...joined])).toBeUndefined();
    expect(createdSpace([books], [books, ...joined, space("films", SpaceRole.OWNER)])).toBe("films");
  });
});

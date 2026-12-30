import { describe, expect, it } from "vitest";
import { inviteCaution } from "./inviteCaution";

describe("inviteCaution", () => {
  it("says nothing of an invite that ends both ways", () => {
    expect(inviteCaution({ unlimited: false, never: false })).toBeNull();
  });

  it("says each way an invite is open-ended, and both", () => {
    const unlimited = inviteCaution({ unlimited: true, never: false });
    const never = inviteCaution({ unlimited: false, never: true });
    const both = inviteCaution({ unlimited: true, never: true });
    expect(unlimited).toContain("Any number of people");
    expect(never).toContain("never expires");
    expect(both).toContain("never expires and any number of people");
    expect(new Set([unlimited, never, both]).size).toBe(3);
  });
});

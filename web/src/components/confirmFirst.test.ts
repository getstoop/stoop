import { describe, expect, it } from "vitest";
import { confirmFirst } from "./confirmFirst";

describe("confirmFirst", () => {
  it("greys the item and says why while the sign-in is too old", () => {
    expect(confirmFirst(false)).toEqual({
      disabled: true,
      hint: "Confirm first",
    });
  });

  it("leaves the item be with a recent sign-in, or before it is known", () => {
    expect(confirmFirst(true)).toEqual({});
    expect(confirmFirst(undefined)).toEqual({});
  });
});

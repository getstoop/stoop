import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { addressTaken } from "./emailTaken";

describe("addressTaken", () => {
  const refused = (code: Code, marker?: string) =>
    new ConnectError(
      "This address is already in use by another account.",
      code,
      marker ? new Headers({ "Stoop-Email": marker }) : undefined,
    );

  it("is the server's marked refusal", () => {
    expect(addressTaken(refused(Code.AlreadyExists, "taken"))).toBe(true);
  });

  it("is nothing else", () => {
    expect(addressTaken(refused(Code.AlreadyExists))).toBe(false);
    expect(addressTaken(refused(Code.AlreadyExists, "required"))).toBe(false);
    expect(addressTaken(refused(Code.FailedPrecondition, "taken"))).toBe(false);
    expect(
      addressTaken(
        new Error("This address is already in use by another account."),
      ),
    ).toBe(false);
  });
});

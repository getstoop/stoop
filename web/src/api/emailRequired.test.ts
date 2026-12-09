import { Code, ConnectError } from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import {
  emailRequiredRefusal,
  needsEmail,
  watchEmailRequired,
} from "./emailRequired";

describe("needsEmail", () => {
  const refused = (code: Code, marker?: string) =>
    new ConnectError(
      "Add an email address to carry on.",
      code,
      marker ? new Headers({ "Stoop-Email": marker }) : undefined,
    );

  it("is the server's marked refusal", () => {
    expect(needsEmail(refused(Code.FailedPrecondition, "required"))).toBe(true);
  });

  it("is nothing else", () => {
    expect(needsEmail(refused(Code.FailedPrecondition))).toBe(false);
    expect(needsEmail(refused(Code.PermissionDenied, "required"))).toBe(false);
    expect(
      needsEmail(
        new ConnectError(
          "sign in again first",
          Code.FailedPrecondition,
          new Headers({ "Stoop-Confirm": "required" }),
        ),
      ),
    ).toBe(false);
    expect(needsEmail(new Error("Add an email address"))).toBe(false);
  });
});

describe("emailRequiredRefusal", () => {
  it("asks GetMe again while a client is watching, and not after", () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const stop = watchEmailRequired(queryClient);
    emailRequiredRefusal();
    expect(invalidate).toHaveBeenCalledWith(
      { queryKey: ["me"] },
      { cancelRefetch: false },
    );
    stop();
    invalidate.mockClear();
    emailRequiredRefusal();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("leaves a newer watcher in place when an older one stops", () => {
    const older = new QueryClient();
    const newer = new QueryClient();
    const invalidate = vi.spyOn(newer, "invalidateQueries");
    const stopOlder = watchEmailRequired(older);
    const stopNewer = watchEmailRequired(newer);
    stopOlder();
    emailRequiredRefusal();
    expect(invalidate).toHaveBeenCalledTimes(1);
    stopNewer();
  });
});

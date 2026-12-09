import { Code, ConnectError } from "@connectrpc/connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chatClient } from "./clients";
import { heldForEmail, noteRefusal, onEmailHeld } from "./emailHeld";

const ORIGIN = "https://stoop.example";

const refusal = (headers?: Record<string, string>, code = Code.FailedPrecondition) =>
  new ConnectError("Add an email address to carry on.", code, headers ? new Headers(headers) : undefined);

describe("heldForEmail", () => {
  it("is the server's email refusal, and nothing else", () => {
    expect(heldForEmail(refusal({ "Stoop-Email": "required" }))).toBe(true);
    expect(heldForEmail(refusal())).toBe(false);
    expect(heldForEmail(refusal({ "Stoop-Confirm": "required" }))).toBe(false);
    expect(heldForEmail(refusal({ "Stoop-Email": "required" }, Code.PermissionDenied))).toBe(false);
    expect(heldForEmail(new Error("boom"))).toBe(false);
  });
});

describe("onEmailHeld", () => {
  it("tells only the listeners of the origin that refused, until they stop", () => {
    const here = vi.fn();
    const elsewhere = vi.fn();
    const stop = onEmailHeld(ORIGIN, here);
    const stopElsewhere = onEmailHeld("https://other.example", elsewhere);
    noteRefusal(ORIGIN, refusal({ "Stoop-Email": "required" }));
    noteRefusal(ORIGIN, refusal());
    expect(here).toHaveBeenCalledTimes(1);
    expect(elsewhere).not.toHaveBeenCalled();
    stop();
    noteRefusal(ORIGIN, refusal({ "Stoop-Email": "required" }));
    expect(here).toHaveBeenCalledTimes(1);
    stopElsewhere();
  });
});

describe("a signed-in client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports the server's email refusal, and still fails the call", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(JSON.stringify({ code: "failed_precondition", message: "Add an email address to carry on." }), {
          status: 400,
          headers: { "content-type": "application/json", "Stoop-Email": "required" },
        }),
    );
    const held = vi.fn();
    const stop = onEmailHeld(ORIGIN, held);
    await expect(chatClient(ORIGIN, "session").listSpaces({})).rejects.toThrow("Add an email address");
    expect(held).toHaveBeenCalledTimes(1);
    stop();
  });
});

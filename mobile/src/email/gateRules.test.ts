import { describe, expect, it } from "vitest";
import { emailGateFor, emailGateShown, forgetPassed, gateAfterAsking, hasPassed, heldGate, markPassed } from "./gateRules";

const ready = (emailRequired: boolean, pendingAddress = "") => ({
  state: "ready" as const,
  emailRequired,
  email: { pendingAddress },
});

describe("emailGateFor", () => {
  it("opens for an account the server doesn't hold", () => {
    expect(emailGateFor(ready(false))).toEqual({ state: "open" });
    // The field alone decides, whatever addresses come with it.
    expect(emailGateFor(ready(false, "ada@example.com"))).toEqual({ state: "open" });
  });

  it("asks a held account for an address", () => {
    expect(emailGateFor(ready(true))).toEqual({ state: "add" });
    expect(emailGateFor({ state: "ready", emailRequired: true })).toEqual({ state: "add" });
  });

  it("waits on the link for a held account with an address pending", () => {
    expect(emailGateFor(ready(true, "ada@example.com"))).toEqual({ state: "sent", address: "ada@example.com" });
  });

  it("shows no gate without an answer", () => {
    expect(emailGateFor({ state: "ended" })).toEqual({ state: "unchecked" });
    expect(emailGateFor({ state: "failed" })).toEqual({ state: "unchecked" });
  });
});

describe("heldGate", () => {
  it("follows the pending address", () => {
    expect(heldGate({ pendingAddress: "ada@example.com" })).toEqual({ state: "sent", address: "ada@example.com" });
    expect(heldGate({ pendingAddress: "" })).toEqual({ state: "add" });
    expect(heldGate(undefined)).toEqual({ state: "add" });
  });
});

describe("gateAfterAsking", () => {
  const sent = { state: "sent" as const, address: "ada@example.com" };

  it("keeps the step up when the server can't be reached", () => {
    expect(gateAfterAsking(sent, { state: "failed" })).toEqual(sent);
    expect(gateAfterAsking({ state: "add" }, { state: "failed" })).toEqual({ state: "add" });
  });

  it("lets the person in once the address is confirmed", () => {
    expect(gateAfterAsking(sent, ready(false))).toEqual({ state: "open" });
  });

  it("gives way when the sign-in has ended: the screens say so", () => {
    expect(gateAfterAsking(sent, { state: "ended" })).toEqual({ state: "unchecked" });
  });

  it("reads an answer plainly when no step is up", () => {
    expect(gateAfterAsking({ state: "loading" }, { state: "failed" })).toEqual({ state: "unchecked" });
    expect(gateAfterAsking({ state: "open" }, ready(true))).toEqual({ state: "add" });
  });
});

describe("emailGateShown", () => {
  it("is the step only for a held account", () => {
    expect(emailGateShown({ state: "add" })).toBe(true);
    expect(emailGateShown({ state: "sent", address: "a@b.c" })).toBe(true);
    expect(emailGateShown({ state: "loading" })).toBe(false);
    expect(emailGateShown({ state: "open" })).toBe(false);
    expect(emailGateShown({ state: "unchecked" })).toBe(false);
  });
});

describe("passed sessions", () => {
  it("remembers a session until a refusal forgets it", () => {
    expect(hasPassed("aaaaaa/1")).toBe(false);
    markPassed("aaaaaa/1");
    expect(hasPassed("aaaaaa/1")).toBe(true);
    expect(hasPassed("aaaaaa/2")).toBe(false);
    forgetPassed("aaaaaa/1");
    expect(hasPassed("aaaaaa/1")).toBe(false);
  });
});

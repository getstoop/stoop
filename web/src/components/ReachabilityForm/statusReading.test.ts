import { describe, expect, it } from "vitest";
import { READING_TONE, tailscaleReading, tunnelReading } from "./statusReading";

describe("tunnelReading", () => {
  it("reads off when the tunnel is switched off", () => {
    expect(tunnelReading({ enabled: false, state: "stopped" })).toBe("off");
  });
  it("has no reading when cloudflared is missing", () => {
    expect(tunnelReading({ enabled: false, state: "missing" })).toBeNull();
    expect(tunnelReading({ enabled: true, state: "missing" })).toBeNull();
  });
  it("follows the connector while it is wanted", () => {
    expect(tunnelReading({ enabled: true, state: "starting" })).toBe(
      "starting",
    );
    expect(tunnelReading({ enabled: true, state: "running" })).toBe("running");
    expect(tunnelReading({ enabled: true, state: "error" })).toBe("error");
  });
  it("has no reading for a wanted tunnel that reports stopped", () => {
    expect(tunnelReading({ enabled: true, state: "stopped" })).toBeNull();
  });
});

describe("tailscaleReading", () => {
  const node = { enabled: true, state: "starting", error: "" };
  it("reads off when the node is not wanted", () => {
    expect(tailscaleReading({ ...node, enabled: false })).toBe("off");
  });
  it("follows the node while it is wanted", () => {
    expect(tailscaleReading(node)).toBe("starting");
    expect(tailscaleReading({ ...node, state: "needs_login" })).toBe(
      "needs_login",
    );
    expect(tailscaleReading({ ...node, state: "running" })).toBe("running");
  });
  it("reads as not connected when a wanted node has an error, in any state but needs_login", () => {
    expect(tailscaleReading({ ...node, error: "no certs" })).toBe("error");
    expect(
      tailscaleReading({ ...node, state: "error", error: "no certs" }),
    ).toBe("error");
    expect(
      tailscaleReading({ ...node, state: "running", error: "no certs" }),
    ).toBe("error");
    expect(
      tailscaleReading({ ...node, state: "stopped", error: "no certs" }),
    ).toBe("error");
  });
  it("still asks for authorisation when a stale error is set", () => {
    expect(
      tailscaleReading({ ...node, state: "needs_login", error: "old" }),
    ).toBe("needs_login");
  });
  it("ignores an error on a node that is not wanted", () => {
    expect(tailscaleReading({ ...node, enabled: false, error: "old" })).toBe(
      "off",
    );
  });
  it("reads a wanted node that reports stopped as joining", () => {
    expect(tailscaleReading({ ...node, state: "stopped" })).toBe("starting");
  });
  it("has no reading for a wanted node in an error state with no error", () => {
    expect(tailscaleReading({ ...node, state: "error" })).toBeNull();
  });
});

describe("READING_TONE", () => {
  it("gives each reading its dot", () => {
    expect(READING_TONE).toEqual({
      off: "muted",
      starting: "warn",
      needs_login: "warn",
      running: "ok",
      error: "danger",
    });
  });
});

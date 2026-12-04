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
  it("reads as an error whenever there is one, even while retrying", () => {
    expect(tailscaleReading({ ...node, error: "no certs" })).toBe("error");
    expect(
      tailscaleReading({ ...node, state: "error", error: "no certs" }),
    ).toBe("error");
  });
  it("has no reading for a wanted node that reports stopped", () => {
    expect(tailscaleReading({ ...node, state: "stopped" })).toBeNull();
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

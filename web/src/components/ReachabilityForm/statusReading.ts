import type { StatusTone } from "../StatusLine";

// Which one-line reading a connector's status gets. The notes under the
// line (a login link, the error's text, the fix) keep their own
// conditions; this only picks the line.
export type Reading = "off" | "starting" | "needs_login" | "running" | "error";

export const READING_TONE: Record<Reading, StatusTone> = {
  off: "muted",
  starting: "warn",
  needs_login: "warn",
  running: "ok",
  error: "danger",
};

// A tunnel has nobody to wait for.
export type TunnelReading = Exclude<Reading, "needs_login">;

// The Cloudflare Tunnel connector. "missing" (no cloudflared) has no
// reading: the section says so beside its switch instead.
export function tunnelReading(status: {
  enabled: boolean;
  state: string;
}): TunnelReading | null {
  if (status.state === "running") return "running";
  if (!status.enabled) return status.state === "missing" ? null : "off";
  if (status.state === "starting") return "starting";
  if (status.state === "error") return "error";
  return null;
}

// The Tailscale node. A wanted node that is down reports "starting" with
// the reason in `error`; that reads as not connected, since the reason is
// what an admin needs to act on.
export function tailscaleReading(status: {
  enabled: boolean;
  state: string;
  error: string;
}): Reading | null {
  if (status.state === "running") return "running";
  if (!status.enabled) return "off";
  if (status.error) return "error";
  if (status.state === "needs_login") return "needs_login";
  if (status.state === "starting") return "starting";
  return null;
}

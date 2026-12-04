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

// The Tailscale node. A node waiting to be authorised says so first: the
// link under the line is what to do next. Otherwise a wanted node with an
// error is not connected, whatever its state: a node that joined but has
// no certificate (or no Funnel attribute) reports "running" with the
// reason in `error` while nothing is served at its address. A wanted node
// reporting "stopped" is tsnet still coming up, so it reads as joining.
export function tailscaleReading(status: {
  enabled: boolean;
  state: string;
  error: string;
}): Reading | null {
  if (status.enabled && status.state === "needs_login") return "needs_login";
  if (status.enabled && status.error) return "error";
  if (status.state === "running") return "running";
  if (!status.enabled) return "off";
  if (status.state === "starting" || status.state === "stopped") {
    return "starting";
  }
  return null;
}

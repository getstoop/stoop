import type { CloudflareTunnelStatus } from "../../gen/stoop/instance/v1/reachability_pb";
import { StatusLine } from "../StatusLine";
import {
  READING_TONE,
  type TunnelReading,
  tunnelReading,
} from "./statusReading";

const WORDS: Record<TunnelReading, string> = {
  off: "Not running",
  starting: "Connecting to Cloudflare…",
  running: "Running",
  error: "Not connected",
};

// What the connector is doing right now, as the server reports it.
export function CloudflareTunnelStatusBlock({
  status,
}: {
  status: CloudflareTunnelStatus;
}) {
  const reading = tunnelReading(status);
  return (
    <div className="reach-tunnel-status" data-state={status.state}>
      {reading && (
        <StatusLine tone={READING_TONE[reading]}>{WORDS[reading]}</StatusLine>
      )}
      {status.enabled && status.state === "error" && (
        <>
          <p className="error" role="alert">
            {status.error}
          </p>
          <p className="hint">
            Retrying. If it persists, copy the token again from Cloudflare.
          </p>
        </>
      )}
    </div>
  );
}

import { samePlayback } from "./studioMedia";

type Client = {
  capabilities?: string[];
  version: string;
  state: Record<string, unknown>;
};

export function acceptsConcurrentActions(app: Client) {
  const round = app.state.__stoopRound;
  return (
    app.capabilities?.some((c) => c === "media" || c === "github") === true ||
    Number.isSafeInteger(round) ||
    (typeof round === "string" && round.length > 0)
  );
}

// Only for an explicitly rejected write. Apps collect simultaneous actions
// under one round ID and advance it when resolving or cancelling the round.
export function canRetryDispatch(before: Client, after?: Client) {
  if (!after || before.version !== after.version) return false;
  if (before.state.__stoopRound !== after.state.__stoopRound) return false;
  if (before.capabilities?.includes("media"))
    return samePlayback(before, after);
  return acceptsConcurrentActions(before);
}

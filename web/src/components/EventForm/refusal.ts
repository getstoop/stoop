import { Code, ConnectError } from "@connectrpc/connect";

// The server's words as a sentence: a capital first, a full stop last.
export function sentence(said: string): string {
  const trimmed = said.trim();
  if (!trimmed) return "";
  const capital = trimmed[0].toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

// What a refusal that names no field says above the actions: the
// server's own words for a rule it holds (an announcement channel, a
// full channel), and "try again" for anything that may pass on a second
// try.
export function refusal(err: unknown, lead: string): string {
  if (!(err instanceof ConnectError) || !SAID_BY_SERVER.has(err.code)) {
    return `${lead}. Try again.`;
  }
  const said = sentence(err.rawMessage);
  return said ? `${lead}. ${said}` : `${lead}. Try again.`;
}

const SAID_BY_SERVER = new Set([
  Code.InvalidArgument,
  Code.PermissionDenied,
  Code.FailedPrecondition,
  Code.NotFound,
  Code.ResourceExhausted,
]);

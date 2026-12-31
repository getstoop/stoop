import { errorText, saidByServer, unreached } from "../../api/errors";

export const NOT_SENT = "Couldn't send. Check your connection and try again.";
export const NOT_SAVED = "Couldn't save. Check your connection and try again.";

// What the composer says under a message that didn't send: the server's
// own words when it answered no, and one line of the app's when no
// answer came, where the only words are the transport's.
export function sendFailure(err: unknown): string {
  return failure(err, NOT_SENT);
}

// The same for an edit that didn't save.
export function saveFailure(err: unknown): string {
  return failure(err, NOT_SAVED);
}

function failure(err: unknown, unanswered: string): string {
  return unreached(err) && !saidByServer(err) ? unanswered : errorText(err);
}

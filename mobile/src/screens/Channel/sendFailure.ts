import { errorText, saidByServer, unreached } from "../../api/errors";

export const NOT_SENT = "Couldn't send. Check your connection and try again.";

// What the composer says under a message that didn't send: the server's
// own words when it answered no, and one line of the app's when no
// answer came, where the only words are the transport's.
export function sendFailure(err: unknown): string {
  return unreached(err) && !saidByServer(err) ? NOT_SENT : errorText(err);
}

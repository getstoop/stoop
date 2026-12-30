import { unreachedText } from "../../../api/accountEmail";
import { errorText, unreached } from "../../../api/errors";
import { sentence, stopped } from "../../../api/invites";

// What the New invite sheet adds to the form's rules, which are web's
// (core/inviteForm).

// Nine digits always fit the request's int32.
export const MAX_USES_DIGITS = 9;

// What a refused invite says: the server's own words, as a sentence.
export function inviteRefusal(err: unknown, server: { origin: string }): string {
  return unreached(err) ? unreachedText(server) : stopped(sentence(errorText(err)));
}

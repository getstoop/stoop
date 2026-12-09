import { Code, ConnectError } from "@connectrpc/connect";
import type { MyEmail, User } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { authClient } from "./clients";
import { type SavedServer, sessionToken } from "./servers";

// The signed-in account on a server, as the You tab shows it.

const TIMEOUT_MS = 10000;

export async function loadMe(origin: string, token: string): Promise<User | undefined> {
  const { user } = await authClient(origin, token).getMe({}, { timeoutMs: TIMEOUT_MS });
  return user;
}

// What the server itself says of a session: over (Unauthenticated, in a
// Connect error with a message of its own), held for an email address
// (GetMe's email_required), or neither. An unreachable server, a 5xx or a
// timeout says nothing about the session, and neither does a 401 from
// something in front of the server, which Connect also reads as
// Unauthenticated, with the message "HTTP 401", or none from JSON of another
// shape.
export type Standing = "over" | "held" | "unsaid";

export async function sessionStanding(origin: string, token: string): Promise<Standing> {
  try {
    const { emailRequired } = await authClient(origin, token).getMe({}, { timeoutMs: TIMEOUT_MS });
    return emailRequired ? "held" : "unsaid";
  } catch (err) {
    const over =
      err instanceof ConnectError &&
      err.code === Code.Unauthenticated &&
      err.rawMessage !== "" &&
      !/^HTTP \d+$/.test(err.rawMessage);
    return over ? "over" : "unsaid";
  }
}

// Numbers each question asked for a gate, in the order asked, so the
// email step (src/email/gateRules.ts answerWins) keeps the newest answer.
let questions = 0;
export function nextQuestion(): number {
  questions += 1;
  return questions;
}

// An answer with the number of the question it answers.
export type Stamped = { answer: SignedInMe; at: number };

export type SignedInMe =
  // emailRequired and email are for the email step (src/email).
  | { state: "ready"; token: string; user: User; emailRequired: boolean; email?: MyEmail }
  // As the Spaces tab: only the server saying the session is over counts
  // as signed out.
  | { state: "ended" }
  | { state: "failed" };

// Who is signed in to this server, with the token that asked, for a screen
// that shows the account or the way back in.
export async function loadSignedInMe(server: SavedServer): Promise<SignedInMe> {
  const token = await sessionToken(server.id).catch(() => null);
  if (!token) return { state: "ended" };
  try {
    const { user, emailRequired, email } = await authClient(server.origin, token).getMe(
      {},
      { timeoutMs: TIMEOUT_MS },
    );
    return user ? { state: "ready", token, user, emailRequired, email } : { state: "ended" };
  } catch (err) {
    return err instanceof ConnectError && err.code === Code.Unauthenticated ? { state: "ended" } : { state: "failed" };
  }
}

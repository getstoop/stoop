import { Code, ConnectError } from "@connectrpc/connect";
import type { InvitePreview } from "@stoop/gen/stoop/chat/v1/invite_pb";
import { PasswordSignIn, RegistrationPolicy } from "@stoop/gen/stoop/instance/v1/instance_pb";
import { chatClient, instanceClient } from "./clients";
import { normalizeServerUrl, type Probe, probeServer } from "./probe";

// Invite links, as web's inviteLink() writes them: <origin>/join/<code>,
// sometimes with a ?space= hint nobody here reads. The link carries the
// server as well as the code, so pasting it is all a phone needs; a bare
// code says nothing about which server it is for.

export type InviteLink = { origin: string; code: string };

// Long enough for a slow server, short enough that one which stops
// answering ends in an error rather than a screen left waiting.
const TIMEOUT_MS = 10000;

// A made invite's link does not wait this long on the public address.
const PUBLIC_TIMEOUT_MS = 5000;

export type InviteCheck =
  | {
      kind: "found";
      origin: string;
      code: string;
      serverName: string;
      // The server's icon and description, "" when it has none, to keep
      // with the server when an account is made here (api/identity).
      serverIconFileId: string;
      serverDescription: string;
      preview: InvitePreview;
      // Whether the server takes a new password account here; when it
      // doesn't, the invite is for someone already on the server.
      canCreate: boolean;
    }
  // Unknown, revoked, expired or used up, in the server's words.
  | { kind: "gone"; message: string }
  | { kind: "failed"; message: string }
  // The server itself was the trouble: Add a server's own findings.
  | { kind: "server"; probe: Exclude<Probe, { kind: "found" }> };

// Whatever was pasted, as a server and a code, or null when it is not an
// invite link. https:// is assumed when no scheme was given.
export function parseInviteLink(input: string): InviteLink | null {
  const text = input.trim();
  const origin = normalizeServerUrl(text);
  if (!origin) return null;
  const withScheme = /^[a-z]+:\/\//i.test(text) ? text : `https://${text}`;
  const match = /^\/join\/([^/]+)\/?$/.exec(new URL(withScheme).pathname);
  if (!match) return null;
  try {
    return { origin, code: decodeURIComponent(match[1]) };
  } catch {
    // A stray % in the code: not a link the server wrote.
    return null;
  }
}

// Said when an account was made but its invite had stopped working by
// then: the account is kept, the space not joined.
export const INVITE_STOPPED =
  "The invite stopped working before your account was made. Ask whoever invited you for a fresh link.";

// What an Invite code field holds, as the code alone: a pasted link
// gives its code, whichever server it names, and anything else is the
// code as typed.
export function inviteCodeOf(input: string): string {
  return parseInviteLink(input)?.code ?? input.trim();
}

// Asks the server whether it is one this app can use, then what the
// invite is for and whether it takes new accounts. Neither call needs a
// session.
export async function checkInvite(link: InviteLink, signal: AbortSignal): Promise<InviteCheck> {
  const probe = await probeServer(link.origin, signal);
  if (probe.kind !== "found") return { kind: "server", probe };
  try {
    const [res, canCreate] = await Promise.all([
      chatClient(link.origin).lookupInvite({ code: link.code }, { signal, timeoutMs: TIMEOUT_MS }),
      takesNewAccounts(link.origin, signal),
    ]);
    if (!res.preview) return { kind: "failed", message: "The server didn't describe the invite." };
    return {
      kind: "found",
      ...link,
      serverName: probe.name,
      serverIconFileId: probe.iconFileId,
      serverDescription: probe.description,
      preview: res.preview,
      canCreate,
    };
  } catch (err) {
    const message = err instanceof ConnectError ? err.rawMessage : String(err);
    return inviteGone(err) ? { kind: "gone", message } : { kind: "failed", message };
  }
}

// Makes an invite to a space and answers its code. No expiry or no cap
// on its uses is undefined, as on the wire.
export async function createInvite(
  origin: string,
  token: string,
  invite: { spaceId: string; label: string; expiresIn?: { seconds: bigint }; maxUses?: number },
): Promise<string> {
  const res = await chatClient(origin, token).createInvite(invite, { timeoutMs: TIMEOUT_MS });
  if (!res.invite) throw new Error("The server didn't describe the invite.");
  return res.invite.code;
}

// The address an invite's link is made on: the server's public one when
// it has one (GetInstanceStatus publicUrl), as web's is, so an invite made
// by a phone that reaches its server at a LAN address can be followed from
// outside it; else, or with no answer in time, the address the phone has.
export async function inviteOrigin(origin: string): Promise<string> {
  try {
    const status = await instanceClient(origin).getInstanceStatus({}, { timeoutMs: PUBLIC_TIMEOUT_MS });
    return status.publicUrl || origin;
  } catch {
    return origin;
  }
}

// Joins the invite's space as an account already signed in.
export async function joinWithInvite(origin: string, token: string, code: string): Promise<void> {
  await chatClient(origin, token).joinSpace({ code }, { timeoutMs: TIMEOUT_MS });
}

// What an invite is for, asked by an account already signed in to its
// server (Add a space): the lookup alone, the server being one the app
// is already using. The lookup is open to anyone, so it says nothing
// about the session: one that has ended is found out by the join.
export type InviteFinding =
  | { kind: "found"; preview: InvitePreview }
  // Unknown, revoked, expired or used up, in the server's words.
  | { kind: "gone"; message: string }
  | { kind: "failed"; message: string };

export async function findInvite(
  origin: string,
  token: string,
  code: string,
  signal: AbortSignal,
): Promise<InviteFinding> {
  try {
    const res = await chatClient(origin, token).lookupInvite({ code }, { signal, timeoutMs: TIMEOUT_MS });
    if (!res.preview) return { kind: "failed", message: "The server didn't describe the invite." };
    return { kind: "found", preview: res.preview };
  } catch (err) {
    const message = err instanceof ConnectError ? err.rawMessage : String(err);
    return inviteGone(err) ? { kind: "gone", message } : { kind: "failed", message };
  }
}

// How a join from Add a space went: the space joined (or already in:
// the server answers the same), the server's refusal in its own words
// (removed from the space, an invite that ran out since it was looked
// up), the server not reached, or the session over.
export type JoinOutcome =
  | { kind: "joined"; spaceId: string }
  | { kind: "refused"; message: string }
  | { kind: "unreachable" }
  | { kind: "ended" };

export async function joinSpace(origin: string, token: string, code: string): Promise<JoinOutcome> {
  try {
    const res = await chatClient(origin, token).joinSpace({ code }, { timeoutMs: TIMEOUT_MS });
    if (!res.space) return { kind: "refused", message: "The server didn't say which space was joined." };
    return { kind: "joined", spaceId: res.space.id };
  } catch (err) {
    return joinFailure(err);
  }
}

// A refusal is the server answering no; anything else (no answer in
// time, no network, a server that fell over) is it not being reached.
export function joinFailure(err: unknown): Exclude<JoinOutcome, { kind: "joined" }> {
  if (!(err instanceof ConnectError)) return { kind: "unreachable" };
  if (err.code === Code.Unauthenticated) return { kind: "ended" };
  if (REFUSALS.has(err.code)) return { kind: "refused", message: err.rawMessage };
  return { kind: "unreachable" };
}

const REFUSALS = new Set([
  Code.NotFound,
  Code.FailedPrecondition,
  Code.ResourceExhausted,
  Code.PermissionDenied,
  Code.InvalidArgument,
  Code.AlreadyExists,
]);

// The server's messages are lower case with no stop ("this invite has
// expired"); on their own they read as a sentence, and `stopped` ends
// one that is a card's body rather than its heading.
export function sentence(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1);
}

export function stopped(message: string): string {
  return /[.!?…]$/.test(message.trim()) ? message.trim() : `${message.trim()}.`;
}

// As the server's own check: an invite admits a new account unless
// registration is closed, and the account is a password one only where
// password sign-in is open to everyone. When the status can't be read,
// the form shows and Register says what is wrong.
async function takesNewAccounts(origin: string, signal: AbortSignal): Promise<boolean> {
  try {
    const s = await instanceClient(origin).getInstanceStatus({}, { signal, timeoutMs: TIMEOUT_MS });
    return (
      s.registrationPolicy !== RegistrationPolicy.CLOSED &&
      s.passwordSignIn === PasswordSignIn.EVERYONE
    );
  } catch {
    return true;
  }
}

// As web's inviteGone: the invite itself is dead, rather than a reason
// worth trying again.
function inviteGone(err: unknown): boolean {
  return (
    err instanceof ConnectError &&
    (err.code === Code.NotFound ||
      err.code === Code.FailedPrecondition ||
      err.code === Code.ResourceExhausted)
  );
}

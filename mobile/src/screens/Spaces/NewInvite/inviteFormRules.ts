import { sentence, stopped } from "../../../api/invites";
import { unreachedText } from "../../../api/accountEmail";
import { errorText, unreached } from "../../../api/errors";

// The New invite sheet's rules, web's (NewInviteModal).

// Expiry presets, in seconds. 0 = never.
export const EXPIRY_OPTIONS: { label: string; seconds: number }[] = [
  { label: "1 hour", seconds: 60 * 60 },
  { label: "1 day", seconds: 24 * 60 * 60 },
  { label: "7 days", seconds: 7 * 24 * 60 * 60 },
  { label: "30 days", seconds: 30 * 24 * 60 * 60 },
  { label: "Never", seconds: 0 },
];

// The server's cap on a label (internal/chat/invites.go).
export const MAX_INVITE_LABEL = 60;

// Nine digits always fit the request's int32.
export const MAX_USES_DIGITS = 9;

export type InviteForm = { label: string; expiry: number; maxUses: string };

export const NEW_INVITE: InviteForm = { label: "", expiry: 7 * 24 * 60 * 60, maxUses: "" };

export type InviteSettings = { label: string; expiresIn?: { seconds: bigint }; maxUses?: number };

// What to ask the server for, or null when Max uses is neither blank nor
// a whole number of at least 1.
export function inviteSettings(form: InviteForm): InviteSettings | null {
  const maxUses = form.maxUses.trim() === "" ? undefined : Number(form.maxUses);
  if (maxUses !== undefined && (!Number.isInteger(maxUses) || maxUses < 1)) return null;
  return {
    label: form.label.trim(),
    expiresIn: form.expiry > 0 ? { seconds: BigInt(form.expiry) } : undefined,
    maxUses,
  };
}

// What a refused invite says: the server's own words, as a sentence.
export function inviteRefusal(err: unknown, server: { origin: string }): string {
  return unreached(err) ? unreachedText(server) : stopped(sentence(errorText(err)));
}

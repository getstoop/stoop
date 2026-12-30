// The New invite form's choices, defaults, rules and standing words, one
// copy for web's dialog (NewInviteModal) and the phone's sheet
// (Spaces/NewInvite).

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

// `maxUses` is as typed, and is kept while `unlimited` is ticked, for when
// it is unticked.
export type InviteForm = {
  label: string;
  expiry: number;
  maxUses: string;
  unlimited: boolean;
};

// Seven days, and an invite for one person unless more is chosen.
export const NEW_INVITE: InviteForm = {
  label: "",
  expiry: 7 * 24 * 60 * 60,
  maxUses: "1",
  unlimited: false,
};

export type InviteSettings = {
  label: string;
  expiresIn?: { seconds: bigint };
  maxUses?: number;
};

// What to ask the server for, or null when the uses are limited and Max
// uses is not a whole number of at least 1. No expiry and no cap are
// undefined, as on the wire.
export function inviteSettings(form: InviteForm): InviteSettings | null {
  const maxUses = form.unlimited ? undefined : Number(form.maxUses);
  if (maxUses !== undefined && (!Number.isInteger(maxUses) || maxUses < 1))
    return null;
  return {
    label: form.label.trim(),
    expiresIn: form.expiry > 0 ? { seconds: BigInt(form.expiry) } : undefined,
    maxUses,
  };
}

// Said under Max uses when inviteSettings refuses it.
export const USES_REFUSAL = "A whole number of at least 1.";

export const LABEL_PLACEHOLDER = "What is it for? e.g. Tuesday book club";

export const LABEL_HINT =
  "Only people who see the invites list see it. It helps you tell invites apart later.";

// The form's standing note, under its fields.
export function inviteHint(spaceName: string): string {
  return `Anyone with the link joins ${spaceName} as a member. A one-use invite that expires in a day is the safest way to let one person in.`;
}

// What the form says about an invite that is open-ended: one with no limit
// on its uses, one that never expires, or both. null for an invite that
// ends on its own both ways.
export function inviteCaution(form: InviteForm): string | null {
  const never = form.expiry === 0;
  if (form.unlimited && never)
    return "This link never expires and any number of people can join with it. It works until the invite is revoked.";
  if (form.unlimited)
    return "Any number of people can join with this link until it expires.";
  if (never)
    return "This link never expires. It works until its uses run out or the invite is revoked.";
  return null;
}

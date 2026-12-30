// What the New invite form says, on web and on the phone, about an invite
// that is open-ended: one with no limit on its uses, one that never
// expires, or both. null for an invite that ends on its own both ways.
export function inviteCaution(open: {
  unlimited: boolean;
  never: boolean;
}): string | null {
  if (open.unlimited && open.never)
    return "This link never expires and any number of people can join with it. It works until the invite is revoked.";
  if (open.unlimited)
    return "Any number of people can join with this link until it expires.";
  if (open.never)
    return "This link never expires. It works until its uses run out or the invite is revoked.";
  return null;
}

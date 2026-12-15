// When someone last used the app, worded roughly from the reader's own
// calendar days, to follow "Active" on a profile ("Active 3 days ago") or
// stand alone in a table cell, capitalised. The time is
// PublicProfile.last_active_at or InstanceUser.last_active_at.
export function lastActivePhrase(at: Date, now: Date = new Date()): string {
  const days = Math.round((dayNumber(now) - dayNumber(at)) / DAY_MS);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 30) return ago(Math.floor(days / 7), "week");
  if (days < 365) return ago(Math.max(1, Math.floor(days / 30)), "month");
  return "over a year ago";
}

const DAY_MS = 86_400_000;

// A calendar date as milliseconds at its UTC midnight, so two of them
// subtract without a daylight-saving hour getting in the way.
function dayNumber(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function ago(amount: number, unit: string): string {
  return `${amount} ${unit}${amount === 1 ? "" : "s"} ago`;
}

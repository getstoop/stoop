// How long someone has been on the server, in the words a profile page
// uses: the two largest units that say something. Years and months past a
// year ("1 year, 8 months"), months and days under it, days under a
// month, and "Joined today" on the first day. Counted on the calendar in
// the reader's own time zone, so a month is a month whatever its length.
export function tenureLabel(since: Date, now: Date = new Date()): string {
  let wholeMonths =
    (now.getFullYear() - since.getFullYear()) * 12 +
    (now.getMonth() - since.getMonth());
  // The same day of the month, that many months on; if that is still
  // ahead of today, the last month is not whole yet.
  let anchor = monthsOn(since, wholeMonths);
  if (anchor > dayNumber(now)) {
    wholeMonths -= 1;
    anchor = monthsOn(since, wholeMonths);
  }
  // A clock that runs behind the server's puts the date in the future.
  if (wholeMonths < 0) return "Joined today";
  const years = Math.floor(wholeMonths / 12);
  const months = wholeMonths % 12;
  const days = dayNumber(now) - anchor;
  if (years > 0) return join(count(years, "year"), count(months, "month"));
  if (months > 0) return join(count(months, "month"), count(days, "day"));
  if (days > 0) return count(days, "day");
  return "Joined today";
}

const DAY_MS = 86_400_000;

// A calendar date as a count of days, so two of them subtract without a
// daylight-saving hour getting in the way.
function dayNumber(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

// The day `months` months after `since`, as a day number. The 31st lands
// on the last day of a shorter month rather than spilling into the next.
function monthsOn(since: Date, months: number): number {
  const year = since.getFullYear();
  const month = since.getMonth() + months;
  const lastDay = new Date(year, month + 1, 0).getDate();
  return Date.UTC(year, month, Math.min(since.getDate(), lastDay)) / DAY_MS;
}

function count(amount: number, unit: string): string {
  if (amount === 0) return "";
  return `${amount} ${unit}${amount === 1 ? "" : "s"}`;
}

function join(larger: string, smaller: string): string {
  return smaller ? `${larger}, ${smaller}` : larger;
}

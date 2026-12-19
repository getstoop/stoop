// How far the server's clock is ahead of this browser's, in milliseconds
// (negative when the browser runs fast), from the Date header of a
// response read at `now`. Times the server stamps — when a session was
// made — are compared with Date.now() plus this, so a computer whose
// clock is off doesn't read every sign-in as old, or every one as new.
// No header, or one that doesn't parse, counts as no difference. The
// header is to the second, and the reply took a moment to arrive: close
// enough for windows measured in minutes.
export function clockOffset(date: string | null, now: number): number {
  if (!date) return 0;
  const server = Date.parse(date);
  return Number.isNaN(server) ? 0 : server - now;
}

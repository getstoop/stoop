import type { PublicProfile } from "../gen/stoop/auth/v1/auth_pb";
import { isBot } from "./identity";
import { reportOffersBlock } from "./reports";

// Reporting a person to the server's admins, from their profile: the
// rules and wording shared by web and mobile. The reasons, the note's
// limit and the "Also block" box's words are the message report's
// (./reports).

type Reportable = Pick<PublicProfile, "id" | "kind" | "deleted">;

// Whether the reader is offered Report on this profile: anyone else's,
// but not a bot's or a deleted account's. The server holds the same
// rule (internal/chat/reports.go). Nothing loaded yet offers nothing.
export function canReportUser(
  profile: Reportable | null | undefined,
  me: { id: string } | null | undefined,
): boolean {
  if (!profile || !me) return false;
  return profile.id !== me.id && !isBot(profile.kind) && !profile.deleted;
}

export const userReportTitle = (name: string): string => `Report ${name}`;

// The question over the reasons.
export const USER_REPORT_PROMPT = "What is wrong?";

// Who sees a report and who doesn't, said before it is sent.
export const userReportAudience = (serverName: string, name: string): string =>
  `The admins of ${serverName} will see that you reported ${name}, and why. ${name} is not told.`;

// What a sent report says, in place of the form.
export const userReportSentAudience = (
  serverName: string,
  name: string,
): string =>
  `The admins of ${serverName} will look at it. ${name} is not told.`;

export const USER_REPORT_TOO_MANY =
  "You've sent too many reports in the last hour. Try again later.";

export const USER_REPORT_GONE =
  "This person is no longer available, so they can't be reported.";

// Connect's codes for the two refusals worth plain words (core does not
// import the Connect library): Code.NotFound and Code.ResourceExhausted.
export const REFUSAL_NOT_FOUND = 5;
export const REFUSAL_RESOURCE_EXHAUSTED = 8;

// Plain words for a refusal worth them (the hourly limit; a person gone
// meanwhile), else undefined: the caller shows the server's own text.
// Takes a ConnectError's code.
export function userReportRefusal(
  code: number | undefined,
): string | undefined {
  if (code === REFUSAL_RESOURCE_EXHAUSTED) return USER_REPORT_TOO_MANY;
  if (code === REFUSAL_NOT_FOUND) return USER_REPORT_GONE;
  return undefined;
}

// Whether the report form shows the "Also block" box for the person: not
// a deleted account, not one blocked already.
export function userReportOffersBlock(
  profile: Pick<PublicProfile, "id" | "deleted"> | null | undefined,
  blocked: readonly { id: string }[] | undefined,
): boolean {
  return reportOffersBlock(profile ?? undefined, blocked);
}

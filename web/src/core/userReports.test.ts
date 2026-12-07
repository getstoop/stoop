import { describe, expect, it } from "vitest";
import { IdentityKind } from "../gen/stoop/access/v1/access_pb";
import {
  canReportUser,
  REFUSAL_NOT_FOUND,
  REFUSAL_RESOURCE_EXHAUSTED,
  USER_REPORT_GONE,
  USER_REPORT_TOO_MANY,
  userReportAudience,
  userReportOffersBlock,
  userReportRefusal,
  userReportSentAudience,
  userReportTitle,
} from "./userReports";

const me = { id: "me" };
const person = { id: "u1", kind: IdentityKind.PERSON, deleted: false };

describe("canReportUser", () => {
  it("offers Report on another person", () => {
    expect(canReportUser(person, me)).toBe(true);
  });
  it("not on yourself, a bot or a deleted account", () => {
    expect(canReportUser({ ...person, id: "me" }, me)).toBe(false);
    expect(canReportUser({ ...person, kind: IdentityKind.BOT }, me)).toBe(
      false,
    );
    expect(canReportUser({ ...person, deleted: true }, me)).toBe(false);
  });
  it("not before the profile or the reader is known", () => {
    expect(canReportUser(undefined, me)).toBe(false);
    expect(canReportUser(person, undefined)).toBe(false);
  });
});

describe("wording", () => {
  it("says what the form and the sent step say", () => {
    expect(userReportTitle("Bea")).toBe("Report Bea");
    expect(userReportAudience("Stoop", "Bea")).toBe(
      "The admins of Stoop will see that you reported Bea, and why. Bea is not told.",
    );
    expect(userReportSentAudience("Stoop", "Bea")).toBe(
      "The admins of Stoop will look at it. Bea is not told.",
    );
  });
});

describe("userReportRefusal", () => {
  it("words the limit and a person gone, leaves the rest", () => {
    expect(userReportRefusal(REFUSAL_RESOURCE_EXHAUSTED)).toBe(
      USER_REPORT_TOO_MANY,
    );
    expect(userReportRefusal(REFUSAL_NOT_FOUND)).toBe(USER_REPORT_GONE);
    expect(userReportRefusal(13)).toBeUndefined();
    expect(userReportRefusal(undefined)).toBeUndefined();
  });
});

describe("userReportOffersBlock", () => {
  it("offers a block unless blocked already or deleted", () => {
    expect(userReportOffersBlock(person, [])).toBe(true);
    expect(userReportOffersBlock(person, undefined)).toBe(true);
    expect(userReportOffersBlock(person, [{ id: "u1" }])).toBe(false);
    expect(userReportOffersBlock({ ...person, deleted: true }, [])).toBe(false);
    expect(userReportOffersBlock(undefined, [])).toBe(false);
  });
});

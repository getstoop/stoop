import { create } from "@bufbuild/protobuf";
import {
  type UserReport,
  UserReportSchema,
  type UserReportSubject,
  UserReportSubjectSchema,
} from "@stoop/gen/stoop/chat/v1/report_pb";
import { type ServerEvent, ServerEventSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import {
  canDeactivate,
  DEACTIVATE_BODY,
  deactivatedNotice,
  deactivateTitle,
  earlierReportsLine,
  failureShownOn,
  subjectName,
  subjectRole,
  userReportsStaleAfter,
  userReportsSubtitle,
} from "./userReportRules";

const subject = (fields: Partial<UserReportSubject> = {}): UserReportSubject => ({
  ...create(UserReportSubjectSchema, { id: "u1", username: "dev", displayName: "Dev Okafor" }),
  ...fields,
});

const report = (fields: Partial<UserReport> = {}): UserReport => ({
  ...create(UserReportSchema, { id: "r1", subject: subject() }),
  ...fields,
});

const payload = (value: ServerEvent["payload"]) => create(ServerEventSchema, { payload: value }).payload;

describe("userReportsSubtitle", () => {
  it("names the server and the open count, or the server alone at zero", () => {
    expect(userReportsSubtitle("Maple Court", 2)).toBe("Maple Court · 2 open");
    expect(userReportsSubtitle("Maple Court", 0)).toBe("Maple Court");
  });
});

describe("userReportsStaleAfter", () => {
  it("asks again on UserReportsChanged and Ready only", () => {
    expect(userReportsStaleAfter(payload({ case: "userReportsChanged", value: {} as never }))).toBe(true);
    expect(userReportsStaleAfter(payload({ case: "ready", value: {} as never }))).toBe(true);
    expect(userReportsStaleAfter(payload({ case: "reportsChanged", value: {} as never }))).toBe(false);
  });
});

describe("failureShownOn", () => {
  it("says a failure on the card while the case is still listed", () => {
    expect(failureShownOn("r1", { state: "ready", token: "t", reports: [report()] })).toBe("card");
  });

  it("says it in the notice when the reload took the card away", () => {
    expect(failureShownOn("r1", { state: "ready", token: "t", reports: [report({ id: "r2" })] })).toBe("notice");
    expect(failureShownOn("r1", { state: "ready", token: "t", reports: [] })).toBe("notice");
  });

  it("keeps it on the card when the reload failed and the list stays", () => {
    expect(failureShownOn("r1", { state: "failed" })).toBe("card");
  });
});

describe("canDeactivate and subjectRole", () => {
  it("offers Deactivate for anyone but the owner or an account already deactivated", () => {
    expect(canDeactivate(subject())).toBe(true);
    expect(canDeactivate(subject({ admin: true }))).toBe(true);
    expect(canDeactivate(subject({ owner: true, admin: true }))).toBe(false);
    expect(canDeactivate(subject({ deactivated: true }))).toBe(false);
    expect(canDeactivate(undefined)).toBe(false);
  });

  it("badges the owner over an admin", () => {
    expect(subjectRole(subject({ owner: true, admin: true }))).toBe("owner");
    expect(subjectRole(subject({ admin: true }))).toBe("admin");
    expect(subjectRole(subject())).toBe("");
  });
});

describe("earlierReportsLine", () => {
  it("says nothing when every count is zero", () => {
    expect(earlierReportsLine(report())).toBe("");
  });

  it("counts earlier cases and reported messages, with the parts above zero", () => {
    expect(
      earlierReportsLine(
        report({
          earlierDeactivatedCount: 1,
          earlierDismissedCount: 1,
          reportedMessagesRemovedCount: 1,
          reportedMessagesOpenCount: 2,
        }),
      ),
    ).toBe(
      "Reported twice before in the last 90 days: 1 deactivated, 1 dismissed. 3 of their messages were reported in the last 90 days: 1 removed, 2 open.",
    );
  });

  it("reads one of each in the singular", () => {
    expect(earlierReportsLine(report({ earlierDismissedCount: 1 }))).toBe(
      "Reported once before in the last 90 days: 1 dismissed.",
    );
    expect(earlierReportsLine(report({ reportedMessagesDismissedCount: 1 }))).toBe(
      "1 of their messages was reported in the last 90 days: 1 dismissed.",
    );
    expect(earlierReportsLine(report({ earlierDeactivatedCount: 3 }))).toBe(
      "Reported 3 times before in the last 90 days: 3 deactivated.",
    );
  });
});

describe("wording", () => {
  it("names the person by display name, then username", () => {
    expect(subjectName(subject())).toBe("Dev Okafor");
    expect(subjectName(subject({ displayName: "" }))).toBe("dev");
    expect(subjectName(undefined)).toBe("Someone");
  });

  it("asks before deactivating and says when it is done", () => {
    expect(deactivateTitle("dev")).toBe("Deactivate @dev?");
    expect(DEACTIVATE_BODY).toBe(
      "They'll be signed out everywhere and can't log in until reactivated. Their messages stay, and the report closes.",
    );
    expect(deactivatedNotice("dev")).toBe("@dev is deactivated. The report is closed.");
  });
});

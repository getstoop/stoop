import { describe, expect, it } from "vitest";
import { UserReportStatus } from "../gen/stoop/chat/v1/report_pb";
import {
  type EarlierCounts,
  earlierReportLines,
  openChipLabel,
  reactivationOffer,
} from "./userReportQueue";

const none: EarlierCounts = {
  earlierDeactivatedCount: 0,
  earlierDismissedCount: 0,
  reportedMessagesRemovedCount: 0,
  reportedMessagesDismissedCount: 0,
  reportedMessagesOpenCount: 0,
};

describe("openChipLabel", () => {
  it("shows the count only when there is one", () => {
    expect(openChipLabel(0)).toBe("Open");
    expect(openChipLabel(3)).toBe("Open · 3");
    expect(openChipLabel(100)).toBe("Open · 99+");
  });
});

describe("earlierReportLines", () => {
  it("is empty without history", () => {
    expect(earlierReportLines(none)).toEqual([]);
  });

  it("counts earlier reports about the person by outcome", () => {
    expect(
      earlierReportLines({
        ...none,
        earlierDeactivatedCount: 1,
        earlierDismissedCount: 1,
      }),
    ).toEqual([
      "Reported 2 times before in the last 90 days: 1 deactivated, 1 dismissed.",
    ]);
    expect(earlierReportLines({ ...none, earlierDismissedCount: 1 })).toEqual([
      "Reported once before in the last 90 days: 1 dismissed.",
    ]);
  });

  it("counts their reported messages by where each stands", () => {
    expect(
      earlierReportLines({
        ...none,
        reportedMessagesRemovedCount: 1,
        reportedMessagesDismissedCount: 1,
        reportedMessagesOpenCount: 1,
      }),
    ).toEqual([
      "3 of their messages were reported in the last 90 days: 1 removed, 1 dismissed, 1 still open.",
    ]);
    expect(
      earlierReportLines({ ...none, reportedMessagesOpenCount: 1 }),
    ).toEqual([
      "1 of their messages was reported in the last 90 days: 1 still open.",
    ]);
  });

  it("counts a deactivated-only history", () => {
    expect(earlierReportLines({ ...none, earlierDeactivatedCount: 2 })).toEqual(
      ["Reported 2 times before in the last 90 days: 2 deactivated."],
    );
  });

  it("says were for several messages that share one outcome", () => {
    expect(
      earlierReportLines({ ...none, reportedMessagesRemovedCount: 2 }),
    ).toEqual([
      "2 of their messages were reported in the last 90 days: 2 removed.",
    ]);
  });

  it("gives both lines when both apply", () => {
    expect(
      earlierReportLines({
        ...none,
        earlierDeactivatedCount: 2,
        reportedMessagesRemovedCount: 2,
      }),
    ).toHaveLength(2);
  });
});

describe("reactivationOffer", () => {
  it("offers reactivation while the account is still deactivated", () => {
    expect(
      reactivationOffer(UserReportStatus.DEACTIVATED, true, false, "Dev"),
    ).toEqual({
      text: "Dev can't log in. Reactivating lets them back in; the report stays closed.",
      canReactivate: true,
    });
  });

  it("says so once the account is back", () => {
    expect(
      reactivationOffer(UserReportStatus.DEACTIVATED, false, false, "Dev"),
    ).toEqual({ text: "Reactivated since.", canReactivate: false });
  });

  it("offers nothing once the account was deleted", () => {
    expect(
      reactivationOffer(UserReportStatus.DEACTIVATED, true, true, "Dev"),
    ).toEqual({ text: "This account was deleted.", canReactivate: false });
  });

  it("says nothing for a dismissed case", () => {
    expect(
      reactivationOffer(UserReportStatus.DISMISSED, false, false, "Dev"),
    ).toBeNull();
  });
});

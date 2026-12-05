import { describe, expect, it } from "vitest";
import { ReportReason } from "../gen/stoop/chat/v1/report_pb";
import {
  capReportNote,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  reportAudience,
  reportNoteLength,
} from "./reports";

describe("REPORT_REASONS", () => {
  it("offers every reason the server takes, once, and never none", () => {
    const offered = REPORT_REASONS.map((item) => item.reason).sort();
    expect(offered).toEqual([
      ReportReason.HARASSMENT,
      ReportReason.SPAM,
      ReportReason.EXPLICIT,
      ReportReason.ILLEGAL,
      ReportReason.OTHER,
    ]);
  });

  it("ends with the catch-all", () => {
    expect(REPORT_REASONS.at(-1)?.label).toBe("Something else");
  });
});

describe("reportAudience", () => {
  it("names the space's admins and the author who is not told", () => {
    expect(reportAudience("Elm Street", "Dev")).toBe(
      "The admins of Elm Street will see this message and that you reported it. Dev is not told.",
    );
  });
});

describe("the note's limit", () => {
  it("counts an emoji as one character, as the server does", () => {
    expect(reportNoteLength("spam 😡😡")).toBe(7);
  });

  it("keeps a note at the limit and cuts one past it", () => {
    const full = "😡".repeat(REPORT_NOTE_MAX);
    expect(capReportNote(full)).toBe(full);
    expect(capReportNote(`${full}😡a`)).toBe(full);
    expect(reportNoteLength(capReportNote(`${full}😡a`))).toBe(REPORT_NOTE_MAX);
  });
});

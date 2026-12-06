import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  MessageReportSchema,
  MessageReportStatus,
  ReportReason,
} from "../gen/stoop/chat/v1/report_pb";
import {
  capReportNote,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  reasonLabel,
  reportAudience,
  reportCopyGone,
  reportNoteLength,
  reportOutsideChannel,
  reportPreview,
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

describe("reading a case", () => {
  const open = (fields: MessageInitShape<typeof MessageReportSchema>) =>
    create(MessageReportSchema, {
      status: MessageReportStatus.OPEN,
      ...fields,
    });

  it("labels a reason as the form does", () => {
    expect(reasonLabel(ReportReason.SPAM)).toBe("Spam");
    expect(reasonLabel(ReportReason.UNSPECIFIED)).toBe("");
  });

  it("previews the words, else the first file", () => {
    expect(reportPreview(open({ snapshotText: "buy my **coins**" }))).toBe(
      "buy my coins",
    );
    expect(
      reportPreview(open({ snapshotFiles: ["flyer.pdf", "photo.png"] })),
    ).toBe("📎 flyer.pdf");
    expect(reportPreview(open({}))).toBe("");
  });

  it("knows a swept message from one the reader cannot reach", () => {
    const swept = open({});
    expect(reportCopyGone(swept)).toBe(true);
    expect(reportOutsideChannel(swept)).toBe(false);

    const outside = open({ snapshotText: "the plan is off" });
    expect(reportCopyGone(outside)).toBe(false);
    expect(reportOutsideChannel(outside)).toBe(true);

    const reachable = open({ snapshotText: "hi", messageId: "m1" });
    expect(reportOutsideChannel(reachable)).toBe(false);

    const closed = create(MessageReportSchema, {
      status: MessageReportStatus.REMOVED,
      snapshotText: "gone",
    });
    expect(reportOutsideChannel(closed)).toBe(false);
  });
});

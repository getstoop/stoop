import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  MessageReportSchema,
  MessageReportStatus,
  ReportReason,
} from "../gen/stoop/chat/v1/report_pb";
import {
  ALSO_BLOCK_HINT,
  alsoBlockLabel,
  BLOCK_OFFER_BODY,
  BLOCK_OFFER_BODY_MOBILE,
  blockOfferAction,
  blockOfferTitle,
  capReportNote,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  reasonLabel,
  reportAudience,
  reportCopyGone,
  reportNoteLength,
  reportOffersBlock,
  reportOutsideChannel,
  reportPreview,
  reportSentAudience,
  reportSentBlocked,
  reportSentBlockFailed,
  sendReportLabel,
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

describe("a sent report", () => {
  it("says who will look at it and that the author is not told", () => {
    expect(reportSentAudience("Elm Street", "Dev")).toBe(
      "The admins of Elm Street will look at it. Dev is not told.",
    );
  });

  it("offers a block of the author by name", () => {
    expect(blockOfferTitle("Dev")).toBe("Block Dev too?");
    expect(blockOfferAction("Dev")).toBe("Block Dev");
    expect(BLOCK_OFFER_BODY).toBe(
      "Their messages in channels are hidden from you, there are no direct messages either way, and no alerts from them. You can undo this from your profile.",
    );
  });

  it("words the checkbox and what the confirmation adds", () => {
    expect(alsoBlockLabel("Dev")).toBe("Also block Dev");
    expect(reportSentBlocked("Dev")).toBe("Dev is blocked.");
    expect(reportSentBlockFailed("Dev")).toBe("Couldn't block Dev.");
  });

  it("says on the send button when it also blocks", () => {
    expect(ALSO_BLOCK_HINT).toBe(
      "Hides their messages and direct messages from you.",
    );
    expect(sendReportLabel(false)).toBe("Send report");
    expect(sendReportLabel(true)).toBe("Send report and block");
  });

  it("says on mobile where mobile undoes a block", () => {
    expect(BLOCK_OFFER_BODY_MOBILE).toBe(
      "Their messages in channels are hidden from you, there are no direct messages either way, and no alerts from them. You can undo this under Blocked people on the You tab.",
    );
  });
});

describe("reportOffersBlock", () => {
  const dev = { id: "dev", deleted: false };

  it("offers for an author who is not blocked", () => {
    expect(reportOffersBlock(dev, [])).toBe(true);
    expect(reportOffersBlock(dev, [{ id: "someone-else" }])).toBe(true);
  });

  it("offers while the blocks are not loaded", () => {
    expect(reportOffersBlock(dev, undefined)).toBe(true);
  });

  it("does not offer for an author blocked already", () => {
    expect(reportOffersBlock(dev, [{ id: "dev" }])).toBe(false);
  });

  it("does not offer for a deleted account", () => {
    expect(reportOffersBlock({ id: "dev", deleted: true }, [])).toBe(false);
  });

  it("does not offer without an author or an id", () => {
    expect(reportOffersBlock(undefined, [])).toBe(false);
    expect(reportOffersBlock({ id: "", deleted: false }, [])).toBe(false);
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

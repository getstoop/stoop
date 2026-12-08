import { describe, expect, it } from "vitest";
import { alsoBlockShown, reportSentNotice, sendLabel } from "./reportSent";

const dev = { id: "dev", deleted: false };

describe("alsoBlockShown", () => {
  it("shows the box for someone not blocked", () => {
    expect(alsoBlockShown(dev, new Set())).toBe(true);
    expect(alsoBlockShown(dev, new Set(["someone-else"]))).toBe(true);
  });

  it("shows it while the block list has not loaded", () => {
    expect(alsoBlockShown(dev, undefined)).toBe(true);
  });

  it("hides it for someone blocked already, a deleted account or no person", () => {
    expect(alsoBlockShown(dev, new Set(["dev"]))).toBe(false);
    expect(alsoBlockShown({ id: "dev", deleted: true }, new Set())).toBe(false);
    expect(alsoBlockShown(undefined, new Set())).toBe(false);
    expect(alsoBlockShown({ id: "", deleted: false }, new Set())).toBe(false);
  });
});

describe("reportSentNotice", () => {
  it("says only that the report is sent when no block was asked for", () => {
    expect(reportSentNotice("Dev", "none")).toBe("Report sent");
  });

  it("adds that the person is blocked", () => {
    expect(reportSentNotice("Dev", "blocked")).toBe("Report sent. Dev is blocked.");
  });

  it("adds that the block failed, the report still sent", () => {
    expect(reportSentNotice("Dev", "failed")).toBe("Report sent. Couldn't block Dev.");
  });
});

describe("sendLabel", () => {
  it("names the block when the box is ticked", () => {
    expect(sendLabel(false, false)).toBe("Send report");
    expect(sendLabel(true, false)).toBe("Send report and block");
  });

  it("reads Sending… whichever way the box is", () => {
    expect(sendLabel(false, true)).toBe("Sending…");
    expect(sendLabel(true, true)).toBe("Sending…");
  });
});

import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { afterReportSent, blockRefusal } from "./reportSent";

const dev = { id: "dev", deleted: false };

describe("afterReportSent", () => {
  it("offers a block while the sheet is up", () => {
    expect(afterReportSent({ sheetUp: true, author: dev, blocked: [] })).toBe("offer");
    expect(afterReportSent({ sheetUp: true, author: dev, blocked: [{ id: "someone-else" }] })).toBe("offer");
  });

  it("offers one while the block list has not loaded", () => {
    expect(afterReportSent({ sheetUp: true, author: dev, blocked: undefined })).toBe("offer");
  });

  it("only says so once the sheet has gone", () => {
    expect(afterReportSent({ sheetUp: false, author: dev, blocked: [] })).toBe("notice");
  });

  it("only says so for someone blocked already, a deleted account or no author", () => {
    expect(afterReportSent({ sheetUp: true, author: dev, blocked: [{ id: "dev" }] })).toBe("notice");
    expect(afterReportSent({ sheetUp: true, author: { id: "dev", deleted: true }, blocked: [] })).toBe("notice");
    expect(afterReportSent({ sheetUp: true, author: undefined, blocked: [] })).toBe("notice");
    expect(afterReportSent({ sheetUp: true, author: { id: "", deleted: false }, blocked: [] })).toBe("notice");
  });
});

describe("blockRefusal", () => {
  it("says the server's words in the step while the sheet is up", () => {
    const err = new ConnectError("you can't block an admin", Code.FailedPrecondition);
    expect(blockRefusal({ sheetUp: true, authorName: "Dev", err })).toEqual({
      where: "step",
      text: "you can't block an admin",
    });
  });

  it("says the runtime's words for a request that never answered", () => {
    expect(blockRefusal({ sheetUp: true, authorName: "Dev", err: new TypeError("Network request failed") })).toEqual({
      where: "step",
      text: "Network request failed",
    });
  });

  it("names the person when there are no words", () => {
    expect(blockRefusal({ sheetUp: true, authorName: "Dev", err: new Error("  ") })).toEqual({
      where: "step",
      text: "Couldn't block Dev",
    });
  });

  it("is the screen's to say, by name, once the sheet has gone", () => {
    const err = new ConnectError("you can't block an admin", Code.FailedPrecondition);
    expect(blockRefusal({ sheetUp: false, authorName: "Dev", err })).toEqual({
      where: "screen",
      text: "Couldn't block Dev",
    });
  });
});

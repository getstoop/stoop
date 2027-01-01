import { formatBytes } from "@stoop/core/attachments";
import { describe, expect, it } from "vitest";
import { footLine, SAVE_ENDED, saveLabel, shareLabel } from "./words";

describe("footLine", () => {
  it("is the file's size while nothing has ended", () => {
    expect(footLine(2048n, "idle", "idle")).toBe(formatBytes(2048n));
    expect(footLine(2048n, "going", "idle")).toBe(formatBytes(2048n));
    expect(footLine(2048n, "idle", "going")).toBe(formatBytes(2048n));
  });

  it("says how a save ended", () => {
    expect(footLine(2048n, "idle", "saved")).toBe(SAVE_ENDED.saved);
    expect(footLine(2048n, "idle", "failed")).toBe(SAVE_ENDED.failed);
    expect(footLine(2048n, "idle", "refused")).toBe(SAVE_ENDED.refused);
  });

  it("says a share's download failed", () => {
    expect(footLine(2048n, "failed", "idle")).toBe("Couldn't download");
  });
});

describe("the buttons' labels", () => {
  it("say when they are at work", () => {
    expect([shareLabel("idle"), shareLabel("going")]).toEqual(["Share", "Share, downloading"]);
    expect([saveLabel("idle"), saveLabel("going")]).toEqual(["Save", "Save, saving"]);
  });
});

import { create } from "@bufbuild/protobuf";
import { AttachmentSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it } from "vitest";
import { opensOnTap } from "./opening";

const file = (name: string, contentType: string) => create(AttachmentSchema, { fileId: "f", name, contentType });

describe("opensOnTap", () => {
  it("opens a document on either phone", () => {
    for (const os of ["ios", "android"]) {
      expect(opensOnTap(file("minutes.pdf", "application/pdf"), os)).toBe(true);
      expect(opensOnTap(file("notes.txt", "text/plain"), os)).toBe(true);
      expect(opensOnTap(file("archive.zip", "application/zip"), os)).toBe(true);
    }
  });

  it("shares a video or audio file that is drawn as a card", () => {
    for (const os of ["ios", "android"]) {
      expect(opensOnTap(file("clip.mp4", "video/mp4"), os)).toBe(false);
      expect(opensOnTap(file("note.mp3", "audio/mpeg"), os)).toBe(false);
    }
  });

  it("opens an office document, which the server reads as a zip", () => {
    expect(opensOnTap(file("report.docx", "application/zip"), "android")).toBe(true);
  });

  it("shares an app package on Android, by its name or its type", () => {
    expect(opensOnTap(file("App.APK", "application/zip"), "android")).toBe(false);
    expect(opensOnTap(file("notes.pdf", "Application/Vnd.Android.Package-Archive; x=1"), "android")).toBe(false);
    expect(opensOnTap(file("app.apk", "application/zip"), "ios")).toBe(true);
  });
});

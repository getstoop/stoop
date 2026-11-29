import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { ClipKind, MessageSchema } from "../gen/stoop/chat/v1/message_pb";
import { messagePreview } from "./messagePreview";

const message = (
  content: string,
  attachments: {
    name: string;
    expired?: boolean;
    clip?: ClipKind;
    durationMs?: number;
  }[] = [],
) => create(MessageSchema, { content, attachments });

describe("messagePreview", () => {
  it("is the words on one line, markup dropped", () => {
    expect(
      messagePreview(message("**Who's** bringing\nthe second copy?")),
    ).toBe("Who's bringing the second copy?");
  });

  it("names the first file when there are no words", () => {
    expect(
      messagePreview(message("", [{ name: "cover.jpg" }, { name: "b.pdf" }])),
    ).toBe("📎 cover.jpg");
  });

  it("says when that file has expired", () => {
    expect(
      messagePreview(message("", [{ name: "cover.jpg", expired: true }])),
    ).toBe("📎 Expired attachment");
  });

  it("names a clip by its kind and length, not its file name", () => {
    const clip = (kind: ClipKind, durationMs = 0) =>
      messagePreview(
        message("", [{ name: "clip.m4a", clip: kind, durationMs }]),
      );
    expect(clip(ClipKind.VOICE, 42_000)).toBe("📎 Voice clip, 0:42");
    expect(clip(ClipKind.CAMERA)).toBe("📎 Camera clip");
    expect(clip(ClipKind.SCREEN, 151_000)).toBe("📎 Screen recording, 2:31");
  });

  it("keeps the file name for a plain file with a stray length", () => {
    expect(
      messagePreview(message("", [{ name: "report.pdf", durationMs: 42_000 }])),
    ).toBe("📎 report.pdf");
  });

  it("says an expired clip has expired", () => {
    expect(
      messagePreview(
        message("", [
          {
            name: "",
            expired: true,
            clip: ClipKind.VOICE,
            durationMs: 42_000,
          },
        ]),
      ),
    ).toBe("📎 Expired attachment");
  });

  it("prefers the words to a file", () => {
    expect(
      messagePreview(message("see attached", [{ name: "cover.jpg" }])),
    ).toBe("see attached");
  });

  it("is empty with neither", () => {
    expect(messagePreview(message(""))).toBe("");
  });
});

import { attachmentKind } from "@stoop/core/attachments";
import type { Attachment } from "@stoop/gen/stoop/chat/v1/message_pb";

// Whether a tap on a file's card opens it for looking at (the phone's
// own preview, or the app that opens its type) or goes straight to the
// share sheet. A video or audio file is a card only where it can't be
// played, so it is shared. An Android app package is shared too: opening
// one starts an install, and Android goes by the name.

export function opensOnTap(attachment: Attachment, os: string): boolean {
  if (attachmentKind(attachment) !== "file") return false;
  if (os !== "android") return true;
  return !/\.apk$/i.test(attachment.name);
}

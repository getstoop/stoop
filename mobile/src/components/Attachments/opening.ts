import { attachmentKind } from "@stoop/core/attachments";
import type { Attachment } from "@stoop/gen/stoop/chat/v1/message_pb";
import { APP_PACKAGE, viewType } from "../../api/fileTypes";

// What a tap on a file's card does with it: opens it for looking at (the
// phone's own preview, or the app that opens its type) or goes straight
// to the share sheet.

// Whether a tap opens the file. A video or audio file the app plays is a
// card only where this phone can't play it, so it is shared. An Android
// app package is shared too: opening one starts an install.
export function opensOnTap(attachment: Attachment, os: string): boolean {
  if (attachmentKind(attachment) !== "file") return false;
  if (os !== "android") return true;
  return viewType(attachment) !== APP_PACKAGE && !/\.apk$/i.test(attachment.name);
}

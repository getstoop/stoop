import type { Attachment } from "@stoop/gen/stoop/chat/v1/message_pb";

// The type a received file is handed to another app under. Pure, so its
// tests run in Node.

// The types the server gives a file it could not tell from its bytes: an
// office document is a zip to it.
const UNTOLD = ["application/zip", "application/octet-stream"];

// Those files by their extension.
const BY_EXTENSION = new Map([
  ["doc", "application/msword"],
  ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["xls", "application/vnd.ms-excel"],
  ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["ppt", "application/vnd.ms-powerpoint"],
  ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ["odt", "application/vnd.oasis.opendocument.text"],
  ["ods", "application/vnd.oasis.opendocument.spreadsheet"],
  ["odp", "application/vnd.oasis.opendocument.presentation"],
  ["epub", "application/epub+zip"],
  ["zip", "application/zip"],
]);

export const APP_PACKAGE = "application/vnd.android.package-archive";

// The type Android is asked to find an app for: the server's, or the
// one its name says where the server could not tell. Nothing for
// any other file the server could not tell, which leaves Android to read
// the name itself; it gives up on one with a space or an apostrophe.
export function viewType(attachment: Attachment): string | undefined {
  const type = attachment.contentType.split(";")[0].trim().toLowerCase();
  if (!UNTOLD.includes(type)) return type;
  const extension = /\.([a-z0-9]+)$/i.exec(attachment.name)?.[1].toLowerCase() ?? "";
  return BY_EXTENSION.get(extension);
}

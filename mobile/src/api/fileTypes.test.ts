import { create } from "@bufbuild/protobuf";
import { AttachmentSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it } from "vitest";
import { viewType } from "./fileTypes";

const file = (name: string, contentType: string) => create(AttachmentSchema, { fileId: "f", name, contentType });

describe("viewType", () => {
  it("is the server's type without its parameters", () => {
    expect(viewType(file("John's report.pdf", "application/pdf"))).toBe("application/pdf");
    expect(viewType(file("notes.txt", "text/plain; charset=utf-8"))).toBe("text/plain");
  });

  it("is the document's by its name where the server saw a zip or nothing", () => {
    expect(viewType(file("packing list.DOCX", "application/zip"))).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(viewType(file("old.xls", "application/octet-stream"))).toBe("application/vnd.ms-excel");
  });

  it("is a zip's by its name too", () => {
    expect(viewType(file("John's archive.zip", "application/zip"))).toBe("application/zip");
  });

  it("is nothing for any other file the server could not tell", () => {
    expect(viewType(file("data.xyz", "application/octet-stream"))).toBeUndefined();
    expect(viewType(file("data.constructor", "application/octet-stream"))).toBeUndefined();
  });
});

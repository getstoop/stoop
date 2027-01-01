import { describe, expect, it } from "vitest";
import { isFileId, libraryName, localName } from "./fileNames";

const bytes = (text: string) => new TextEncoder().encode(text).length;

describe("isFileId", () => {
  it("takes a UUID and nothing else", () => {
    expect(isFileId("01a17664-13bf-7e86-8245-6421f5821bc6")).toBe(true);
    expect(isFileId("../..")).toBe(false);
    expect(isFileId("01a17664-13bf-7e86-8245-6421f5821bc6/..")).toBe(false);
    expect(isFileId("")).toBe(false);
  });
});

describe("localName", () => {
  it("keeps an ordinary name", () => {
    expect(localName("trail-map.pdf")).toBe("trail-map.pdf");
  });

  it("can't name another folder", () => {
    expect(localName("../../Library/x")).toBe("_.._Library_x");
    expect(localName("a\\b/c")).toBe("a_b_c");
    expect(localName("..")).toBe("file");
    expect(localName(".")).toBe("file");
    expect(localName("")).toBe("file");
    expect(localName(".hidden")).toBe("hidden");
  });

  it("cuts a long name to 200 bytes of UTF-8, keeping its extension", () => {
    const cjk = localName(`${"写".repeat(100)}.pdf`);
    expect(bytes(cjk)).toBeLessThanOrEqual(200);
    expect(cjk.endsWith(".pdf")).toBe(true);
    expect(cjk.startsWith("写写")).toBe(true);
    const ascii = localName(`${"a".repeat(300)}.jpeg`);
    expect(ascii).toBe(`${"a".repeat(195)}.jpeg`);
    // No extension worth keeping: the name is simply cut.
    expect(bytes(localName("x".repeat(300)))).toBe(200);
  });
});

describe("libraryName", () => {
  it("leaves a name the library can take as it is", () => {
    for (const name of ["IMG_2041.jpg", "IMG 2041 (1).HEIC", "dög-犬.png", "clip.webm"]) {
      expect(libraryName(name, "image/jpeg")).toBe(name);
    }
  });

  it("gives a name with no extension its type's", () => {
    expect(libraryName("IMG_2041", "image/jpeg")).toBe("IMG_2041.jpg");
    expect(libraryName("file", "video/quicktime")).toBe("file.mov");
    expect(libraryName("trip.final", "video/mp4")).toBe("trip.final.mp4");
  });

  it("puts _ for the punctuation Android finds no extension past", () => {
    expect(libraryName("John's dog.jpg", "image/jpeg")).toBe("John_s dog.jpg");
    expect(libraryName("a,b&c+d[e]!@f\\g^.png", "image/png")).toBe("a_b_c_d_e___f_g_.png");
    expect(libraryName("Ann & Bo", "image/webp")).toBe("Ann _ Bo.webp");
  });
});

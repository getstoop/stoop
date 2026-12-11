import { describe, expect, it } from "vitest";
import {
  canRunDenoise,
  type DenoiseEnvironment,
  isType,
  namesChromium,
} from "./denoiseAssets";

const chromium: DenoiseEnvironment = {
  chromium: true,
  desktop: false,
  mobile: false,
  audioWorklet: true,
  webAssembly: true,
};

describe("canRunDenoise", () => {
  it("is offered in a Chromium browser", () => {
    expect(canRunDenoise(chromium)).toBe(true);
  });

  it("is offered in the desktop app whatever its brands say", () => {
    expect(canRunDenoise({ ...chromium, chromium: false, desktop: true })).toBe(
      true,
    );
  });

  it("is not offered in a phone's Chromium", () => {
    expect(canRunDenoise({ ...chromium, mobile: true })).toBe(false);
  });

  it("is not offered in other browsers", () => {
    expect(canRunDenoise({ ...chromium, chromium: false })).toBe(false);
  });

  it("needs audio worklets and WebAssembly", () => {
    expect(canRunDenoise({ ...chromium, audioWorklet: false })).toBe(false);
    expect(canRunDenoise({ ...chromium, webAssembly: false })).toBe(false);
  });
});

describe("namesChromium", () => {
  it("finds Chromium among a browser's brands", () => {
    expect(
      namesChromium([
        { brand: "Not)A;Brand", version: "8" },
        { brand: "Chromium", version: "140" },
        { brand: "Google Chrome", version: "140" },
      ]),
    ).toBe(true);
  });

  it("is false without it, or without brands at all", () => {
    expect(namesChromium([{ brand: "Not)A;Brand", version: "8" }])).toBe(false);
    expect(namesChromium([])).toBe(false);
    expect(namesChromium(undefined)).toBe(false);
    expect(namesChromium("Chromium")).toBe(false);
    expect(namesChromium([null, "Chromium"])).toBe(false);
  });
});

describe("isType", () => {
  it("matches the type, parameters and case aside", () => {
    expect(isType("application/wasm", ["application/wasm"])).toBe(true);
    expect(isType("text/javascript; charset=utf-8", ["text/javascript"])).toBe(
      true,
    );
    expect(isType("Application/Gzip", ["application/gzip"])).toBe(true);
  });

  it("takes any of the names a type goes by", () => {
    const gzip = ["application/gzip", "application/x-gzip"];
    expect(isType("application/x-gzip", gzip)).toBe(true);
    expect(isType("application/gzip", gzip)).toBe(true);
    expect(isType("application/x-tar", gzip)).toBe(false);
  });

  it("refuses the app's page, sent in a missing file's place", () => {
    expect(isType("text/html; charset=utf-8", ["application/wasm"])).toBe(
      false,
    );
    expect(isType(null, ["application/gzip"])).toBe(false);
    expect(isType("", ["application/gzip"])).toBe(false);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

type Load = { source: { uri: string; cacheKey: string; headers: object }; resolve: (image: string) => void; reject: () => void };
const loads: Load[] = [];
const kept: string[] = [];

vi.mock("expo-image", () => ({
  Image: {
    loadAsync: (source: Load["source"]) =>
      new Promise((resolve, reject) => {
        loads.push({ source, resolve, reject: () => reject(new Error("no image")) });
      }),
  },
}));
vi.mock("../../modules/stoop-rich-text", () => ({
  emojiImages: {
    keep: async (key: string) => {
      kept.push(key);
    },
    forget: async () => {
      kept.length = 0;
    },
  },
}));
vi.mock("expo-file-system", () => ({}));
vi.mock("./fetch", () => ({}));
vi.mock("./servers", () => ({ sessionToken: async () => "elm-token" }));

const { clearEmojiImages, emojiImageFailed, loadEmojiImage, subscribeEmojiImages } = await import("./emojiImages");

const ORIGIN = "https://elm.example";
const URI = `${ORIGIN}/files/party`;
const load = () => loadEmojiImage("elm", ORIGIN, "party");
// Lets what is waiting on an answered promise run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("custom emoji images", () => {
  beforeEach(() => {
    clearEmojiImages();
    loads.length = 0;
  });

  it("loads one with the session, once for everything that shows it", async () => {
    void load();
    void load();
    await settle();
    expect(loads).toHaveLength(1);
    expect(loads[0].source.cacheKey).toBe(URI);
    expect(loads[0].source.headers).toEqual({ Authorization: "Bearer elm-token" });
    loads[0].resolve("image");
    await settle();
    expect(kept).toEqual([URI]);
    void load();
    await settle();
    expect(loads).toHaveLength(1);
  });

  it("says one failed until a later try brings it", async () => {
    const told = vi.fn();
    const stop = subscribeEmojiImages(told);
    void load();
    await settle();
    loads[0].reject();
    await settle();
    expect(emojiImageFailed(URI)).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
    void load();
    await settle();
    expect(emojiImageFailed(URI)).toBe(true);
    // Another address for the same file, which iOS would refuse by the first.
    expect(loads[1].source.uri).not.toBe(loads[0].source.uri);
    expect(loads[1].source.uri.split("#")[0]).toBe(URI);
    expect(loads[1].source.cacheKey).toBe(URI);
    loads[1].resolve("image");
    await settle();
    expect(emojiImageFailed(URI)).toBe(false);
    expect(told).toHaveBeenCalledTimes(2);
    stop();
  });

  it("keeps nothing that lands after sign-out, and loads again when asked", async () => {
    void load();
    await settle();
    clearEmojiImages();
    loads[0].resolve("image");
    await settle();
    expect(kept).toEqual([]);
    void load();
    await settle();
    loads[1].resolve("image");
    await settle();
    expect(kept).toEqual([URI]);
  });
});

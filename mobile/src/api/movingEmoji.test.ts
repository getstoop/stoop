import { beforeEach, describe, expect, it, vi } from "vitest";

type Load = { uri: string; cacheKey: string; resolve: (image: string) => void; reject: () => void };
const loads: Load[] = [];
const kept = new Map<string, string>();

vi.mock("expo-image", () => ({
  Image: {
    loadAsync: (source: { uri: string; cacheKey: string }) =>
      new Promise((resolve, reject) => {
        loads.push({ ...source, resolve, reject: () => reject(new Error("no image")) });
      }),
  },
}));
vi.mock("../../modules/stoop-rich-text", () => ({
  emojiImages: {
    keep: async () => {},
    keepMoving: async (key: string, image: string) => {
      if (image !== "gif") throw new Error("no animation");
      kept.set(key, image);
    },
    hasMoving: async (key: string) => kept.has(key),
    forget: async () => kept.clear(),
  },
}));
vi.mock("expo-file-system", () => ({}));
vi.mock("./fetch", () => ({}));
vi.mock("./servers", () => ({ sessionToken: async () => "elm-token" }));

const { clearEmojiImages } = await import("./emojiImages");
const { loadMovingEmoji } = await import("./movingEmoji");

const ORIGIN = "https://elm.example";
const file = (id: string) => `${ORIGIN}/files/${id}`;
const load = (name: string) => void loadMovingEmoji("elm", ORIGIN, { fileId: name, stillFileId: `${name}-still` });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const asked = (id: string) => loads.filter((one) => one.cacheKey === file(id));
async function answer(id: string, image = "gif") {
  asked(id).at(-1)?.resolve(image);
  await settle();
}

describe("the GIFs of animated emoji", () => {
  beforeEach(async () => {
    // What an earlier case left in flight ends with it.
    for (const one of loads) one.reject();
    await settle();
    clearEmojiImages();
    loads.length = 0;
  });

  it("come after their stills, once for everything that shows them", async () => {
    load("party");
    load("party");
    await settle();
    expect(loads.map((one) => one.cacheKey)).toEqual([file("party-still")]);
    await answer("party-still", "png");
    expect(asked("party")).toHaveLength(1);
    await answer("party");
    expect([...kept.keys()]).toEqual([file("party")]);
    load("party");
    await settle();
    expect(asked("party")).toHaveLength(1);
  });

  it("load three at a time", async () => {
    const names = ["a", "b", "c", "d", "e"];
    for (const name of names) load(name);
    await settle();
    for (const name of names) await answer(`${name}-still`, "png");
    expect(names.map((name) => asked(name).length)).toEqual([1, 1, 1, 0, 0]);
    asked("b")[0].reject();
    await settle();
    expect(names.map((name) => asked(name).length)).toEqual([1, 1, 1, 1, 0]);
    await answer("a");
    expect(names.map((name) => asked(name).length)).toEqual([1, 1, 1, 1, 1]);
  });

  it("are asked for again after a failure, by another address", async () => {
    load("party");
    await settle();
    await answer("party-still", "png");
    asked("party")[0].reject();
    await settle();
    load("party");
    await settle();
    // An answer that is no animation is a failure too.
    await answer("party", "a sign-in page's picture");
    expect(kept.size).toBe(0);
    load("party");
    await settle();
    await answer("party");
    expect(kept.size).toBe(1);
    expect(new Set(asked("party").map((one) => one.uri)).size).toBe(3);
  });

  it("wait for a still that fails to come after all", async () => {
    load("party");
    await settle();
    asked("party-still")[0].reject();
    await settle();
    expect(asked("party")).toHaveLength(0);
    load("party");
    await settle();
    await answer("party-still", "png");
    expect(asked("party")).toHaveLength(1);
  });

  it("are loaded again once let go, and not kept after sign-out", async () => {
    load("party");
    await settle();
    await answer("party-still", "png");
    await answer("party");
    kept.delete(file("party"));
    load("party");
    await settle();
    expect(asked("party")).toHaveLength(2);
    clearEmojiImages();
    // Asked for again at once, while the one thrown away is on its way.
    load("party");
    await settle();
    await answer("party-still", "png");
    expect(asked("party")).toHaveLength(3);
    asked("party")[1].resolve("gif");
    await settle();
    expect(kept.size).toBe(0);
    load("party");
    await settle();
    expect(asked("party")).toHaveLength(3);
    await answer("party");
    expect(kept.size).toBe(1);
  });
});

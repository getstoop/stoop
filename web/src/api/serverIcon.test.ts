import { describe, expect, it } from "vitest";
import {
  type FaviconPage,
  faviconUpdater,
  LIVE_MARK,
  MARK,
  serverIconParts,
  serverInitial,
} from "./serverIcon";

describe("serverInitial", () => {
  it("is the name's first letter, in capitals", () => {
    expect(serverInitial("maple street")).toBe("M");
    expect(serverInitial("  élan")).toBe("É");
  });

  it("keeps a character outside the basic plane whole", () => {
    expect(serverInitial("🌳 Maple")).toBe("🌳");
  });

  it("is empty for a name not loaded yet", () => {
    expect(serverInitial("")).toBe("");
  });
});

describe("serverIconParts", () => {
  it("is the letter alone for a server with no icon", () => {
    expect(serverIconParts("", null)).toEqual({ image: false, letter: true });
  });

  it("keeps the letter under the image until it has loaded", () => {
    expect(serverIconParts("icon1", null)).toEqual({
      image: true,
      letter: true,
    });
    expect(serverIconParts("icon1", { fileId: "icon1", ok: true })).toEqual({
      image: true,
      letter: false,
    });
  });

  it("falls back to the letter when the image will not load", () => {
    expect(serverIconParts("icon1", { fileId: "icon1", ok: false })).toEqual({
      image: false,
      letter: true,
    });
  });

  it("tries a new icon whatever the last one did", () => {
    expect(serverIconParts("icon2", { fileId: "icon1", ok: false })).toEqual({
      image: true,
      letter: true,
    });
  });
});

// A tab whose icon loads, or fails to, when the test says so.
function tab() {
  const shown: string[] = [];
  const loads: Record<
    string,
    { resolve: (image: string) => void; reject: (error: Error) => void }
  > = {};
  const page: FaviconPage<string> = {
    show: (href, type) => shown.push(`${href} ${type}`),
    load: (fileId) =>
      new Promise((resolve, reject) => {
        loads[fileId] = { resolve, reject };
      }),
    url: (fileId) => `/files/${fileId}`,
    withLiveDot: (image) => `dot:${image}`,
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    shown,
    set: faviconUpdater(page),
    loaded: async (fileId: string) => {
      loads[fileId].resolve(`image:${fileId}`);
      await settle();
    },
    failed: async (fileId: string) => {
      loads[fileId].reject(new Error("gone"));
      await settle();
    },
  };
}

describe("faviconUpdater", () => {
  it("shows Stoop's mark for a server with no icon", () => {
    const { set, shown } = tab();
    set("", false);
    set("", true);
    expect(shown).toEqual([
      `${MARK} image/svg+xml`,
      `${LIVE_MARK} image/svg+xml`,
    ]);
  });

  it("shows the server's icon once it has loaded", async () => {
    const { set, shown, loaded } = tab();
    set("icon1", false);
    expect(shown).toEqual([`${MARK} image/svg+xml`]);
    await loaded("icon1");
    expect(shown.at(-1)).toBe("/files/icon1 image/png");
  });

  it("draws the live dot on the server's icon while capturing", async () => {
    const { set, shown, loaded } = tab();
    set("icon1", false);
    await loaded("icon1");
    set("icon1", true);
    expect(shown.at(-1)).toBe("dot:image:icon1 image/png");
    set("icon1", false);
    expect(shown.at(-1)).toBe("/files/icon1 image/png");
  });

  it("keeps the mark, dot and all, when the icon will not load", async () => {
    const { set, shown, failed } = tab();
    set("icon1", true);
    await failed("icon1");
    expect(shown).toEqual([`${LIVE_MARK} image/svg+xml`]);
    set("icon1", false);
    expect(shown.at(-1)).toBe(`${MARK} image/svg+xml`);
  });

  it("goes back to the mark when the icon is removed", async () => {
    const { set, shown, loaded } = tab();
    set("icon1", false);
    await loaded("icon1");
    set("", false);
    expect(shown.at(-1)).toBe(`${MARK} image/svg+xml`);
  });

  it("ignores an icon that loads after it was replaced", async () => {
    const { set, shown, loaded } = tab();
    set("icon1", false);
    set("icon2", false);
    await loaded("icon2");
    await loaded("icon1");
    expect(shown.at(-1)).toBe("/files/icon2 image/png");
    // The late one did not take the cache: the dot is drawn on icon2.
    set("icon2", true);
    expect(shown.at(-1)).toBe("dot:image:icon2 image/png");
  });

  it("does nothing when asked for what is already there", () => {
    const { set, shown } = tab();
    set("", false);
    set("", false);
    expect(shown).toHaveLength(1);
  });
});

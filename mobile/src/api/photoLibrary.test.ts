import { beforeEach, describe, expect, it, vi } from "vitest";

// What goes into the phone's library, over a file system held in memory
// and a library that takes a file when the test says.

const disk = new Set<string>();
const adds: { uri: string; resolve: () => void; reject: () => void }[] = [];

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-media-library", () => ({
  Asset: {
    create: (uri: string) =>
      new Promise<void>((resolve, reject) => adds.push({ uri, resolve, reject: () => reject(new Error("refused")) })),
  },
}));
vi.mock("expo-file-system", () => {
  class File {
    uri: string;
    constructor(parent: string, name?: string) {
      this.uri = name === undefined ? parent : `${parent}/${name}`;
    }
    get name() {
      return this.uri.slice(this.uri.lastIndexOf("/") + 1);
    }
    get parentDirectory() {
      return this.uri.slice(0, this.uri.lastIndexOf("/"));
    }
    get exists() {
      return disk.has(this.uri);
    }
    delete() {
      disk.delete(this.uri);
    }
    async copy(to: File) {
      disk.add(to.uri);
    }
  }
  return { File };
});

const { addToPhotos } = await import("./photoLibrary");

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  disk.clear();
  adds.length = 0;
});

describe("addToPhotos", () => {
  it("adds the download itself when the library can take its name", async () => {
    disk.add("cache/one/dog.jpg");
    const added = addToPhotos("cache/one/dog.jpg", "image/jpeg");
    await settled();
    expect(adds.map((add) => add.uri)).toEqual(["cache/one/dog.jpg"]);
    adds[0].resolve();
    await added;
    expect([...disk]).toEqual(["cache/one/dog.jpg"]);
  });

  it("adds a copy under a name it can take, and deletes it whether or not it went in", async () => {
    disk.add("cache/one/IMG_2041");
    const added = addToPhotos("cache/one/IMG_2041", "image/jpeg");
    await settled();
    expect(adds.map((add) => add.uri)).toEqual(["cache/one/IMG_2041.jpg"]);
    adds[0].resolve();
    await added;
    expect([...disk]).toEqual(["cache/one/IMG_2041"]);

    const refused = addToPhotos("cache/one/IMG_2041", "image/jpeg");
    await settled();
    adds[1].reject();
    await expect(refused).rejects.toThrow("refused");
    expect([...disk]).toEqual(["cache/one/IMG_2041"]);
  });

  it("adds a file once however many ask while it goes in, and again after", async () => {
    disk.add("cache/one/IMG_2041");
    const first = addToPhotos("cache/one/IMG_2041", "image/jpeg");
    const second = addToPhotos("cache/one/IMG_2041", "image/jpeg");
    await settled();
    expect(adds).toHaveLength(1);
    adds[0].resolve();
    await Promise.all([first, second]);

    const again = addToPhotos("cache/one/IMG_2041", "image/jpeg");
    await settled();
    expect(adds).toHaveLength(2);
    adds[1].resolve();
    await again;
  });
});

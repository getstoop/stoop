import { describe, expect, it } from "vitest";
import {
  type Asset,
  playback,
  playerBox,
  resolvePlayer,
  samePlayback,
} from "./studioMedia";

const assets: Asset[] = [
  { kind: "audio", source: "a0", seconds: 20, title: "Sample" },
];
const caps = ["timeline", "media"];
const cue = { source: "a0", position: 2, startedAt: 1710000000000 };
describe("shared playback", () => {
  it("derives late joins, pauses, scheduled starts and clip boundaries from server time", () => {
    expect(playback(cue, cue.startedAt + 4500)).toEqual({
      at: 6.5,
      playing: true,
    });
    expect(playback(cue, cue.startedAt - 500)).toEqual({
      at: 2,
      playing: false,
    });
    expect(playback({ ...cue, startedAt: null }, cue.startedAt + 5000)).toEqual(
      { at: 2, playing: false },
    );
    expect(playback({ ...cue, end: 6 }, cue.startedAt + 4000)).toEqual({
      at: 6,
      playing: false,
    });
    expect(playback({ ...cue, end: 6 }, cue.startedAt + 4000, 5)).toEqual({
      at: 5,
      playing: false,
    });
  });
  it("requires declared capabilities and approved resources", () => {
    expect(resolvePlayer(cue, caps, assets)?.resource).toBe(
      "/studio-media/a0.mp3",
    );
    expect(resolvePlayer(cue, caps, assets)?.cue.end).toBe(20);
    expect(resolvePlayer(cue, [], assets)).toBeUndefined();
    expect(resolvePlayer(cue, caps, [])).toBeUndefined();
    const youtube = { ...cue, source: "youtube:abcdefghijk" };
    expect(resolvePlayer(youtube, caps, assets)).toBeUndefined();
    expect(resolvePlayer(youtube, [...caps, "youtube"], assets)?.resource).toBe(
      "abcdefghijk",
    );
    for (const invalid of [
      { source: "youtube:../abcdefgh" },
      { source: "https://example.org" },
      { position: -1 },
      { startedAt: NaN },
      { position: 21 },
      { end: 1 },
      { end: 99 },
    ]) {
      expect(
        resolvePlayer({ ...cue, ...invalid }, [...caps, "youtube"], assets),
      ).toBeUndefined();
    }
  });
  it("clips player placement to the app", () => {
    expect(playerBox([-10, 4, 120, 60], 100, 50)).toEqual({
      left: 0,
      top: 4,
      width: 100,
      height: 46,
    });
    for (const value of [
      null,
      [0, 0, 1, NaN],
      [100, 0, 4, 7],
      [0, 0, 0, 0],
      [-50, 10, 4, 10],
    ])
      expect(playerBox(value, 100, 50)).toBeUndefined();
  });
  it("keeps simultaneous responses on the original timeline", () => {
    const a = { version: "one", capabilities: caps, state: { media: cue } };
    expect(samePlayback(a, { ...a, state: { media: cue, votes: [1] } })).toBe(
      true,
    );
    expect(samePlayback(a, { ...a, version: "two" })).toBe(false);
    expect(samePlayback(a, { ...a, state: { media: null } })).toBe(false);
    for (const change of [
      { source: "a1" },
      { startedAt: null },
      { startedAt: cue.startedAt + 1 },
      { position: 3 },
      { end: 5 },
    ]) {
      expect(
        samePlayback(a, { ...a, state: { media: { ...cue, ...change } } }),
      ).toBe(false);
    }
  });
});

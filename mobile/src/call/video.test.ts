import { describe, expect, it } from "vitest";
import { drawn, flipLabel, mirrored, otherFacing, pictureOf, pictures, samePictures } from "./video";

const face = { name: "priya's camera" };
const desk = { name: "priya's screen" };
const other = { name: "theo's camera" };

const camera = (track?: object, isMuted = false) => ({ kind: "video", source: "camera", isMuted, track });
const screen = (track?: object) => ({ kind: "video", source: "screen_share", isMuted: false, track });
const microphone = { kind: "audio", source: "microphone", isMuted: false, track: { name: "a voice" } };

describe("the call's pictures", () => {
  it("lists each camera that is on, by person", () => {
    const found = pictures([
      { identity: "priya", publications: [microphone, camera(face)] },
      { identity: "theo", publications: [camera(other)] },
      { identity: "sam", publications: [microphone] },
    ]);
    expect(found).toEqual([
      { userId: "priya", source: "camera", track: face },
      { userId: "theo", source: "camera", track: other },
    ]);
  });

  it("keeps a camera and a shared screen of one person apart", () => {
    const found = pictures([{ identity: "priya", publications: [screen(desk), camera(face)] }]);
    expect(pictureOf(found, "priya", "camera")?.track).toBe(face);
    expect(pictureOf(found, "priya", "screen")?.track).toBe(desk);
    expect(pictureOf(found, "theo", "camera")).toBeUndefined();
  });

  it("leaves out a camera turned off, and one this phone is not subscribed to", () => {
    expect(
      pictures([
        { identity: "priya", publications: [camera(face, true)] },
        { identity: "theo", publications: [camera(undefined)] },
      ]),
    ).toEqual([]);
  });

  it("leaves out sound, and video from a source it does not know", () => {
    expect(
      pictures([
        {
          identity: "priya",
          publications: [microphone, { kind: "video", source: "unknown", isMuted: false, track: face }],
        },
      ]),
    ).toEqual([]);
  });

  it("lists pictures in the order their tracks arrived, whoever the room lists first", () => {
    const found = pictures([
      { identity: "priya", publications: [{ ...screen(desk), order: 3 }, { ...camera(face), order: 1 }] },
      { identity: "theo", publications: [{ ...screen(other), order: 2 }] },
    ]);
    expect(found.map((picture) => `${picture.userId}:${picture.source}`)).toEqual([
      "priya:camera",
      "theo:screen",
      "priya:screen",
    ]);
  });

  it("says a picture's shape when the room knows the size it was published at", () => {
    const found = pictures([
      {
        identity: "priya",
        publications: [
          { ...screen(desk), dimensions: { width: 1920, height: 1080 } },
          { ...camera(face), dimensions: { width: 0, height: 0 } },
        ],
      },
    ]);
    expect(pictureOf(found, "priya", "screen")?.aspect).toBeCloseTo(16 / 9);
    expect(pictureOf(found, "priya", "camera")?.aspect).toBeUndefined();
    const reshaped = pictures([
      { identity: "priya", publications: [{ ...screen(desk), dimensions: { width: 800, height: 800 } }, camera(face)] },
    ]);
    expect(samePictures(found, reshaped)).toBe(false);
  });

  it("takes one picture per person and source", () => {
    expect(pictures([{ identity: "priya", publications: [camera(face), camera(other)] }])).toEqual([
      { userId: "priya", source: "camera", track: face },
    ]);
  });

  it("lists this phone's own camera among them, with the camera it comes from", () => {
    const mine = { name: "my camera" };
    const found = pictures([
      { identity: "me", own: { facing: "front" }, publications: [microphone, { ...camera(mine), order: 2 }] },
      { identity: "priya", publications: [{ ...camera(face), order: 1 }] },
    ]);
    expect(found).toEqual([
      { userId: "priya", source: "camera", track: face },
      { userId: "me", source: "camera", track: mine, own: true, facing: "front" },
    ]);
  });

  it("leaves out its own camera while that is off, and anything else of its own", () => {
    const mine = { name: "my camera" };
    expect(pictures([{ identity: "me", own: { facing: "front" }, publications: [camera(mine, true)] }])).toEqual([]);
    expect(pictures([{ identity: "me", own: { facing: "front" }, publications: [camera(undefined)] }])).toEqual([]);
    expect(pictures([{ identity: "me", own: { facing: "front" }, publications: [screen(mine)] }])).toEqual([]);
  });

  it("draws only its own front camera as a mirror", () => {
    expect(mirrored({ own: true, facing: "front" })).toBe(true);
    expect(mirrored({ own: true, facing: "back" })).toBe(false);
    expect(mirrored({})).toBe(false);
    expect(mirrored({ facing: "front" })).toBe(false);
  });

  it("names the switch by the camera it goes to", () => {
    expect(otherFacing("front")).toBe("back");
    expect(otherFacing("back")).toBe("front");
    expect(flipLabel("front")).toBe("Switch to the back camera");
    expect(flipLabel("back")).toBe("Switch to the front camera");
  });

  it("tells its own camera switched from the same one", () => {
    const mine = { name: "my camera" };
    const facing = (side: "front" | "back") =>
      pictures([{ identity: "me", own: { facing: side }, publications: [camera(mine)] }]);
    expect(samePictures(facing("front"), facing("front"))).toBe(true);
    expect(samePictures(facing("front"), facing("back"))).toBe(false);
    expect(samePictures(facing("front"), pictures([{ identity: "me", publications: [camera(mine)] }]))).toBe(false);
  });

  it("says when a picture's first view draws it and when its last one stops", () => {
    const said: boolean[] = [];
    const draw = drawn((drawing) => said.push(drawing));
    expect(said).toEqual([]);
    const stopOne = draw();
    const stopOther = draw();
    expect(said).toEqual([true]);
    stopOne();
    stopOne();
    expect(said).toEqual([true]);
    stopOther();
    expect(said).toEqual([true, false]);
    draw();
    expect(said).toEqual([true, false, true]);
  });

  it("tells the same list from one whose track was replaced", () => {
    const one = pictures([{ identity: "priya", publications: [camera(face)] }]);
    expect(samePictures(one, pictures([{ identity: "priya", publications: [camera(face)] }]))).toBe(true);
    expect(samePictures(one, pictures([{ identity: "priya", publications: [camera(other)] }]))).toBe(false);
    expect(samePictures(one, pictures([{ identity: "theo", publications: [camera(face)] }]))).toBe(false);
    expect(samePictures(one, pictures([{ identity: "priya", publications: [screen(face)] }]))).toBe(false);
    expect(samePictures(one, [])).toBe(false);
    expect(samePictures([], [])).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { isBeingRead } from "./beingRead";

const text = {
  known: true,
  stage: false,
  chatShown: true,
  covered: false,
  jumpTarget: undefined,
  backdrop: false,
};

describe("isBeingRead", () => {
  it("is so for a channel opened with no link, or once its jump is over", () => {
    expect(isBeingRead(text)).toBe(true);
  });

  it("waits for a followed link's jump", () => {
    expect(isBeingRead({ ...text, jumpTarget: "m1" })).toBe(false);
  });

  it("is not so under a side panel that covers it", () => {
    expect(isBeingRead({ ...text, covered: true })).toBe(false);
  });

  it("is not so for the backdrop of a thread a link opened", () => {
    expect(isBeingRead({ ...text, backdrop: true })).toBe(false);
  });

  it("waits for the channel's record", () => {
    expect(isBeingRead({ ...text, known: false })).toBe(false);
  });

  it("is so for a voice room only while its chat shows", () => {
    const room = { ...text, stage: true };
    expect(isBeingRead(room)).toBe(true);
    expect(isBeingRead({ ...room, chatShown: false })).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { outgoingMicCapture } from "./outgoingMic";

describe("outgoingMicCapture", () => {
  it("asks for the browser's full voice processing with noise removal off", () => {
    expect(outgoingMicCapture("off")).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      voiceIsolation: true,
    });
  });

  it("hands out a new object each time", () => {
    const first = outgoingMicCapture("off");
    first.noiseSuppression = false;
    expect(outgoingMicCapture("off").noiseSuppression).toBe(true);
    expect(outgoingMicCapture("off")).not.toBe(outgoingMicCapture("off"));
  });
});

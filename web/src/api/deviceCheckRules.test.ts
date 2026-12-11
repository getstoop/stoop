// The rules of the camera and microphone check's recorded test: its
// stages, its buttons, the fifteen seconds a test may run, and the
// sample arithmetic. Pure, so no browser and no microphone is needed.

import { describe, expect, it } from "vitest";
import {
  CHECK_LIMIT_MS,
  type CheckEvent,
  type CheckStage,
  checkButtons,
  endsTest,
  holdForTest,
  holdsMute,
  joinSamples,
  limitReached,
  nextStage,
  noiseSettling,
  playbackTime,
  recordingStatus,
  restoresMic,
  takenOver,
} from "./deviceCheckRules";

const STAGES: CheckStage[] = [
  "ready",
  "starting",
  "recording",
  "stopping",
  "review",
];

describe("nextStage", () => {
  it("walks a test from the press to the review", () => {
    const events: CheckEvent[] = ["record", "started", "stop", "recorded"];
    const seen: CheckStage[] = [];
    let stage: CheckStage = "ready";
    for (const event of events) {
      stage = nextStage(stage, event);
      seen.push(stage);
    }
    expect(seen).toEqual(["starting", "recording", "stopping", "review"]);
  });

  it("records again from the review", () => {
    expect(nextStage("review", "record")).toBe("starting");
  });

  it("goes back to ready from anywhere on a discard or a failure", () => {
    for (const stage of STAGES) {
      expect(nextStage(stage, "discard")).toBe("ready");
      expect(nextStage(stage, "failed")).toBe("ready");
    }
  });

  it("ignores an event that means nothing at a stage", () => {
    expect(nextStage("recording", "record")).toBe("recording");
    expect(nextStage("starting", "record")).toBe("starting");
    expect(nextStage("ready", "stop")).toBe("ready");
    expect(nextStage("review", "stop")).toBe("review");
    expect(nextStage("ready", "started")).toBe("ready");
    expect(nextStage("recording", "recorded")).toBe("recording");
    expect(nextStage("stopping", "stop")).toBe("stopping");
  });
});

describe("limitReached", () => {
  it("is fifteen seconds", () => {
    expect(CHECK_LIMIT_MS).toBe(15_000);
    expect(limitReached(0)).toBe(false);
    expect(limitReached(14_999)).toBe(false);
    expect(limitReached(15_000)).toBe(true);
    expect(limitReached(15_100)).toBe(true);
  });
});

describe("holdsMute", () => {
  it("holds from the start of a test until it is thrown away", () => {
    expect(STAGES.filter(holdsMute)).toEqual([
      "starting",
      "recording",
      "stopping",
      "review",
    ]);
  });
});

describe("the mute hold", () => {
  const talking = { muted: false, pushToTalk: false };
  const quiet = { muted: true, pushToTalk: false };
  const after = { ...quiet, connected: true, deafened: false };

  it("mutes someone unmuted for the test and unmutes them after", () => {
    const { hold, mute } = holdForTest(null, talking);
    expect(mute).toBe(true);
    expect(restoresMic(hold, after)).toBe(true);
  });

  it("leaves someone who was muted as they were", () => {
    const { hold, mute } = holdForTest(null, quiet);
    expect(mute).toBe(false);
    expect(restoresMic(hold, after)).toBe(false);
  });

  it("mutes again on every Record press, whatever happened since", () => {
    // Unmuted in the review by their own hand, then Record again: the
    // second test must not go to the room.
    const first = holdForTest(null, talking).hold;
    const again = holdForTest(takenOver(), talking);
    expect(again.mute).toBe(true);
    expect(holdForTest(first, talking).mute).toBe(true);
    expect(holdForTest(first, quiet).mute).toBe(false);
  });

  it("ends the test when the person unmutes, not when they mute", () => {
    expect(endsTest(false)).toBe(true);
    expect(endsTest(true)).toBe(false);
  });

  it("never undoes a mute change the person made meanwhile", () => {
    // Started unmuted, then unmuted and muted again on purpose: Done
    // must not unmute them.
    holdForTest(null, talking);
    expect(restoresMic(takenOver(), after)).toBe(false);
    // And a hold that had already been taken over stays so.
    expect(holdForTest(takenOver(), quiet).hold.restore).toBe(false);
  });

  it("never unmutes with push to talk on", () => {
    // The key was down at the press, so the microphone was open; it
    // rests muted all the same.
    const held = holdForTest(null, { muted: false, pushToTalk: true });
    expect(held.mute).toBe(true);
    expect(held.hold.restore).toBe(false);
    expect(restoresMic(held.hold, { ...after, pushToTalk: true })).toBe(false);
    // Turned on during the test.
    const plain = holdForTest(null, talking).hold;
    expect(restoresMic(plain, { ...after, pushToTalk: true })).toBe(false);
  });

  it("does not unmute someone deafened, already unmuted, or gone", () => {
    const { hold } = holdForTest(null, talking);
    expect(restoresMic(hold, { ...after, deafened: true })).toBe(false);
    expect(restoresMic(hold, { ...after, muted: false })).toBe(false);
    expect(restoresMic(hold, { ...after, connected: false })).toBe(false);
  });
});

describe("noiseSettling", () => {
  it("waits while the model loads and while it is being taken off", () => {
    expect(noiseSettling({ enabled: true, phase: "loading" })).toBe(true);
    expect(noiseSettling({ enabled: false, phase: "on" })).toBe(true);
  });

  it("is settled on, off, and where a stored on does nothing", () => {
    expect(noiseSettling({ enabled: true, phase: "on" })).toBe(false);
    expect(noiseSettling({ enabled: false, phase: "off" })).toBe(false);
    expect(noiseSettling({ enabled: true, phase: "off" })).toBe(false);
  });
});

describe("checkButtons", () => {
  const labels = (stage: CheckStage, preparing = false) => {
    const { main, other } = checkButtons(stage, preparing);
    return `${other.label} · ${main.label}`;
  };

  it("says what was approved at each stage", () => {
    expect(labels("ready")).toBe("Close · Record a test");
    expect(labels("starting")).toBe("Close · Record a test");
    expect(labels("recording")).toBe("Discard · Stop");
    expect(labels("stopping")).toBe("Discard · Stop");
    expect(labels("review")).toBe("Record again · Done");
  });

  it("does what it says", () => {
    expect(checkButtons("ready", false).main.action).toBe("record");
    expect(checkButtons("ready", false).other.action).toBe("close");
    expect(checkButtons("recording", false).main.action).toBe("stop");
    expect(checkButtons("recording", false).other.action).toBe("discard");
    expect(checkButtons("review", false).main.action).toBe("close");
    expect(checkButtons("review", false).other.action).toBe("record");
  });

  it("waits while the devices open and while the last samples arrive", () => {
    expect(checkButtons("ready", false).main.waiting).toBe(false);
    expect(checkButtons("starting", false).main.waiting).toBe(true);
    expect(checkButtons("recording", false).main.waiting).toBe(false);
    expect(checkButtons("stopping", false).main.waiting).toBe(true);
    // Closing and discarding never wait.
    expect(checkButtons("starting", false).other.waiting).toBeUndefined();
    expect(checkButtons("stopping", false).other.waiting).toBeUndefined();
  });

  it("does not start a test while noise removal is getting ready", () => {
    expect(checkButtons("ready", true).main.waiting).toBe(true);
    expect(checkButtons("review", true).other.waiting).toBe(true);
    expect(checkButtons("review", true).main.waiting).toBeUndefined();
    expect(checkButtons("recording", true).main.waiting).toBe(false);
  });
});

describe("recordingStatus", () => {
  it("counts whole seconds", () => {
    expect(recordingStatus(0)).toBe("Recording 0:00");
    expect(recordingStatus(4_999)).toBe("Recording 0:04");
    expect(recordingStatus(15_000)).toBe("Recording 0:15");
    expect(recordingStatus(-5)).toBe("Recording 0:00");
  });
});

describe("playbackTime", () => {
  it("shows where the playback is and how long the test runs", () => {
    expect(playbackTime(0, 9_000)).toBe("0:00 / 0:09");
    expect(playbackTime(4_200, 9_000)).toBe("0:04 / 0:09");
    expect(playbackTime(15_150, 15_000)).toBe("0:15 / 0:15");
  });

  it("never calls a test 0:00 long", () => {
    expect(playbackTime(0, 300)).toBe("0:00 / 0:01");
  });
});

describe("joinSamples", () => {
  it("joins chunks end to end", () => {
    const joined = joinSamples(
      [new Float32Array([0.1, 0.2]), new Float32Array([0.3])],
      100,
    );
    expect(Array.from(joined)).toEqual([
      Math.fround(0.1),
      Math.fround(0.2),
      Math.fround(0.3),
    ]);
  });

  it("keeps no more than the limit", () => {
    const joined = joinSamples(
      [new Float32Array([1, 2, 3]), new Float32Array([4, 5, 6])],
      4,
    );
    expect(Array.from(joined)).toEqual([1, 2, 3, 4]);
  });

  it("is empty for nothing", () => {
    expect(joinSamples([], 10).length).toBe(0);
    expect(joinSamples([new Float32Array([1])], 0).length).toBe(0);
  });
});

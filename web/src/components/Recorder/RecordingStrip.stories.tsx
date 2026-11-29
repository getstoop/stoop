import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import {
  LEVEL_BARS,
  type Recording,
  useRecorderStore,
} from "../../stores/recorder";
import { RecordingStrip } from "./RecordingStrip";

// The recording strip as the composer draws it, at the top of its box,
// with the store filled in by hand: nothing here opens a microphone, so
// Discard empties the strip and Stop does nothing. The microphone menu
// shows only where the browser lists two inputs or more.

const levels = Array.from(
  { length: LEVEL_BARS },
  (_, bar) => 0.15 + 0.7 * Math.abs(Math.sin(bar * 0.9) * Math.cos(bar * 0.35)),
);

const recording = (change: Partial<Recording>): Recording => ({
  kind: "voice",
  origin: { channelId: "story" },
  state: "recording",
  elapsedMs: 14_000,
  limitMs: 600_000,
  levels,
  ...change,
});

function Strip({ recording: shown }: { recording: Recording }) {
  // Set during the first render, before the strip reads it.
  useState(() => useRecorderStore.setState({ recording: shown }));
  useEffect(() => () => useRecorderStore.setState({ recording: null }), []);
  return (
    <div className="composer">
      <div className="composer-input">
        <RecordingStrip />
      </div>
    </div>
  );
}

const meta: Meta<typeof RecordingStrip> = {
  title: "Channel/Recording strip",
  component: RecordingStrip,
};
export default meta;

export const InProgress: StoryObj = {
  render: () => <Strip recording={recording({})} />,
};

export const LastThirtySeconds: StoryObj = {
  render: () => <Strip recording={recording({ elapsedMs: 582_000 })} />,
};

// A server with a small cap on one file: the limit is what fits it.
export const ShorterLimit: StoryObj = {
  render: () => (
    <Strip recording={recording({ elapsedMs: 61_000, limitMs: 157_000 })} />
  ),
};

export const WaitingForTheMicrophone: StoryObj = {
  render: () => (
    <Strip
      recording={recording({ state: "starting", elapsedMs: 0, levels: [] })}
    />
  ),
};

export const Stopping: StoryObj = {
  render: () => <Strip recording={recording({ state: "stopping" })} />,
};

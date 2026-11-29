import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { ClipPlayer } from ".";
import {
  STORY_CLIP_SECONDS,
  storyClipSound,
  storyClipWaveform,
} from "./storyClip";

// The voice clip player in a sent clip's frame: with its bars, with none
// (a plain track), and with a length it has to find out from the file.
// Two at once show that starting one pauses the other and that they
// share a speed.

function Clip({
  durationMs = STORY_CLIP_SECONDS * 1000,
  waveform = storyClipWaveform,
}: {
  durationMs?: number;
  waveform?: Uint8Array;
}) {
  const [src] = useState(() => URL.createObjectURL(storyClipSound()));
  useEffect(() => () => URL.revokeObjectURL(src), [src]);
  return (
    <div className="attachment-voice">
      <ClipPlayer src={src} durationMs={durationMs} waveform={waveform} />
    </div>
  );
}

const meta: Meta<typeof ClipPlayer> = {
  title: "Channel/Clip player",
  component: ClipPlayer,
};
export default meta;

export const WithBars: StoryObj = {
  render: () => <Clip />,
};

export const NoBars: StoryObj = {
  render: () => <Clip waveform={new Uint8Array(0)} />,
};

export const UnknownLength: StoryObj = {
  render: () => <Clip durationMs={0} />,
};

// As a thread's panel or a small window leaves it: the bars on their own
// line, the rest under them.
export const Narrow: StoryObj = {
  render: () => (
    <div style={{ width: 300 }}>
      <Clip />
    </div>
  ),
};

export const TwoClips: StoryObj = {
  render: () => (
    <div className="attachments">
      <Clip />
      <Clip />
    </div>
  ),
};

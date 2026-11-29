import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { reduceWaveform, wavBytes } from "../../core/clips";
import type { PendingAttachment } from "../AttachmentStrip";
import { PendingClip } from "./PendingClip";

// A recorded voice clip among the composer's files, in each of its
// states. The sound is a tone written here, so play works with no
// microphone.

const SECONDS = 3;
const RATE = 16_000;

function tone(): Blob {
  const samples = Int16Array.from({ length: SECONDS * RATE }, (_, index) => {
    // A beep each half second.
    const loud = (index / RATE) % 0.5 < 0.2 ? 0.4 : 0;
    return Math.round(
      loud * 32767 * Math.sin((2 * Math.PI * 440 * index) / RATE),
    );
  });
  return new Blob([wavBytes(samples, RATE).buffer as ArrayBuffer], {
    type: "audio/wav",
  });
}

const waveform = reduceWaveform(
  Array.from({ length: 300 }, (_, index) =>
    (index / 100) % 0.5 < 0.2 ? 0.5 + 0.4 * Math.sin(index) ** 2 : 0.04,
  ),
);

function Clip({ change }: { change: Partial<PendingAttachment> }) {
  const [previewUrl] = useState(() => URL.createObjectURL(tone()));
  useEffect(() => () => URL.revokeObjectURL(previewUrl), [previewUrl]);
  const item: PendingAttachment = {
    key: "clip",
    name: "Voice clip 2026-11-28 14.05.m4a",
    size: 18_000,
    contentType: "audio/mp4",
    previewUrl,
    fileId: "file",
    clip: { kind: "voice", durationMs: SECONDS * 1000, waveform },
    ...change,
  };
  return (
    <div className="attachment-strip">
      <PendingClip item={item} onRemove={() => {}} onRetry={() => {}} />
    </div>
  );
}

const meta: Meta<typeof PendingClip> = {
  title: "Channel/Pending clip",
  component: PendingClip,
};
export default meta;

export const Ready: StoryObj = {
  render: () => <Clip change={{}} />,
};

export const Uploading: StoryObj = {
  render: () => <Clip change={{ fileId: undefined }} />,
};

export const Failed: StoryObj = {
  render: () => (
    <Clip
      change={{
        fileId: undefined,
        error: "upload failed (502)",
        file: new File([], "clip.m4a"),
      }}
    />
  ),
};

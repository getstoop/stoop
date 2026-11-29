import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import type { PendingAttachment } from "../AttachmentStrip";
import {
  STORY_CLIP_SECONDS,
  storyClipSound,
  storyClipWaveform,
} from "../ClipPlayer/storyClip";
import { PendingClip } from "./PendingClip";

// A recorded clip among the composer's files, in each of its states: a
// voice clip, then a camera clip.

function Clip({ change }: { change: Partial<PendingAttachment> }) {
  const [previewUrl] = useState(() => URL.createObjectURL(storyClipSound()));
  useEffect(() => () => URL.revokeObjectURL(previewUrl), [previewUrl]);
  const item: PendingAttachment = {
    key: "clip",
    name: "Voice clip 2026-11-28 14.05.m4a",
    size: 18_000,
    contentType: "audio/mp4",
    previewUrl,
    fileId: "file",
    clip: {
      kind: "voice",
      durationMs: STORY_CLIP_SECONDS * 1000,
      waveform: storyClipWaveform,
    },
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

// A camera clip: a still, its name and its length. The story has no
// recording to show, so the still is dark.
const camera: Partial<PendingAttachment> = {
  name: "Camera clip 2026-11-28 14.05.mp4",
  size: 4_200_000,
  contentType: "video/mp4",
  previewUrl: undefined,
  clip: { kind: "camera", durationMs: 23_000 },
};

export const CameraReady: StoryObj = {
  render: () => <Clip change={camera} />,
};

export const CameraUploading: StoryObj = {
  render: () => <Clip change={{ ...camera, fileId: undefined }} />,
};

export const CameraFailed: StoryObj = {
  render: () => (
    <Clip
      change={{
        ...camera,
        fileId: undefined,
        error: "upload failed (502)",
        file: new File([], "clip.mp4"),
      }}
    />
  ),
};

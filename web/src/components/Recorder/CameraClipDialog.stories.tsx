import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import {
  LEVEL_BARS,
  type Recording,
  useRecorderStore,
} from "../../stores/recorder";
import { CameraClipDialog } from "./CameraClipDialog";

// The camera clip's dialog at each stage, with the store filled in by
// hand: nothing here opens a camera, so the picture is a painted canvas,
// the reviewed clip is an empty file, and a press on a button only
// changes or empties the store.

const levels = Array.from(
  { length: LEVEL_BARS },
  (_, bar) => 0.15 + 0.7 * Math.abs(Math.sin(bar * 0.9) * Math.cos(bar * 0.35)),
);

// A stand-in for the camera: the theme's accent over its panel colour.
function storyPicture(): MediaStream {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const theme = getComputedStyle(document.documentElement);
  const paint = canvas.getContext("2d");
  if (paint) {
    paint.fillStyle = theme.getPropertyValue("--raised");
    paint.fillRect(0, 0, canvas.width, canvas.height);
    paint.fillStyle = theme.getPropertyValue("--accent");
    paint.beginPath();
    paint.arc(480, 360, 200, 0, 2 * Math.PI);
    paint.fill();
  }
  return canvas.captureStream();
}

const recording = (change: Partial<Recording>): Recording => ({
  kind: "camera",
  origin: { channelId: "story" },
  state: "preview",
  elapsedMs: 0,
  limitMs: 180_000,
  levels,
  ...change,
});

function Dialog({
  change,
  picture = true,
}: {
  change: Partial<Recording>;
  picture?: boolean;
}) {
  // Set during the first render, before the dialog reads it.
  useState(() =>
    useRecorderStore.setState({
      recording: recording({
        preview: picture ? storyPicture() : undefined,
        ...change,
      }),
    }),
  );
  useEffect(() => () => useRecorderStore.setState({ recording: null }), []);
  return <CameraClipDialog />;
}

const meta: Meta<typeof CameraClipDialog> = {
  title: "Channel/Camera clip dialog",
  component: CameraClipDialog,
};
export default meta;

export const WaitingForTheCamera: StoryObj = {
  render: () => (
    <Dialog change={{ state: "starting", levels: [] }} picture={false} />
  ),
};

export const Preview: StoryObj = {
  render: () => <Dialog change={{}} />,
};

export const InProgress: StoryObj = {
  render: () => <Dialog change={{ state: "recording", elapsedMs: 23_000 }} />,
};

export const LastThirtySeconds: StoryObj = {
  render: () => <Dialog change={{ state: "recording", elapsedMs: 155_000 }} />,
};

export const Stopping: StoryObj = {
  render: () => <Dialog change={{ state: "stopping", elapsedMs: 23_000 }} />,
};

export const Review: StoryObj = {
  render: () => (
    <Dialog
      change={{
        state: "review",
        clip: { file: new File([], "clip.mp4"), durationMs: 23_000 },
      }}
      picture={false}
    />
  ),
};

export const Refused: StoryObj = {
  render: () => (
    <Dialog
      change={{ error: "Camera permission was refused." }}
      picture={false}
    />
  ),
};

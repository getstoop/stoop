import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusLine } from "./StatusLine";

const meta: Meta<typeof StatusLine> = {
  title: "Components/StatusLine",
  component: StatusLine,
};
export default meta;

export const Tones: StoryObj<typeof StatusLine> = {
  render: () => (
    <div className="kit-section">
      <StatusLine tone="muted">Not running</StatusLine>
      <StatusLine tone="warn">Joining the tailnet…</StatusLine>
      <StatusLine tone="ok">
        Running at <code>https://stoop.example.ts.net</code>
      </StatusLine>
      <StatusLine tone="danger">Not connected</StatusLine>
    </div>
  ),
};

// The reading with the notes that sit under it.
export const WithNotes: StoryObj<typeof StatusLine> = {
  render: () => (
    <div className="kit-section">
      <StatusLine tone="danger">Not connected</StatusLine>
      <p className="error">The tunnel token was refused.</p>
      <p className="hint">
        Retrying. If it persists, copy the token again from Cloudflare.
      </p>
    </div>
  ),
};

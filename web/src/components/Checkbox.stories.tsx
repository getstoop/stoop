import type { Meta, StoryObj } from "@storybook/react-vite";
import { Checkbox } from "./Checkbox";

const meta: Meta<typeof Checkbox> = {
  title: "Components/Checkbox",
  component: Checkbox,
  decorators: [
    (Story) => (
      <div className="card">
        <Story />
      </div>
    ),
  ],
};
export default meta;

export const States: StoryObj = {
  render: () => (
    <div className="kit-row">
      <Checkbox aria-label="Off" />
      <Checkbox aria-label="On" defaultChecked />
      <Checkbox aria-label="Off, disabled" disabled />
      <Checkbox aria-label="On, disabled" defaultChecked disabled />
    </div>
  ),
};

// Where it lives: a toggle row, the box before its words. A choice that
// rides on a submit, and one of a choose-many set.
export const InToggleRow: StoryObj = {
  render: () => (
    <div className="kit-section">
      <label className="toggle-row">
        <Checkbox />
        <span>Don't ask me again for 30 days</span>
      </label>
      <label className="toggle-row">
        <Checkbox defaultChecked />
        <span>Also revoke my personal tokens</span>
      </label>
      <label className="toggle-row">
        <Checkbox defaultChecked />
        <span>
          Read messages — see every channel this token's account can, and the
          messages in them, wrapping onto a second line
        </span>
      </label>
    </div>
  ),
};

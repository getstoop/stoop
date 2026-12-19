import type { Meta, StoryObj } from "@storybook/react-vite";
import { NewChip } from "./NewChip";

const meta: Meta<typeof NewChip> = {
  title: "Components/NewChip",
  component: NewChip,
};
export default meta;

export const States: StoryObj = {
  render: () => (
    <div className="kit-row">
      <NewChip>4 new</NewChip>
      <NewChip alert>4 new</NewChip>
      <NewChip at alert>
        4 new
      </NewChip>
    </div>
  ),
};

import type { Meta, StoryObj } from "@storybook/react-vite";
import { ServerIcon } from "./ServerIcon";

const meta: Meta<typeof ServerIcon> = {
  title: "Components/ServerIcon",
  component: ServerIcon,
};
export default meta;

export const Letter: StoryObj<typeof ServerIcon> = {
  args: { name: "Maple Street" },
};

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { TextTabs } from "./TextTabs";

function Demo() {
  const [selected, setSelected] = useState<"for-you" | "threads">("for-you");
  return (
    <TextTabs
      tabs={[
        { id: "for-you", label: "For you", mark: "alert" },
        { id: "threads", label: "Threads", mark: "unread" },
      ]}
      selected={selected}
      onSelect={setSelected}
      label="Activity"
      idPrefix="story-tab"
      panelId="story-panel"
    />
  );
}

const meta: Meta<typeof Demo> = {
  title: "Components/TextTabs",
  component: Demo,
};
export default meta;

export const Default: StoryObj<typeof Demo> = {};

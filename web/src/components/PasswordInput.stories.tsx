import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Field } from "./Field";
import { PasswordInput } from "./PasswordInput";

const meta: Meta<typeof PasswordInput> = {
  title: "Components/PasswordInput",
  component: PasswordInput,
  decorators: [
    (Story) => (
      <div className="card">
        <Story />
      </div>
    ),
  ],
};
export default meta;

export const Alone: StoryObj<typeof PasswordInput> = {
  render: () => (
    <Field label="Password">
      <PasswordInput autoComplete="current-password" />
    </Field>
  ),
};

function WithConfirm() {
  const [shown, setShown] = useState(false);
  return (
    <>
      <Field label="Password">
        <PasswordInput
          shown={shown}
          onToggle={() => setShown((was) => !was)}
          autoComplete="new-password"
        />
      </Field>
      <Field label="Confirm password">
        <input type={shown ? "text" : "password"} autoComplete="new-password" />
      </Field>
    </>
  );
}

export const WithConfirmField: StoryObj = {
  render: () => <WithConfirm />,
};

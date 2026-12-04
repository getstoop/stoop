import { type ComponentProps, useState } from "react";
import { Input } from "./Input";

// A password field with Show/Hide at its right edge. On its own it keeps
// its own state; give it `shown` and `onToggle` to let one toggle reveal
// a confirm field too (that field takes type={shown ? "text" : "password"}).
// Every other prop goes to the input, so it sits in a <Field> directly.
export function PasswordInput({
  shown,
  onToggle,
  ...input
}: {
  shown?: boolean;
  onToggle?: () => void;
} & Omit<ComponentProps<"input">, "type">) {
  const [ownShown, setOwnShown] = useState(false);
  const revealed = shown ?? ownShown;
  return (
    <Input
      {...input}
      type={revealed ? "text" : "password"}
      end={
        <button
          type="button"
          className="link front-door-reveal"
          aria-label={revealed ? "Hide password" : "Show password"}
          onClick={onToggle ?? (() => setOwnShown((was) => !was))}
        >
          {revealed ? "Hide" : "Show"}
        </button>
      }
    />
  );
}

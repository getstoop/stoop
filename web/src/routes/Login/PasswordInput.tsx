import type { InputHTMLAttributes } from "react";
import { controlAttrs, type FieldControl } from "../../components/fieldControl";

// A password field with Show/Hide at its right edge. The page owns
// `shown`, so one toggle can reveal the confirm field with it.
export function PasswordInput({
  control,
  shown,
  onToggle,
  ...input
}: {
  control: FieldControl;
  shown: boolean;
  onToggle: () => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <div className="front-door-password">
      <input
        {...input}
        {...controlAttrs(control)}
        type={shown ? "text" : "password"}
      />
      <button
        type="button"
        className="link front-door-reveal"
        aria-label={shown ? "Hide password" : "Show password"}
        onClick={onToggle}
      >
        {shown ? "Hide" : "Show"}
      </button>
    </div>
  );
}

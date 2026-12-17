import type { InputHTMLAttributes } from "react";

// A choice that is not an on/off setting: one of a choose-many set, or a
// choice that rides on a submit. A native checkbox that fields.css draws
// in the theme's colours (input.checkbox) in place of the browser's own
// box, so a label, a form and the keyboard work as they do for one, and
// `checked` / `onChange` are the checkbox's own. An on/off setting is a
// <Switch>.
export function Checkbox({
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <input
      type="checkbox"
      className={`checkbox ${className ?? ""}`.trim()}
      {...rest}
    />
  );
}

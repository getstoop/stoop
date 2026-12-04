import type { Step } from "./steps";

// Where the wizard is, in a line at the top of the panel. Shown only
// below 768px (mobile.css), where the step list beside it is hidden.
export function StepCount({
  steps,
  current,
}: {
  steps: readonly Step[];
  current: Step;
}) {
  return (
    <p className="setup-where">
      <span>
        Step {steps.indexOf(current) + 1} of {steps.length}
      </span>
      {current.optional && <span className="setup-optional">Optional</span>}
    </p>
  );
}

import { CheckIcon, DashIcon, StoopMark } from "../../components/Icons";
import {
  optionalShown,
  type Progress,
  type Step,
  type StepMark,
  stepMark,
} from "./steps";

// The front door's left pane during setup: Stoop's mark, the welcome,
// and the wizard's steps with where each one stands. The list is hidden
// below 768px, where StepCount says the same in a line.
export function SetupAside({
  steps,
  current,
  progress,
}: {
  steps: readonly Step[];
  current: Step;
  progress: Progress;
}) {
  return (
    <div className="setup-aside">
      <div className="front-door-id">
        <StoopMark className="setup-logo" />
        <h1>Welcome to your new Stoop.</h1>
      </div>
      {/* biome-ignore lint/a11y/noRedundantRoles: list-style: none makes WebKit drop the list's semantics; the role puts them back */}
      <ol className="setup-steps" role="list">
        {steps.map((step, index) => (
          <StepRow
            key={step.id}
            step={step}
            number={index + 1}
            mark={stepMark(step, current, progress)}
          />
        ))}
      </ol>
    </div>
  );
}

function StepRow({
  step,
  number,
  mark,
}: {
  step: Step;
  number: number;
  mark: StepMark;
}) {
  return (
    <li data-mark={mark} aria-current={mark === "current" ? "step" : undefined}>
      <span className="setup-step-marker" aria-hidden="true">
        {mark === "done" ? (
          <CheckIcon />
        ) : mark === "skipped" ? (
          <DashIcon />
        ) : (
          number
        )}
      </span>
      <span className="setup-step-title">{step.title}</span>
      {mark === "done" && <span className="visually-hidden">, done</span>}
      {mark === "skipped" && (
        <span className="setup-step-skipped">Skipped</span>
      )}
      {optionalShown(step, mark) && (
        <span className="setup-optional">Optional</span>
      )}
    </li>
  );
}

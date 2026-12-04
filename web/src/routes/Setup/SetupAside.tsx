import { CheckIcon, DashIcon } from "../../components/Icons";
import {
  optionalShown,
  type Progress,
  type Step,
  type StepMark,
  stepMark,
} from "./steps";

// The front door's left pane during setup: Stoop's mark, the welcome,
// and the wizard's steps with where each one stands. Hidden below 768px,
// where StepCount says the same in a line.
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
        <svg
          className="setup-logo"
          viewBox="0 0 64 64"
          role="img"
          aria-label="Stoop"
        >
          <path d="M28 8H44A12 12 0 0 1 56 20V28A12 12 0 0 1 44 40H32V48H24V56H8V48H16V20A12 12 0 0 1 28 8Z" />
        </svg>
        <h1>Welcome to your new Stoop.</h1>
      </div>
      <ol className="setup-steps">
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

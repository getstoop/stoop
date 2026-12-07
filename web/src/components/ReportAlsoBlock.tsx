import { useId } from "react";
import { alsoBlockLabel, BLOCK_OFFER_BODY } from "../core/reports";
import { BlockedIcon } from "./Icons";

// The report forms' "Also block" row: block the one reported once the
// report is in. Off by default, a quiet dashed row; ticked, it turns
// danger-coloured and says what a block does. The form leaves it out when
// there is no one to block.
export function ReportAlsoBlock({
  name,
  checked,
  disabled,
  onChange,
}: {
  name: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const bodyId = `${id}-body`;
  return (
    <div className={`report-also-block${checked ? " on" : ""}`}>
      <label className="report-also-block-row">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-describedby={checked ? bodyId : hintId}
          onChange={(event) => onChange(event.target.checked)}
        />
        <strong>{alsoBlockLabel(name)}</strong>
        <BlockedIcon />
      </label>
      {checked ? (
        <p className="report-also-block-body" id={bodyId}>
          {BLOCK_OFFER_BODY}
        </p>
      ) : (
        <span className="visually-hidden" id={hintId}>
          Hides their messages and direct messages from you.
        </span>
      )}
    </div>
  );
}

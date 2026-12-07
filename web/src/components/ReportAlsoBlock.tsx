import { alsoBlockLabel, BLOCK_OFFER_BODY } from "../core/reports";

// The report forms' checkbox: block the one reported once the report is
// in. Off by default; the form leaves it out when there is no one to block.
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
  return (
    <label className="toggle-row report-also-block">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <strong>{alsoBlockLabel(name)}</strong>
        <span className="hint">{BLOCK_OFFER_BODY}</span>
      </span>
    </label>
  );
}

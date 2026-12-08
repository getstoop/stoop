import Segmented from "./Segmented";

// "People can choose", directly under a poll form's question (PollForm,
// TimePollForm): one of the poll's `noun` or several, two halves of one
// control (Segmented), the chosen one raised and ticked.
export default function PollChoice({
  noun,
  multiple,
  disabled,
  onChange,
}: {
  // "option" on a poll, "time" on a time poll: "One option", "Several times".
  noun: "option" | "time";
  multiple: boolean;
  disabled: boolean;
  onChange: (multiple: boolean) => void;
}) {
  return (
    <Segmented
      label="People can choose"
      options={[
        { value: "one", label: `One ${noun}` },
        { value: "several", label: `Several ${noun}s` },
      ]}
      value={multiple ? "several" : "one"}
      disabled={disabled}
      onChange={(value) => onChange(value === "several")}
    />
  );
}

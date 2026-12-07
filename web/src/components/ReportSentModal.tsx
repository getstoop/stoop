import { CheckIcon } from "./Icons";
import { Modal } from "./Modal";

// What the report dialog becomes once the report is in: it says so, who
// will look at it, and how the block went when "Also block" was ticked.
export function ReportSentModal({
  audience,
  blockLine,
  blockFailure,
  onClose,
}: {
  // Who will see the report, as its kind words it.
  audience: string;
  // "{name} is blocked." or "Couldn't block {name}.", when it was ticked.
  blockLine: string | null;
  // The server's reason the block failed, if it gave one.
  blockFailure: string | null;
  onClose: () => void;
}) {
  return (
    <Modal
      title="Report sent"
      icon={
        <span className="report-sent-mark">
          <CheckIcon />
        </span>
      }
      onClose={onClose}
      small
      footer={
        <button type="button" className="primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="report-sent">
        <p className="muted">{audience}</p>
        {blockLine && <p>{blockLine}</p>}
        {blockFailure && <p className="muted">{blockFailure}</p>}
      </div>
    </Modal>
  );
}

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { setBlocked } from "../../api/blocks";
import { errorText } from "../../api/errors";
import { CheckIcon } from "../../components/Icons";
import { Modal } from "../../components/Modal";
import {
  BLOCK_OFFER_BODY,
  blockOfferAction,
  blockOfferTitle,
  reportSentAudience,
} from "../../core/reports";
import { notice } from "../../stores/dialogs";

// What the report dialog becomes once the report is in: it says so and
// offers a block of the message's author. Block acts at once and closes
// the dialog; a refusal is said here and the offer stays. Done, Escape,
// the close button and the scrim just close.
export function ReportSentModal({
  authorId,
  authorName,
  spaceName,
  onClose,
}: {
  authorId: string;
  authorName: string;
  spaceName: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [blocking, setBlocking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The guard against a second request, set at once.
  const blockingRef = useRef(false);
  // Whether the dialog is still open when the answer comes.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const block = async () => {
    if (blockingRef.current) return;
    blockingRef.current = true;
    setBlocking(true);
    setFailure(null);
    try {
      await setBlocked(queryClient, authorId, true);
    } catch (err) {
      if (!open.current) {
        notice({ title: "Couldn't block", body: errorText(err) });
        return;
      }
      blockingRef.current = false;
      setFailure(errorText(err));
      setBlocking(false);
      return;
    }
    if (open.current) onClose();
  };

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
        <>
          <button type="button" className="chip" onClick={onClose}>
            Done
          </button>
          <button
            type="button"
            className="primary danger"
            onClick={block}
            disabled={blocking}
            aria-busy={blocking || undefined}
          >
            {blocking ? "Blocking…" : blockOfferAction(authorName)}
          </button>
        </>
      }
    >
      <div className="report-sent">
        <p className="muted">{reportSentAudience(spaceName, authorName)}</p>
        <hr />
        <p>{blockOfferTitle(authorName)}</p>
        <p className="muted">{BLOCK_OFFER_BODY}</p>
        {failure && (
          <p className="error" role="alert">
            {failure}
          </p>
        )}
      </div>
    </Modal>
  );
}

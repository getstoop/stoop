import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAuthorShown } from "../../api/authors";
import { useBlocked } from "../../api/blocks";
import { chatClient } from "../../api/clients";
import { errorText } from "../../api/errors";
import { Avatar } from "../../components/Avatar";
import { Field } from "../../components/Field";
import { Modal } from "../../components/Modal";
import { PollPreview } from "../../components/PollPreview";
import { ReportSentModal } from "../../components/ReportSentModal";
import { fullDateTime, shortDateTime } from "../../core/dates";
import type { MentionMembers } from "../../core/mentions";
import { messagePreview } from "../../core/messagePreview";
import { isPollRow } from "../../core/polls";
import {
  capReportNote,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  reportAudience,
  reportNoteLength,
  reportOffersBlock,
  reportSentAudience,
} from "../../core/reports";
import type { Message } from "../../gen/stoop/chat/v1/message_pb";
import type { ReportReason } from "../../gen/stoop/chat/v1/report_pb";
import { notice } from "../../stores/dialogs";

// Report a message to the space's moderators: a copy of it, a reason
// (Send report stays off until one is picked), an optional note, and who
// will see it. Sent, the dialog says so in the form's place and offers a
// block of the author (ReportSentModal); with nobody to block (blocked
// already, a deleted account) or the dialog closed meanwhile, it closes
// and a notice says so. The answer is the same whether or not others
// reported it first. A refusal is said above the actions and leaves
// everything as chosen. Rendered on the body, so a transformed parent
// (the thread panel, the phone drawer) cannot place it.
export function ReportMessageModal({
  message,
  members,
  spaceName,
  onClose,
}: {
  message: Message;
  // The space's members, so the author is shown as their row shows them.
  members: MentionMembers;
  spaceName: string;
  onClose: () => void;
}) {
  const author = useAuthorShown(message.author, members);
  const authorName = author?.displayName || author?.username || "The author";
  const formId = useId();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // Whether a sent report offers a block, as things are when the answer
  // comes rather than when it was asked.
  const { data: blocked } = useBlocked();
  const offersBlock = useRef(false);
  offersBlock.current = reportOffersBlock(author, blocked);
  // The guard against a second request, set at once: state alone lets two
  // submits in one task both through.
  const sendingRef = useRef(false);
  // Whether the dialog is still open when the answer comes.
  const open = useRef(true);
  // The row Report was pressed on. A block swaps it for a placeholder,
  // and the button the focus would go back to goes with it: the row
  // takes the focus then.
  const [rowId] = useState(
    () => document.activeElement?.closest(".message")?.id ?? "",
  );
  useEffect(() => {
    // Set again on mount: StrictMode unmounts and mounts it once more.
    open.current = true;
    return () => {
      open.current = false;
      if (!rowId) return;
      // After the Modal's own cleanup has tried the opener.
      setTimeout(() => {
        if (document.activeElement === document.body)
          document.getElementById(rowId)?.focus({ preventScroll: true });
      });
    };
  }, [rowId]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (reason === null || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setFailure(null);
    try {
      await chatClient.reportMessage({
        messageId: message.id,
        reason,
        note: note.trim(),
      });
    } catch (err) {
      if (!open.current) {
        notice({ title: "Couldn't send the report", body: refusalText(err) });
        return;
      }
      sendingRef.current = false;
      setFailure(refusalText(err));
      setSending(false);
      return;
    }
    if (open.current && offersBlock.current) {
      setSent(true);
      return;
    }
    if (open.current) onClose();
    notice({ title: "Report sent" });
  };

  const created = message.createdAt
    ? timestampDate(message.createdAt)
    : undefined;

  return createPortal(
    // React carries a key from here up the component tree, portal or not:
    // Escape is marked handled so the side panel this list may sit in
    // stays open, and still reaches the Modal's own listener on window.
    // biome-ignore lint/a11y/noStaticElementInteractions: keys for the dialog it holds
    <div
      onKeyDown={(event) => {
        if (event.key === "Escape") event.preventDefault();
      }}
    >
      {sent ? (
        <ReportSentModal
          authorId={author?.id ?? ""}
          authorName={authorName}
          audience={reportSentAudience(spaceName, authorName)}
          onClose={onClose}
        />
      ) : (
        <Modal
          title="Report message"
          onClose={onClose}
          small
          footer={
            <>
              <button type="button" className="chip" onClick={onClose}>
                Cancel
              </button>
              <button
                type="submit"
                form={formId}
                className="primary"
                disabled={reason === null || sending}
                aria-busy={sending || undefined}
              >
                {sending ? "Sending…" : "Send report"}
              </button>
            </>
          }
        >
          <form
            id={formId}
            className="modal-form report-form"
            onSubmit={send}
            noValidate
          >
            <figure className="card report-quote">
              <Avatar
                name={authorName}
                fileId={message.author?.avatarFileId ?? ""}
                kind={message.author?.kind}
                size="small"
              />
              <figcaption className="report-quote-meta">
                <strong>{authorName}</strong>
                <span
                  className="muted small"
                  title={created ? fullDateTime(created) : undefined}
                >
                  {created ? shortDateTime(created) : ""}
                </span>
              </figcaption>
              <blockquote className="report-quote-text">
                {isPollRow(message) ? (
                  <PollPreview message={message} />
                ) : (
                  messagePreview(message)
                )}
              </blockquote>
            </figure>
            <fieldset className="report-reasons">
              <legend className="eyebrow">What is wrong with it?</legend>
              {REPORT_REASONS.map((item) => (
                <label
                  key={item.reason}
                  className={`option report-reason${reason === item.reason ? " selected" : ""}`}
                >
                  <input
                    type="radio"
                    name={formId}
                    value={item.reason}
                    checked={reason === item.reason}
                    disabled={sending}
                    onChange={() => {
                      setReason(item.reason);
                      setFailure(null);
                    }}
                  />
                  {item.label}
                </label>
              ))}
            </fieldset>
            <Field
              label="Note (optional)"
              counter={`${reportNoteLength(note)}/${REPORT_NOTE_MAX}`}
            >
              <textarea
                rows={2}
                value={note}
                placeholder="Anything the admins should know"
                readOnly={sending}
                onChange={(event) => {
                  setNote(capReportNote(event.target.value));
                  setFailure(null);
                }}
              />
            </Field>
            <p className="report-audience muted">
              {reportAudience(spaceName, authorName)}
            </p>
            {failure && (
              <p className="error" role="alert">
                {failure}
              </p>
            )}
          </form>
        </Modal>
      )}
    </div>,
    document.body,
  );
}

// What a refused report says: plain words for the limit and for a message
// gone meanwhile (deleted, or in a private channel the reader has left), and
// the server's own words for anything else.
function refusalText(err: unknown): string {
  if (err instanceof ConnectError) {
    if (err.code === Code.ResourceExhausted)
      return "You've sent too many reports in the last hour. Try again later.";
    if (err.code === Code.NotFound)
      return "This message is no longer available, so it can't be reported.";
  }
  return errorText(err);
}

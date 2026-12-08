import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAuthorShown } from "../../api/authors";
import { blockQuietly, useBlocked } from "../../api/blocks";
import { chatClient } from "../../api/clients";
import { errorText } from "../../api/errors";
import { Avatar } from "../../components/Avatar";
import { EventPreview } from "../../components/EventPreview";
import { Field } from "../../components/Field";
import { Modal } from "../../components/Modal";
import { PollPreview } from "../../components/PollPreview";
import { ReportAlsoBlock } from "../../components/ReportAlsoBlock";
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
  reportSentBlocked,
  reportSentBlockFailed,
  sendReportLabel,
} from "../../core/reports";
import { isEventCard } from "../../core/scheduledEvents";
import type { Message } from "../../gen/stoop/chat/v1/message_pb";
import type { ReportReason } from "../../gen/stoop/chat/v1/report_pb";
import { notice } from "../../stores/dialogs";

// Report a message to the space's moderators: a copy of it, a reason
// (Send report stays off until one is picked), an optional note, and who
// will see it, and an "Also block" box (off by default; left out when
// there is nobody to block: blocked already, a deleted account). Sent, the
// dialog says so in the form's place (ReportSentModal), after the block
// when the box was ticked; closed meanwhile, a notice says so instead. The
// answer is the same whether or not others reported it first. A refusal is said above the actions and leaves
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
  const queryClient = useQueryClient();
  const [alsoBlock, setAlsoBlock] = useState(false);
  // What the confirmation says once the report is in.
  const [sent, setSent] = useState<{
    blockLine: string | null;
    blockFailure: string | null;
  } | null>(null);
  // Whether the form has the block checkbox (nobody to block, or blocked
  // already: none). A block list not loaded yet shows it.
  const { data: blocked } = useBlocked();
  const offersBlock = reportOffersBlock(author, blocked);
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
    // The report is in; only now does a ticked box block.
    const ticked = offersBlock && alsoBlock;
    const blockFailure = ticked
      ? await blockQuietly(queryClient, author?.id ?? "")
      : null;
    const blockLine = !ticked
      ? null
      : blockFailure === null
        ? reportSentBlocked(authorName)
        : reportSentBlockFailed(authorName);
    if (open.current) {
      setSent({ blockLine, blockFailure });
      return;
    }
    notice({
      title: "Report sent",
      body: [blockLine, blockFailure].filter(Boolean).join(" ") || undefined,
    });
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
          audience={reportSentAudience(spaceName, authorName)}
          blockLine={sent.blockLine}
          blockFailure={sent.blockFailure}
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
                className={`primary${offersBlock && alsoBlock ? " danger" : ""}`}
                disabled={reason === null || sending}
                aria-busy={sending || undefined}
              >
                {sending
                  ? "Sending…"
                  : sendReportLabel(offersBlock && alsoBlock)}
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
                ) : isEventCard(message) ? (
                  <EventPreview message={message} />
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
            {offersBlock && (
              <ReportAlsoBlock
                name={authorName}
                checked={alsoBlock}
                disabled={sending}
                onChange={setAlsoBlock}
              />
            )}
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

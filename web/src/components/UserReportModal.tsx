import { ConnectError } from "@connectrpc/connect";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useBlocked } from "../api/blocks";
import { chatClient } from "../api/clients";
import { errorText } from "../api/errors";
import { useInstanceStatus, useUserProfile } from "../api/queries";
import {
  capReportNote,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  reportNoteLength,
} from "../core/reports";
import {
  USER_REPORT_PROMPT,
  userReportAudience,
  userReportOffersBlock,
  userReportRefusal,
  userReportSentAudience,
  userReportTitle,
} from "../core/userReports";
import type { ReportReason } from "../gen/stoop/chat/v1/report_pb";
import { notice } from "../stores/dialogs";
import { Avatar } from "./Avatar";
import { Field } from "./Field";
import { Modal } from "./Modal";
import { ReportSentModal } from "./ReportSentModal";

// Report a person to the server's admins from their profile: a reason
// (Send report stays off until one is picked), an optional note, and who
// will see it. Sent, the dialog says so in the form's place and offers a
// block of the person (ReportSentModal); with nobody to block (blocked
// already, a deleted account) or the dialog closed meanwhile, it closes
// and a notice says so. A refusal is said above the actions and leaves
// everything as chosen.
export function UserReportModal({
  userId,
  onClose,
}: {
  userId: string;
  onClose: () => void;
}) {
  const { data: profile } = useUserProfile(userId);
  const { data: status } = useInstanceStatus();
  const serverName = status?.instanceName || "this server";
  const name = profile?.displayName || profile?.username || "this person";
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
  offersBlock.current = userReportOffersBlock(profile, blocked);
  // The guard against a second request, set at once.
  const sendingRef = useRef(false);
  // Whether the dialog is still open when the answer comes.
  const open = useRef(true);
  useEffect(() => {
    // Set again on mount: StrictMode unmounts and mounts it once more.
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (reason === null || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setFailure(null);
    try {
      await chatClient.reportUser({ userId, reason, note: note.trim() });
    } catch (err) {
      const text =
        userReportRefusal(err instanceof ConnectError ? err.code : undefined) ??
        errorText(err);
      if (!open.current) {
        notice({ title: "Couldn't send the report", body: text });
        return;
      }
      sendingRef.current = false;
      setFailure(text);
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

  if (sent)
    return (
      <ReportSentModal
        authorId={userId}
        authorName={name}
        audience={userReportSentAudience(serverName, name)}
        onClose={onClose}
      />
    );

  return (
    <Modal
      title={userReportTitle(name)}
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
        {profile && (
          <figure className="card report-quote report-person">
            <Avatar
              name={name}
              fileId={profile.avatarFileId}
              kind={profile.kind}
              size="small"
            />
            <figcaption className="report-quote-meta">
              <strong>{name}</strong>
              <span className="muted small">@{profile.username}</span>
            </figcaption>
          </figure>
        )}
        <fieldset className="report-reasons">
          <legend className="eyebrow">{USER_REPORT_PROMPT}</legend>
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
          {userReportAudience(serverName, name)}
        </p>
        {failure && (
          <p className="error" role="alert">
            {failure}
          </p>
        )}
      </form>
    </Modal>
  );
}

import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Avatar } from "../../../components/Avatar";
import { BotMark } from "../../../components/BotMark";
import { ChannelName } from "../../../components/ChannelName";
import { DeletedMark } from "../../../components/DeletedMark";
import { PaperclipIcon } from "../../../components/Icons";
import { MessageBody } from "../../../components/MessageBody";
import { ReportFilings } from "../../../components/ReportFilings";
import { fullDateTime, shortDateTime } from "../../../core/dates";
import type { MentionMembers } from "../../../core/mentions";
import { reportCopyGone, reportOutsideChannel } from "../../../core/reports";
import type { MessageReport } from "../../../gen/stoop/chat/v1/report_pb";

// One open case: who wrote the message, where and when, the copy as it
// was reported (and as it reads now, when the author has edited it), who
// reported it and why, and what a moderator can do. View in channel is
// there only when the server sent the message's id; a private channel
// the moderator is not in says why there is none. A message the
// retention sweep took has nothing left to show or remove, so only
// Dismiss is offered.
export function ReportCard({
  report,
  members,
  myUserId,
  channelPrivate,
  busy,
  error,
  onView,
  onDismiss,
  onRemove,
}: {
  report: MessageReport;
  // The space's members, for the mentions in the copy.
  members: MentionMembers;
  myUserId?: string;
  channelPrivate: boolean;
  // An action on this case is waiting for the server.
  busy: boolean;
  error: string | null;
  onView: () => void;
  onDismiss: () => void;
  onRemove: () => void;
}) {
  const author = report.author;
  const authorName = author?.displayName || author?.username || "Someone";
  const sent = report.messageSentAt
    ? timestampDate(report.messageSentAt)
    : undefined;
  const gone = reportCopyGone(report);
  const outside = reportOutsideChannel(report);
  const edited = report.currentText !== undefined;
  const copy = (content: string, files: string[]) => (
    <>
      {content && (
        <div className="message-content">
          <MessageBody
            content={content}
            members={members}
            mentionsEntireChannel={false}
            mentionsHere={false}
            myUserId={myUserId}
            channelLinks={false}
          />
        </div>
      )}
      {files.length > 0 && (
        <ul className="report-files">
          {files.map((name, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two files may share a name
            <li key={index}>
              <PaperclipIcon />
              {name}
            </li>
          ))}
        </ul>
      )}
    </>
  );

  return (
    <section
      className="card report-card"
      aria-label={`Report on a message by ${authorName}`}
      data-report={report.id}
    >
      <header className="report-card-head">
        <Avatar
          name={authorName}
          fileId={author?.avatarFileId}
          kind={author?.kind}
          size="small"
        />
        <strong>
          {authorName}
          <BotMark kind={author?.kind} />
          <DeletedMark deleted={author?.deleted} />
        </strong>
        <span className="muted">
          in{" "}
          <ChannelName
            channel={{ name: report.channelName, private: channelPrivate }}
          />
          {sent && (
            <>
              {" · "}
              <time dateTime={sent.toISOString()} title={fullDateTime(sent)}>
                {shortDateTime(sent)}
              </time>
            </>
          )}
        </span>
      </header>
      {gone ? (
        <p className="report-copy report-copy-gone muted">
          This message is no longer kept on this server.
        </p>
      ) : edited ? (
        <>
          <div className="report-copy">
            <h4 className="eyebrow">As reported</h4>
            {copy(report.snapshotText, report.snapshotFiles)}
          </div>
          <div className="report-copy">
            <h4 className="eyebrow">As it reads now, edited since</h4>
            {copy(report.currentText ?? "", [])}
          </div>
        </>
      ) : (
        <div className="report-copy">
          {copy(report.snapshotText, report.snapshotFiles)}
        </div>
      )}
      <ReportFilings filings={report.filings} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="report-card-actions">
        <span className="report-card-way">
          {report.messageId ? (
            <button type="button" className="link" onClick={onView}>
              View in channel
            </button>
          ) : outside ? (
            <span className="muted small">
              You are not in this private channel, so there is no link to it.
            </span>
          ) : null}
        </span>
        <button
          type="button"
          className="chip"
          disabled={busy}
          onClick={onDismiss}
        >
          Dismiss
        </button>
        {!gone && (
          <button
            type="button"
            className="chip danger"
            disabled={busy}
            onClick={onRemove}
          >
            Remove message
          </button>
        )}
      </div>
    </section>
  );
}

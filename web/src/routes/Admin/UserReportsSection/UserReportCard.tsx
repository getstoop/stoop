import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Avatar } from "../../../components/Avatar";
import { ProfileLink } from "../../../components/ProfileLink";
import { ReportFilings } from "../../../components/ReportFilings";
import { earlierReportLines } from "../../../core/userReportQueue";
import type { UserReport } from "../../../gen/stoop/chat/v1/report_pb";

// One open case about a person: who they are, who reported them and
// why, what the same person was reported for in the last 90 days, and
// what an admin can do. The owner's account can't be deactivated, a
// deactivated one needs no second go (its badge says why) and a deleted
// one is gone with no profile left to view, so each is left only Dismiss.
export function UserReportCard({
  report,
  busy,
  error,
  onDismiss,
  onDeactivate,
}: {
  report: UserReport;
  // An action on this case is waiting for the server.
  busy: boolean;
  error: string | null;
  onDismiss: () => void;
  onDeactivate: () => void;
}) {
  const subject = report.subject;
  const name = subject?.displayName || subject?.username || "someone";
  const since = subject?.createdAt ? timestampDate(subject.createdAt) : null;
  const earlier = earlierReportLines(report);
  return (
    <section
      className="card report-card"
      aria-label={`Report on ${name}`}
      data-report={report.id}
    >
      <header className="report-card-head">
        <Avatar name={name} fileId={subject?.avatarFileId} size="medium" />
        <div className="user-report-who">
          <strong>
            {name}
            {subject?.owner ? (
              <span className="badge">owner</span>
            ) : (
              subject?.admin && <span className="badge">admin</span>
            )}
            {subject?.deleted ? (
              <span className="badge">deleted</span>
            ) : (
              subject?.deactivated && <span className="badge">deactivated</span>
            )}
          </strong>
          <span className="muted small">
            @{subject?.username}
            {since && (
              <>
                {" "}
                · Member since{" "}
                {since.toLocaleDateString(undefined, { dateStyle: "long" })}
              </>
            )}
          </span>
        </div>
        {subject && !subject.deleted && (
          <ProfileLink
            spaceId=""
            userId={subject.id}
            self={false}
            className="user-report-profile"
          >
            View profile
          </ProfileLink>
        )}
      </header>
      <ReportFilings filings={report.filings} />
      {earlier.length > 0 && (
        <div className="report-copy user-report-earlier">
          <h4 className="eyebrow">Earlier reports</h4>
          {earlier.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="report-card-actions">
        <span className="report-card-way muted small">
          {subject?.deleted
            ? "This account was deleted."
            : subject?.owner && "The owner's account can't be deactivated."}
        </span>
        <button
          type="button"
          className="chip"
          disabled={busy}
          onClick={onDismiss}
        >
          Dismiss
        </button>
        {!subject?.owner && !subject?.deactivated && !subject?.deleted && (
          <button
            type="button"
            className="chip danger"
            disabled={busy}
            onClick={onDeactivate}
          >
            Deactivate account
          </button>
        )}
      </div>
    </section>
  );
}

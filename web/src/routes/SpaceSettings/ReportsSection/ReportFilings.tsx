import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Avatar } from "../../../components/Avatar";
import { DeletedMark } from "../../../components/DeletedMark";
import { fullDateTime, shortDateTime } from "../../../core/dates";
import { reasonLabel } from "../../../core/reports";
import type { MessageReportFiling } from "../../../gen/stoop/chat/v1/report_pb";

// What a filing of a message and a filing of a person share: all that
// ReportFilings reads.
type Filing = Pick<
  MessageReportFiling,
  "reporter" | "reason" | "note" | "createdAt"
>;

// Who reported a message or a person and why, oldest first: each reporter with their
// reason, their note and when. A case whose reporters all deleted their
// accounts has no filings left and says so.
export function ReportFilings({ filings }: { filings: Filing[] }) {
  if (filings.length === 0) {
    return (
      <p className="report-filings-none muted small">
        Whoever reported this has since deleted their account.
      </p>
    );
  }
  return (
    <div className="report-filings">
      <h4 className="eyebrow">
        Reported by {filings.length}{" "}
        {filings.length === 1 ? "person" : "people"}
      </h4>
      <ul>
        {filings.map((filing) => {
          const name =
            filing.reporter?.displayName || filing.reporter?.username || "…";
          const at = filing.createdAt
            ? timestampDate(filing.createdAt)
            : undefined;
          return (
            <li key={filing.reporter?.id ?? name} className="report-filing">
              <Avatar
                name={name}
                fileId={filing.reporter?.avatarFileId}
                kind={filing.reporter?.kind}
                size="small"
              />
              <strong>
                {name}
                <DeletedMark deleted={filing.reporter?.deleted} />
              </strong>
              <span className="badge">{reasonLabel(filing.reason)}</span>
              {filing.note && (
                <span className="report-filing-note muted">{filing.note}</span>
              )}
              {at && (
                <time
                  className="report-filing-time muted small"
                  dateTime={at.toISOString()}
                  title={fullDateTime(at)}
                >
                  {shortDateTime(at)}
                </time>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

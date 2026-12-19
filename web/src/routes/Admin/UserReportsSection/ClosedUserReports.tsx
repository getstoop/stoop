import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useMemo } from "react";
import { Avatar } from "../../../components/Avatar";
import { DataTable, type TableColumn } from "../../../components/DataTable";
import { DeletedMark } from "../../../components/DeletedMark";
import { ReportFilings } from "../../../components/ReportFilings";
import { dateAndTime, shortDateTime } from "../../../core/dates";
import { reactivationOffer } from "../../../core/userReportQueue";
import {
  type UserReport,
  UserReportStatus,
} from "../../../gen/stoop/chat/v1/report_pb";

const personName = (person: UserReport["subject"] | UserReport["closedBy"]) =>
  person?.displayName || person?.username || "";

// The closed cases, in the order the server sends them (the latest closed
// first): the person, how it ended, who closed
// it and when. Opening a row shows who reported them and why, and for a
// deactivation whose account is still off, the way to turn it back on.
export function ClosedUserReports({
  reports,
  busy,
  errors,
  onReactivate,
}: {
  reports: UserReport[] | undefined;
  busy: ReadonlySet<string>;
  // What the server said to each case's last failed reactivation.
  errors: Readonly<Record<string, string>>;
  onReactivate: (report: UserReport) => void;
}) {
  const columns = useMemo<TableColumn<UserReport>[]>(
    () => [
      {
        id: "person",
        header: "Person",
        accessorFn: (report) => personName(report.subject).toLowerCase(),
        sortFn: "text",
        cell: ({ row: { original: report } }) => (
          <span className="user-report-person">
            <Avatar
              name={personName(report.subject)}
              fileId={report.subject?.avatarFileId}
              size="small"
            />
            <span>
              <strong>
                {personName(report.subject)}
                <DeletedMark deleted={report.subject?.deleted} />
              </strong>
              <span className="dt-subline muted small">
                @{report.subject?.username}
              </span>
            </span>
          </span>
        ),
      },
      {
        id: "outcome",
        header: "Outcome",
        accessorFn: (report) => report.status,
        meta: { width: 140 },
        cell: ({ row: { original: report } }) =>
          report.status === UserReportStatus.DEACTIVATED ? (
            <span className="badge danger">Deactivated</span>
          ) : (
            <span className="badge">Dismissed</span>
          ),
      },
      {
        id: "closedBy",
        header: "Closed by",
        accessorFn: (report) => personName(report.closedBy).toLowerCase(),
        sortFn: "text",
        meta: { width: "20%" },
        cell: ({ row: { original: report } }) =>
          personName(report.closedBy) ? (
            <>
              {personName(report.closedBy)}
              <DeletedMark deleted={report.closedBy?.deleted} />
            </>
          ) : (
            <span className="muted">Deleted account</span>
          ),
      },
      {
        id: "when",
        header: "When",
        accessorFn: (report) =>
          report.closedAt ? timestampDate(report.closedAt).getTime() : 0,
        meta: { width: 150 },
        cell: ({ row: { original: report } }) => {
          if (!report.closedAt) return null;
          const at = timestampDate(report.closedAt);
          return (
            <span className="muted" title={dateAndTime(at)}>
              {shortDateTime(at)}
            </span>
          );
        },
      },
    ],
    [],
  );

  return (
    <DataTable
      rows={reports}
      columns={columns}
      rowId={(report) => report.id}
      noun={["report", "reports"]}
      empty="No closed reports in the last 90 days."
      rowProps={(report) => ({ "data-report": report.id })}
      detail={{
        canExpand: () => true,
        label: (report) => `Who reported ${personName(report.subject)}`,
        render: (report) => {
          const offer = reactivationOffer(
            report.status,
            !!report.subject?.deactivated,
            !!report.subject?.deleted,
            personName(report.subject),
          );
          return (
            <>
              <ReportFilings filings={report.filings} />
              {offer && (
                <div className="user-report-reactivate">
                  <span className="muted small">{offer.text}</span>
                  {offer.canReactivate && (
                    <button
                      type="button"
                      className="chip"
                      disabled={busy.has(report.id)}
                      onClick={() => onReactivate(report)}
                    >
                      Reactivate account
                    </button>
                  )}
                  {errors[report.id] && (
                    <p className="error" role="alert">
                      {errors[report.id]}
                    </p>
                  )}
                </div>
              )}
            </>
          );
        },
      }}
    />
  );
}

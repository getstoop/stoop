import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useMemo } from "react";
import { DataTable, type TableColumn } from "../../../components/DataTable";
import { ReportFilings } from "../../../components/ReportFilings";
import { dateAndTime, shortDateTime } from "../../../core/dates";
import { reportCopyGone, reportPreview } from "../../../core/reports";
import {
  type MessageReport,
  MessageReportStatus,
} from "../../../gen/stoop/chat/v1/report_pb";

const personName = (person: MessageReport["author"]) =>
  person?.displayName || person?.username || "";

// The closed cases, newest first: the message, its author, how it ended,
// who closed it (the author, when they deleted it themselves) and when.
// Opening a row shows who reported it and why.
export function ClosedReports({
  reports,
}: {
  reports: MessageReport[] | undefined;
}) {
  const columns = useMemo<TableColumn<MessageReport>[]>(
    () => [
      {
        id: "message",
        header: "Message",
        enableSorting: false,
        cell: ({ row: { original: report } }) =>
          reportCopyGone(report) ? (
            <span className="muted">No longer kept</span>
          ) : (
            <span className="dt-truncate" title={reportPreview(report)}>
              {reportPreview(report)}
            </span>
          ),
      },
      {
        id: "author",
        header: "Author",
        accessorFn: (report) => personName(report.author).toLowerCase(),
        sortFn: "text",
        meta: { width: "16%" },
        cell: ({ row: { original: report } }) =>
          personName(report.author) || (
            <span className="muted">Deleted account</span>
          ),
      },
      {
        id: "outcome",
        header: "Outcome",
        accessorFn: (report) => report.status,
        meta: { width: 120 },
        cell: ({ row: { original: report } }) =>
          report.status === MessageReportStatus.REMOVED ? (
            <span className="badge danger">Removed</span>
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
        cell: ({ row: { original: report } }) => {
          const name = personName(report.closedBy);
          if (!name) return <span className="muted">Deleted account</span>;
          const byAuthor =
            !!report.author && report.closedBy?.id === report.author.id;
          return (
            <>
              {name}
              {byAuthor && <span className="muted"> (the author)</span>}
            </>
          );
        },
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
        label: (report) =>
          `Who reported the message by ${personName(report.author) || "a deleted account"}`,
        render: (report) => <ReportFilings filings={report.filings} />,
      }}
    />
  );
}

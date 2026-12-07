import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { chatClient, instanceClient } from "../../../api/clients";
import { errorText } from "../../../api/errors";
import { refetchMatching } from "../../../api/stale";
import {
  USER_REPORTS_KEY,
  USER_REPORTS_PAGE,
  useOpenUserReports,
  userReportsQuery,
} from "../../../api/userReports";
import { openChipLabel } from "../../../core/userReportQueue";
import {
  type UserReport,
  UserReportOutcome,
} from "../../../gen/stoop/chat/v1/report_pb";
import { confirm, notice } from "../../../stores/dialogs";
import { ClosedUserReports } from "./ClosedUserReports";
import { UserReportCard } from "./UserReportCard";

function LatestOnly() {
  return <p className="muted small">Showing the latest {USER_REPORTS_PAGE}.</p>;
}

// Server admin → Reports: the people members reported to the server's
// admins. Open cases are cards to dismiss or deactivate; closed ones a
// table of how each ended. Cases about the reader are never sent. The
// open list is the one the rail's dot and the tab's count read.
export function UserReportsSection() {
  const queryClient = useQueryClient();
  const [closed, setClosed] = useState(false);
  const open = useOpenUserReports(true);
  const closedList = useQuery({ ...userReportsQuery(true), enabled: closed });
  const {
    data: reports,
    error: listError,
    refetch: retry,
  } = closed ? closedList : open;
  // The cases an action is out for, and the last one that failed.
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  // What the server said to each case's last failed action.
  const [failed, setFailed] = useState<Readonly<Record<string, string>>>({});
  const openCount = open.data?.length ?? 0;

  // Runs an action on a case; after it, whether it failed or not, both
  // lists and the accounts list are read again, since the case may have
  // closed or gone meanwhile.
  const act = async (report: UserReport, run: () => Promise<unknown>) => {
    setBusy((ids) => new Set(ids).add(report.id));
    setFailed(({ [report.id]: _, ...rest }) => rest);
    let said = "";
    try {
      await run();
    } catch (err) {
      said = errorText(err);
      setFailed((all) => ({ ...all, [report.id]: said }));
    }
    await Promise.all([
      refetchMatching(queryClient, USER_REPORTS_KEY),
      refetchMatching(queryClient, ["instance-users"]),
    ]);
    // Another admin may have closed the case meanwhile: its card is gone
    // now, and with it the line under it, so the sentence is a notice.
    const stillOpen = queryClient
      .getQueryData<UserReport[]>(userReportsQuery(false).queryKey)
      ?.some((other) => other.id === report.id);
    if (said && !stillOpen) {
      await notice({ title: "Couldn't update the report", body: said });
    }
    setBusy((ids) => {
      const next = new Set(ids);
      next.delete(report.id);
      return next;
    });
  };

  const resolve = async (report: UserReport, outcome: UserReportOutcome) => {
    if (outcome === UserReportOutcome.DEACTIVATE) {
      const ok = await confirm({
        title: `Deactivate @${report.subject?.username}?`,
        body: "They'll be signed out everywhere and can't log in until reactivated. Their messages stay, and the report closes.",
        action: "Deactivate",
        danger: true,
      });
      if (!ok) return;
    }
    await act(report, () =>
      chatClient.resolveUserReport({ reportId: report.id, outcome }),
    );
  };

  const reactivate = (report: UserReport) =>
    act(report, () =>
      instanceClient.setUserActive({
        userId: report.subject?.id ?? "",
        active: true,
      }),
    );

  const show = (wantClosed: boolean) => {
    setClosed(wantClosed);
    setFailed({});
  };

  return (
    <div className="reports-section">
      <div className="reports-views">
        <button
          type="button"
          className={`chip ${closed ? "" : "active"}`}
          aria-pressed={!closed}
          onClick={() => show(false)}
        >
          {openChipLabel(openCount)}
        </button>
        <button
          type="button"
          className={`chip ${closed ? "active" : ""}`}
          aria-pressed={closed}
          onClick={() => show(true)}
        >
          Closed
        </button>
      </div>
      {listError && !reports ? (
        <div className="reports-failed">
          <p className="error" role="alert">
            Couldn't load the reports: {errorText(listError)}
          </p>
          <button type="button" className="chip" onClick={() => retry()}>
            Try again
          </button>
        </div>
      ) : closed ? (
        <>
          <ClosedUserReports
            reports={reports}
            busy={busy}
            errors={failed}
            onReactivate={reactivate}
          />
          {reports?.length === USER_REPORTS_PAGE && <LatestOnly />}
          <p className="hint">
            Closed reports are kept for 90 days. Selecting a row shows who
            reported the person and why.
          </p>
        </>
      ) : !reports ? (
        <p className="muted">Loading…</p>
      ) : reports.length === 0 ? (
        <p className="muted">Nothing is waiting for review.</p>
      ) : (
        <>
          {reports.length === USER_REPORTS_PAGE && <LatestOnly />}
          {reports.map((report) => (
            <UserReportCard
              key={report.id}
              report={report}
              busy={busy.has(report.id)}
              error={failed[report.id] ?? null}
              onDismiss={() => resolve(report, UserReportOutcome.DISMISS)}
              onDeactivate={() => resolve(report, UserReportOutcome.DEACTIVATE)}
            />
          ))}
        </>
      )}
    </div>
  );
}

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { channelNameText } from "../../../api/channels";
import { chatClient } from "../../../api/clients";
import { errorText } from "../../../api/errors";
import { useChannels, useMe, useMembers } from "../../../api/queries";
import { messageSearch } from "../../../api/shareLinks";
import { mentionMembers } from "../../../core/mentions";
import { canDeleteAnyMessage } from "../../../core/permissions";
import { reportOutsideChannel } from "../../../core/reports";
import {
  type MessageReport,
  MessageReportOutcome,
} from "../../../gen/stoop/chat/v1/report_pb";
import type { Space } from "../../../gen/stoop/chat/v1/space_pb";
import { confirm } from "../../../stores/dialogs";
import { ClosedReports } from "./ClosedReports";
import { ReportCard } from "./ReportCard";

// The cases a page holds: the server's most. There is no paging: open
// cases are few, and closed ones are kept for 90 days.
const PAGE = 100;

// Both lists of a space; ReportsChanged asks for them again (api/ws.ts).
const reportsKey = (spaceId: string) => ["reports", spaceId];

// Space settings → Reports: the messages members reported to the space's
// moderators (messages.moderate). Open cases are cards to remove or
// dismiss; closed ones a table of how each ended. Cases about the
// reader's own messages are never sent.
export function ReportsSection({ space }: { space: Space }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [closed, setClosed] = useState(false);
  const moderates = canDeleteAnyMessage(space);
  const { data: reports } = useQuery({
    queryKey: [...reportsKey(space.id), closed ? "closed" : "open"],
    queryFn: async () =>
      (
        await chatClient.listMessageReports({
          spaceId: space.id,
          closed,
          limit: PAGE,
        })
      ).reports,
    enabled: moderates,
  });
  const { data: channels } = useChannels(space.id);
  const { data: memberList } = useMembers(space.id);
  const members = useMemo(() => mentionMembers(memberList), [memberList]);
  const { data: me } = useMe();
  // The case an action is out for, and the last one that failed.
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(
    null,
  );

  // A lock for a private channel: one in the reader's list, or one the
  // server gave no way into.
  const channelOf = (report: MessageReport) => ({
    name: report.channelName,
    private:
      reportOutsideChannel(report) ||
      !!channels?.find((channel) => channel.id === report.channelId)?.private,
  });

  const resolve = async (
    report: MessageReport,
    outcome: MessageReportOutcome,
  ) => {
    if (outcome === MessageReportOutcome.REMOVE) {
      const ok = await confirm({
        title: "Remove this message?",
        body: `It is deleted from ${channelNameText(channelOf(report))} for everyone, and the report closes.`,
        action: "Remove",
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(report.id);
    setFailed(null);
    try {
      await chatClient.resolveMessageReport({ reportId: report.id, outcome });
      // The count on the nav and the space menu, and both lists.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["spaces"] }),
        queryClient.invalidateQueries({ queryKey: reportsKey(space.id) }),
      ]);
    } catch (err) {
      setFailed({ id: report.id, text: errorText(err) });
    } finally {
      setBusy(null);
    }
  };

  if (!moderates) return null;
  return (
    <div className="reports-section">
      <div className="reports-views">
        <button
          type="button"
          className={`chip ${closed ? "" : "active"}`}
          aria-pressed={!closed}
          onClick={() => setClosed(false)}
        >
          {space.openReportCount > 0
            ? `Open · ${space.openReportCount}`
            : "Open"}
        </button>
        <button
          type="button"
          className={`chip ${closed ? "active" : ""}`}
          aria-pressed={closed}
          onClick={() => setClosed(true)}
        >
          Closed
        </button>
      </div>
      {closed ? (
        <>
          <ClosedReports reports={reports} />
          <p className="hint">
            Closed reports are kept for 90 days. Selecting a row shows who
            reported it and why.
          </p>
        </>
      ) : !reports ? (
        <p className="muted">Loading…</p>
      ) : reports.length === 0 ? (
        <p className="muted">Nothing is waiting for review.</p>
      ) : (
        reports.map((report) => (
          <ReportCard
            key={report.id}
            report={report}
            members={members}
            myUserId={me?.id}
            channelPrivate={channelOf(report).private}
            busy={busy === report.id}
            error={failed?.id === report.id ? failed.text : null}
            onView={() =>
              navigate({
                to: "/s/$spaceId/c/$channelId",
                params: { spaceId: space.id, channelId: report.channelId },
                search: messageSearch(report.messageId),
              })
            }
            onDismiss={() => resolve(report, MessageReportOutcome.DISMISS)}
            onRemove={() => resolve(report, MessageReportOutcome.REMOVE)}
          />
        ))
      )}
    </div>
  );
}

import {
  USER_REPORT_PROMPT,
  userReportAudience,
  userReportSentAudience,
  userReportTitle,
} from "@stoop/core/userReports";
import type { PublicProfile } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { useRef } from "react";
import { reportUser } from "../../api/reports";
import Sheet from "../../components/Sheet";
import type { SavedServer } from "../../servers";
import { userReportFailure } from "../Channel/reportRefusal";
import ReportSheet, { type ReportedPerson, type ReportSheetHandle } from "../Channel/ReportSheet";

// Report <name>, from a profile's menu: the report sheet (ReportSheet)
// under a scrim of its own, saying the server's admins will see it, and
// sending ReportUser. Sent, it offers a block of the person, which does
// what a block from the profile does (`block`, useProfileActions).
export default function ProfileReportSheet({
  server,
  token,
  profile,
  name,
  block,
  onSent,
  onLateFailure,
  onClose,
}: {
  server: SavedServer;
  token: string;
  profile: PublicProfile;
  name: string;
  block: (person: ReportedPerson) => Promise<void>;
  onSent: () => void;
  onLateFailure: (text: string) => void;
  onClose: () => void;
}) {
  const sheet = useRef<ReportSheetHandle>(null);
  return (
    <Sheet
      label={userReportTitle(name)}
      closeTestID="user-report-close"
      onClose={onClose}
      instead={{
        render: (shown) => (
          <ReportSheet
            ref={sheet}
            shown={shown}
            title={userReportTitle(name)}
            prompt={USER_REPORT_PROMPT}
            audience={userReportAudience(server.name, name)}
            sentAudience={userReportSentAudience(server.name, name)}
            testPrefix="user-report"
            serverId={server.id}
            person={profile}
            personName={name}
            send={(reason, note) => reportUser(server.origin, token, profile.id, reason, note)}
            refusal={userReportFailure}
            block={block}
            onSent={onSent}
            onLateFailure={onLateFailure}
            onClose={onClose}
          />
        ),
        dismiss: () => sheet.current?.dismiss(),
      }}
    >
      {null}
    </Sheet>
  );
}

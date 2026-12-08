import {
  USER_REPORT_PROMPT,
  userReportAudience,
  userReportSentAudience,
  userReportTitle,
} from "@stoop/core/userReports";
import type { PublicProfile } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { forwardRef } from "react";
import type { SharedValue } from "react-native-reanimated";
import { reportUser } from "../../api/reports";
import type { SavedServer } from "../../servers";
import { userReportFailure } from "../Channel/reportRefusal";
import ReportSheet, { type ReportedPerson, type ReportSheetHandle } from "../Channel/ReportSheet";

export type ProfileReportHandle = ReportSheetHandle;

// Report <name>, from a profile's menu: the report sheet (ReportSheet)
// in the menu's place (ProfileMenu `instead`), saying the server's admins
// will see it, and sending ReportUser. Sent, it offers a block of the
// person, which does what a block from the profile does (`block`,
// useProfileActions).
export default forwardRef<
  ProfileReportHandle,
  {
    shown: SharedValue<number>;
    server: SavedServer;
    token: string;
    profile: PublicProfile;
    name: string;
    block: (person: ReportedPerson) => Promise<void>;
    onSent: () => void;
    onLateFailure: (text: string) => void;
    onClose: () => void;
  }
>(function ProfileReportSheet({ shown, server, token, profile, name, block, onSent, onLateFailure, onClose }, ref) {
  return (
    <ReportSheet
      ref={ref}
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
  );
});

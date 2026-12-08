import type { PublicProfile } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { useRef, useState } from "react";
import { BlockIcon, CopyIcon, FlagIcon } from "../../components/Icons";
import MenuSheet, { type MenuSheetItem } from "../../components/MenuSheet";
import type { SavedServer } from "../../servers";
import { useTheme } from "../../theme";
import type { ReportedPerson } from "../Channel/ReportSheet";
import ProfileReportSheet, { type ProfileReportHandle } from "./ProfileReportSheet";

// The rest of what a profile offers. What is picked runs once the sheet
// has gone: on iOS an alert over a modal goes with it. Report is the
// exception: it puts the report sheet in the menu's place, under the
// same modal and scrim (`instead`, as the message menu does), so no
// modal opens while another is still going.
export default function ProfileMenu({
  blocked,
  report,
  onCopyMention,
  onBlock,
  onUnblock,
  onClose,
}: {
  // Undefined on the reader's own, or until it is known: no such item.
  blocked: boolean | undefined;
  // Offered only where core/userReports canReportUser allows: not on the
  // reader's own, a bot's or a deleted account.
  report:
    | {
        server: SavedServer;
        token: string;
        profile: PublicProfile;
        name: string;
        block: (person: ReportedPerson) => Promise<void>;
        onSent: (text: string) => void;
        onLateFailure: (text: string) => void;
      }
    | undefined;
  onCopyMention: () => void;
  onBlock: () => void;
  onUnblock: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [reporting, setReporting] = useState(false);
  const reportSheet = useRef<ProfileReportHandle>(null);
  const picked = useRef<(() => void) | null>(null);
  const pick = (action: () => void) => () => {
    picked.current = action;
  };
  const items: MenuSheetItem[] = [
    { label: "Copy mention", icon: <CopyIcon color={theme.textMuted} size={22} />, onPress: pick(onCopyMention) },
  ];
  if (report) {
    items.push({
      label: "Report",
      icon: <FlagIcon color={theme.textMuted} size={22} />,
      testID: "profile-report",
      stays: true,
      onPress: () => setReporting(true),
    });
  }
  if (blocked !== undefined) {
    items.push({
      label: blocked ? "Unblock" : "Block",
      icon: <BlockIcon color={blocked ? theme.textMuted : theme.danger} size={22} />,
      onPress: pick(blocked ? onUnblock : onBlock),
    });
  }
  return (
    <MenuSheet
      label="Profile actions"
      closeTestID="profile-menu-close"
      items={items}
      instead={
        reporting && report
          ? {
              render: (shown) => <ProfileReportSheet ref={reportSheet} shown={shown} {...report} onClose={onClose} />,
              dismiss: () => reportSheet.current?.dismiss(),
            }
          : undefined
      }
      onClose={() => {
        onClose();
        picked.current?.();
      }}
    />
  );
}

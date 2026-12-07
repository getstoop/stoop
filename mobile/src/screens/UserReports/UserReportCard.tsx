import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { UserReport } from "@stoop/gen/stoop/chat/v1/report_pb";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Avatar from "../../components/Avatar";
import Badge from "../../components/Badge";
import { ChevronRightIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import { longDate } from "../Profile/profileRules";
import { CARD_PAD } from "../Reports/ReportCopy";
import ReportFilings from "../Reports/ReportFilings";
import { canDeactivate, earlierReportsLine, subjectName, subjectRole } from "./userReportRules";

const AVATAR = 36;

// One open case about a person, as the Reports mockup has it: the person
// (a press opens their profile), who reported them and why, what the
// server says of their last 90 days, then what the admin can do. The
// owner and an account deactivated already get Dismiss alone. While an
// action on the case is out both buttons are off; one that failed is
// said on the card.
export default memo(function UserReportCard({
  report,
  origin,
  token,
  busy,
  error,
  onProfile,
  onDismiss,
  onDeactivate,
}: {
  report: UserReport;
  origin: string;
  token: string;
  busy: boolean;
  error: string | null;
  onProfile: (report: UserReport) => void;
  onDismiss: (report: UserReport) => void;
  onDeactivate: (report: UserReport) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const subject = report.subject;
  const name = subjectName(subject);
  const role = subjectRole(subject);
  const since = subject?.createdAt ? `Member since ${longDate(timestampDate(subject.createdAt))}` : "";
  const handle = [subject ? `@${subject.username}` : "", since].filter(Boolean).join(" · ");
  const earlier = earlierReportsLine(report);
  const deactivate = canDeactivate(subject);

  return (
    <View style={styles.card} testID="user-report-card">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[`Report on ${name}`, role, subject?.deactivated ? "deactivated" : "", handle]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint="Opens their profile"
        onPress={() => onProfile(report)}
        testID="user-report-person"
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <Avatar name={name} fileId={subject?.avatarFileId ?? ""} origin={origin} token={token} size={AVATAR} />
        <View style={styles.who}>
          <View style={styles.nameLine}>
            <Text style={styles.name} numberOfLines={1}>
              {name}
            </Text>
            {!!role && <Badge words={role} />}
            {subject?.deactivated && <Badge words="deactivated" />}
          </View>
          <Text style={styles.muted} numberOfLines={1}>
            {handle}
          </Text>
        </View>
        <ChevronRightIcon color={theme.textMuted} />
      </Pressable>
      <ReportFilings filings={report.filings} />
      {!!earlier && <Text style={styles.muted}>{earlier}</Text>}
      {subject?.owner && <Text style={styles.muted}>The owner's account can't be deactivated.</Text>}
      {error && (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => onDismiss(report)}
          testID="user-report-dismiss"
          style={({ pressed }) => [styles.button, styles.dismiss, busy && styles.off, pressed && styles.pressed]}
        >
          <Text style={styles.dismissText}>Dismiss</Text>
        </Pressable>
        {deactivate && (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() => onDeactivate(report)}
            testID="user-report-deactivate"
            style={({ pressed }) => [styles.button, styles.deactivate, busy && styles.off, pressed && styles.pressed]}
          >
            <Text style={styles.deactivateText} numberOfLines={1} adjustsFontSizeToFit>
              Deactivate account
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
});

// As the space's ReportCard.
function makeStyles(theme: Theme) {
  return StyleSheet.create({
    card: {
      gap: 12,
      padding: CARD_PAD,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: tokens.radiusLg,
      backgroundColor: theme.panel,
    },
    head: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    who: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    nameLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    name: {
      flexShrink: 1,
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
    muted: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    error: {
      color: theme.danger,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    actions: {
      flexDirection: "row",
      gap: 8,
    },
    button: {
      flex: 1,
      height: 44,
      paddingHorizontal: 8,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderRadius: tokens.radiusMd,
    },
    dismiss: {
      borderColor: theme.border,
      backgroundColor: theme.raised,
    },
    dismissText: {
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
    deactivate: {
      borderColor: theme.danger,
      backgroundColor: theme.dangerSoft,
    },
    deactivateText: {
      color: theme.danger,
      fontSize: tokens.textBody,
      fontWeight: "600",
    },
    off: {
      opacity: tokens.disabled,
    },
    pressed: {
      opacity: 0.7,
    },
  });
}

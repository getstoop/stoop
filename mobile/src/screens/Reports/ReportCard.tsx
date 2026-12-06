import { timestampDate } from "@bufbuild/protobuf/wkt";
import { shortDateTime } from "@stoop/core/dates";
import { reportCopyGone, reportOutsideChannel } from "@stoop/core/reports";
import type { MessageReport } from "@stoop/gen/stoop/chat/v1/report_pb";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { authorName } from "../../api/authors";
import Avatar from "../../components/Avatar";
import { LockIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import ReportCopy, { CARD_PAD } from "./ReportCopy";
import ReportFilings from "./ReportFilings";

const AVATAR = 24;

// One open case, as web's ReportCard and the Reports mockup have it: who
// wrote the message, in which channel (a lock for a private one) and
// when; the copy as it was reported, and as it reads now when the author
// has edited it since; who reported it and why; then what the moderator
// can do. View in channel is there only when the server sent the
// message's id; a private channel the moderator is not in says why there
// is none. A message the retention sweep took has nothing left to show
// or remove, so only Dismiss is offered. While an action on the case is
// out both buttons are off, so a second press sends nothing; one that
// failed is said on the card.
export default memo(function ReportCard({
  report,
  channelPrivate,
  myUserId,
  origin,
  token,
  busy,
  error,
  onView,
  onDismiss,
  onRemove,
}: {
  report: MessageReport;
  channelPrivate: boolean;
  myUserId: string;
  origin: string;
  token: string;
  // An action on this case is waiting for the server.
  busy: boolean;
  error: string | null;
  onView: (report: MessageReport) => void;
  onDismiss: (report: MessageReport) => void;
  onRemove: (report: MessageReport) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const author = report.author;
  const name = authorName(author);
  const sent = report.messageSentAt ? shortDateTime(timestampDate(report.messageSentAt)) : "";
  const gone = reportCopyGone(report);
  const outside = reportOutsideChannel(report);
  const edited = report.currentText !== undefined;
  const where = `${channelPrivate ? "" : "# "}${report.channelName}${sent ? ` · ${sent}` : ""}`;

  return (
    <View style={styles.card} testID="report-card">
      <View
        style={styles.head}
        accessible
        accessibilityRole="header"
        accessibilityLabel={`Report on a message by ${name}, in ${report.channelName}${channelPrivate ? ", private" : ""}${sent ? `, ${sent}` : ""}`}
      >
        <Avatar name={name} fileId={author?.avatarFileId ?? ""} origin={origin} token={token} size={AVATAR} />
        <Text style={styles.author} numberOfLines={1}>
          {name}
          {author?.deleted && <Text style={styles.muted}> (deleted)</Text>}
        </Text>
        <View style={styles.where}>
          {channelPrivate && <LockIcon color={theme.textMuted} size={12} />}
          <Text style={styles.whereText} numberOfLines={1}>
            {where}
          </Text>
        </View>
      </View>
      {gone ? (
        <Text style={styles.gone}>This message is no longer kept on this server.</Text>
      ) : edited ? (
        <>
          <ReportCopy
            heading="As reported"
            text={report.snapshotText}
            files={report.snapshotFiles}
            myUserId={myUserId}
          />
          <ReportCopy heading="As it reads now, edited since" text={report.currentText ?? ""} files={[]} myUserId={myUserId} />
        </>
      ) : (
        <ReportCopy text={report.snapshotText} files={report.snapshotFiles} myUserId={myUserId} />
      )}
      <ReportFilings filings={report.filings} />
      {error && (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {report.messageId ? (
        <Pressable
          accessibilityRole="link"
          accessibilityHint="Opens the channel at this message"
          onPress={() => onView(report)}
          testID="report-view"
          style={({ pressed }) => [styles.view, pressed && styles.pressed]}
        >
          <Text style={styles.viewText}>View in channel</Text>
        </Pressable>
      ) : outside ? (
        <Text style={styles.outside}>You are not in this private channel, so there is no link to it.</Text>
      ) : null}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => onDismiss(report)}
          testID="report-dismiss"
          style={({ pressed }) => [styles.button, styles.dismiss, busy && styles.off, pressed && styles.pressed]}
        >
          <Text style={styles.dismissText}>Dismiss</Text>
        </Pressable>
        {!gone && (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() => onRemove(report)}
            testID="report-remove"
            style={({ pressed }) => [styles.button, styles.remove, busy && styles.off, pressed && styles.pressed]}
          >
            <Text style={styles.removeText}>Remove message</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
});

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
      gap: 8,
    },
    author: {
      flexShrink: 1,
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    muted: {
      color: theme.textMuted,
      fontWeight: "400",
    },
    where: {
      flexShrink: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    whereText: {
      flexShrink: 1,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    gone: {
      color: theme.textMuted,
      fontSize: tokens.textBody,
      fontStyle: "italic",
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
    error: {
      color: theme.danger,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    view: {
      alignSelf: "flex-start",
      minHeight: 44,
      justifyContent: "center",
    },
    viewText: {
      color: theme.accent,
      fontSize: tokens.textBody,
    },
    outside: {
      color: theme.textMuted,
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
    remove: {
      borderColor: theme.danger,
      backgroundColor: theme.dangerSoft,
    },
    removeText: {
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

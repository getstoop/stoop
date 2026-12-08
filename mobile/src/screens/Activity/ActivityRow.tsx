import { timestampDate } from "@bufbuild/protobuf/wkt";
import { activityTime, activityVerb } from "@stoop/core/activity";
import { splitPreview } from "@stoop/core/activityPreview";
import { type ActivityItem, ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Avatar from "../../components/Avatar";
import { MutedIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import KindGlyph from "./KindGlyph";

const AVATAR = 40;

// One thing that happened to you, as web's ActivityRow: who did it, with
// the kind on their avatar's corner; what they did and where on one
// line, with when at its end; and two lines of the message, your handle
// (or @channel, @here) lit while it is new. A new row is a card; a read
// one is flat with a rule under it, the first of its day carrying the
// day, so its time needs only the time of day. A direct message names no
// place, the verb already does. A press opens where it happened. A
// report (a message reported in a space the reader moderates) has a flag
// on the reporter's avatar and reads "reported a message" with the
// space's name and "Reports" beside it, never a channel, since it
// carries none; a press opens that space's Reports. Its preview is the
// case's copy, and with none (the server's retention emptied it) there
// is no preview line. A report about a person, to a server admin, has
// the flag too and reads "reported a person" with the server's name and
// "Reports", never the person, and no preview; a press opens the
// server's Reports.
export default memo(function ActivityRow({
  item,
  unread,
  day,
  last = false,
  channelName,
  spaceName,
  serverName,
  handle,
  origin,
  token,
  onPress,
}: {
  item: ActivityItem;
  unread: boolean;
  // The day this row opens, on the first read row of a day.
  day?: string;
  // The last read row, which has no rule under it.
  last?: boolean;
  // The channel's name, undefined while it isn't known.
  channelName?: string;
  // The space's name, when the account is in more than one, and for a
  // report always; undefined while it isn't known.
  spaceName?: string;
  // The server's name, which a report about a person says in a space's
  // place.
  serverName: string;
  // The reader's username, which the preview lights.
  handle: string;
  origin: string;
  token: string;
  onPress: (item: ActivityItem) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const who = item.actor?.displayName || item.actor?.username || "Someone";
  const when = item.createdAt ? activityTime(timestampDate(item.createdAt), unread) : "";
  const verb = activityVerb(item.kind);
  // A report about a person names no space, only the server, and never
  // has a preview, whatever a server sends there, as its notification.
  const userReport = item.kind === ActivityKind.USER_REPORT;
  const preview = userReport ? "" : item.preview;
  // A report with no preview is one whose copy the server's retention
  // emptied: nothing was deleted, so the row says nothing there.
  const report = item.kind === ActivityKind.REPORT || userReport;
  const dm = !userReport && (item.kind === ActivityKind.DM || !item.spaceId);
  const channel = channelName ? `#${channelName}` : "…";
  const space = userReport ? serverName : (spaceName ?? "…");
  const place = report ? ` · ${space} · Reports` : dm ? "" : ` · ${channel}${spaceName ? ` · ${spaceName}` : ""}`;
  const said = preview || (report ? "" : "Message deleted");
  const where = report ? ` in ${space}, Reports` : dm ? "" : ` in ${channel}${spaceName ? `, ${spaceName}` : ""}`;
  const label = [
    day,
    `${who} ${verb}${where}`,
    item.muted && "muted",
    unread && "unread",
    when,
  ]
    .filter(Boolean)
    .join(", ");

  const body = (
    <>
      <View style={styles.avatar}>
        <Avatar name={who} fileId={item.actor?.avatarFileId ?? ""} origin={origin} token={token} size={AVATAR} />
        <KindGlyph kind={item.kind} unread={unread} ring={unread ? theme.panel : theme.surface} />
      </View>
      <View style={styles.main}>
        <View style={styles.titleLine}>
          <Text style={styles.title}>
            <Text style={styles.who}>{who}</Text>
            {item.actor?.deleted && <Text style={styles.muted}> (deleted)</Text>}
            <Text style={styles.muted}>
              {" "}
              {verb}
              {place}
            </Text>
            {item.muted && (
              <>
                {" "}
                <MutedIcon color={theme.textMuted} size={13} />
              </>
            )}
          </Text>
          <Text style={styles.time}>{when}</Text>
        </View>
        {preview ? (
          <Text style={styles.preview} numberOfLines={2}>
            {unread
              ? splitPreview(preview, handle).map((part, i) =>
                  part.mention ? (
                    // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
                    <Text key={i} style={styles.mention}>
                      {part.text}
                    </Text>
                  ) : (
                    part.text
                  ),
                )
              : preview}
          </Text>
        ) : (
          !report && <Text style={[styles.preview, styles.gone]}>Message deleted</Text>
        )}
      </View>
    </>
  );

  const shape = [unread ? styles.card : styles.flat, !unread && last && styles.lastFlat];
  const inner = day ? (
    <>
      <Text style={styles.day}>{day}</Text>
      <View style={styles.row}>{body}</View>
    </>
  ) : (
    body
  );
  const content = day ? styles.column : styles.row;

  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={said ? `${label}: ${said}` : label}
      onPress={() => onPress(item)}
      testID={userReport ? "activity-user-report-row" : report ? "activity-report-row" : undefined}
      style={({ pressed }) => [content, ...shape, pressed && (unread ? styles.cardPressed : styles.flatPressed)]}
    >
      {inner}
    </Pressable>
  );
});

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      gap: 12,
    },
    column: {
      gap: 6,
    },
    card: {
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
    },
    cardPressed: {
      backgroundColor: theme.raised,
    },
    flat: {
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.border,
    },
    lastFlat: {
      borderBottomWidth: 0,
    },
    flatPressed: {
      backgroundColor: theme.hover,
    },
    day: {
      color: theme.textMuted,
      fontSize: tokens.textXs,
      fontWeight: "600",
      letterSpacing: 0.66,
      textTransform: "uppercase",
    },
    avatar: {
      width: AVATAR,
      height: AVATAR,
    },
    main: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    titleLine: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 8,
    },
    title: {
      flex: 1,
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingUi,
    },
    who: {
      fontWeight: "700",
    },
    muted: {
      color: theme.textMuted,
    },
    time: {
      flexShrink: 0,
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    preview: {
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingUi,
    },
    mention: {
      fontWeight: "600",
      backgroundColor: theme.accentSoft,
    },
    gone: {
      color: theme.textMuted,
      fontStyle: "italic",
    },
  });
}

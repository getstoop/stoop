import { timestampDate } from "@bufbuild/protobuf/wkt";
import { attachmentLabel } from "@stoop/core/attachments";
import { sameDay } from "@stoop/core/dates";
import { pollPreview } from "@stoop/core/polls";
import { reminderPreview } from "@stoop/core/reminders";
import { eventCardPreview } from "@stoop/core/scheduledEvents";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { memo } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { authorName } from "../../api/authors";
import Avatar from "../../components/Avatar";
import { BellIcon, EventIcon, PaperclipIcon, PollIcon } from "../../components/Icons";
import MessageBody from "../../components/MessageBody";
import { useSpokenPreview } from "../../components/MessageBody/useSpokenPreview";
import { type Theme, tokens, useTheme } from "../../theme";

// The row's widths around the words are repeated in BODY_INSETS
// (components/MessageBody/insets.ts, `search`); a change here changes
// them there.
const AVATAR = 36;
const GAP = 10;

// A link in the words that nothing would open: the screen has no notice
// of its own, so an alert says it.
const linkNotOpened = () => Alert.alert("Couldn't open the link");

// One match, as web's ResultRow lays it out: the author's face, their
// name, "in #channel" and when, then the message's words as the channel
// draws them, and one muted line per file. The row is one button that
// opens the channel on the message, a link to a message in its words
// included, as on web. The matched words are not marked:
// mobile's MessageBody has no highlight yet. A poll is found by its
// question and shown as its preview line ("Poll: " and the question, as
// typed, never as Markdown), after the poll's glyph, as web's row shows
// it; an event's card likewise, by its title, as "Event: " and the title
// after a calendar with a tick; a delivered reminder likewise, by its
// text, as "Reminder: " and the text exactly as typed after a bell.
export default memo(function ResultRow({
  message,
  channelName,
  myUserId,
  origin,
  token,
  onPress,
}: {
  message: Message;
  // The channel's name, or "…" for one the space's list doesn't hold.
  channelName: string;
  myUserId: string;
  origin: string;
  token: string;
  onPress: (message: Message) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const author = message.author;
  const name = authorName(author);
  const created = message.createdAt ? timestampDate(message.createdAt) : undefined;
  const date = created ? when(created) : "";
  const files = message.attachments.map((attachment) => attachmentLabel(attachment));
  // Read aloud: the words with a spoiler covered, as the body draws it,
  // then the files' names, or those alone when there are no words.
  const poll = pollPreview(message);
  const reminder = reminderPreview(message);
  const event = eventCardPreview(message);
  const brief = poll ?? event ?? reminder;
  // A poll, event or reminder is read as its own line, so its words are
  // not looked up.
  const spoken = useSpokenPreview(brief === null ? message.content : "");
  const words = brief ?? spoken;
  const said = words && files.length > 0 ? `${words}, files: ${files.join(", ")}` : words || files.join(", ");
  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${name} in #${channelName}, ${date}: ${said}`}
      onPress={() => onPress(message)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Avatar name={name} fileId={author?.avatarFileId ?? ""} origin={origin} token={token} size={AVATAR} />
      <View style={styles.main}>
        <View style={styles.byline}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
            {author?.deleted && <Text style={styles.muted}> (deleted)</Text>}
            <Text style={styles.muted}> in #{channelName}</Text>
          </Text>
          <Text style={styles.time}>{date}</Text>
        </View>
        {brief !== null ? (
          <View style={styles.poll}>
            <View style={styles.glyph}>
              {poll !== null ? (
                <PollIcon color={theme.textMuted} size={16} />
              ) : event !== null ? (
                <EventIcon color={theme.textMuted} size={16} />
              ) : (
                <BellIcon color={theme.textMuted} size={16} />
              )}
            </View>
            <Text style={styles.pollText}>{brief}</Text>
          </View>
        ) : message.content !== "" && (
          <MessageBody
            content={message.content}
            myUserId={myUserId}
            editedAt={message.editedAt}
            mentionsEntireChannel={message.mentionsEntireChannel}
            mentionsHere={message.mentionsHere}
            place="search"
            onLinkFailed={linkNotOpened}
          />
        )}
        {files.map((file, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two files may share a name
          <View key={index} style={styles.file}>
            <PaperclipIcon color={theme.textMuted} size={14} />
            <Text style={styles.fileName} numberOfLines={1}>
              {file}
            </Text>
          </View>
        ))}
      </View>
    </Pressable>
  );
});

// The time today, otherwise the day, with the year once it isn't this
// year: "9:31 AM", "Oct 21", "Oct 21, 2025".
function when(created: Date): string {
  const now = new Date();
  if (sameDay(created, now)) return created.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return created.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(created.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      gap: GAP,
      marginHorizontal: 8,
      paddingHorizontal: 8,
      paddingVertical: 8,
      borderRadius: tokens.radiusMd,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    main: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    byline: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 8,
    },
    name: {
      flexShrink: 1,
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "700",
    },
    muted: {
      color: theme.textMuted,
      fontWeight: "400",
    },
    time: {
      marginLeft: "auto",
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    // The glyph on the first line of words that may wrap.
    poll: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 6,
    },
    glyph: {
      paddingTop: 2,
    },
    pollText: {
      flexShrink: 1,
      color: theme.text,
      fontSize: tokens.textBody,
    },
    file: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: 2,
    },
    fileName: {
      flexShrink: 1,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
  });
}

import { timestampDate } from "@bufbuild/protobuf/wkt";
import { attachmentLabel } from "@stoop/core/attachments";
import { shortDateTime } from "@stoop/core/dates";
import { pinnedByName } from "@stoop/core/pins";
import { pollPreview } from "@stoop/core/polls";
import { reminderPreview } from "@stoop/core/reminders";
import { eventCardPreview } from "@stoop/core/scheduledEvents";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { memo, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { authorName } from "../../api/authors";
import type { Pin } from "../../api/pins";
import Avatar from "../../components/Avatar";
import { BellIcon, EventIcon, PaperclipIcon, PinIcon, PollIcon } from "../../components/Icons";
import MessageBody from "../../components/MessageBody";
import { useSpokenPreview } from "../../components/MessageBody/useSpokenPreview";
import { type Theme, tokens, useTheme } from "../../theme";
import EdgeFade from "../Channel/EdgeFade";
import { LINES, pinRowLabel, wordsCut } from "./pinRules";

// The row's widths around the words are repeated in BODY_INSETS
// (components/MessageBody/insets.ts, `pins`); a change here changes
// them there.
const AVATAR = 36;
const GAP = 10;

// One kept message, as web's PinRow shows it and the search's row lays
// it out: the author's face, their name and when it was said, the
// message's words as the channel draws them, cut off after three lines
// under a fade, one muted line per file, and who pinned it after a
// small pin. A poll is its preview line after the poll's glyph, an
// event's card its own ("Event: " and the title) after a calendar with a
// tick, and a delivered reminder its text after a bell, as the search's
// row has
// them. The row is one button that opens the channel on the message,
// and nothing in it takes a touch of its own: a link or a spoiler in
// the words is for the channel, once there. A screen reader hears the
// row's label and nothing inside it. There is no unpinning here (the
// message's own menu has it).
export default memo(function PinRow({
  pin,
  myUserId,
  origin,
  token,
  onPress,
}: {
  pin: Pin;
  myUserId: string;
  origin: string;
  token: string;
  onPress: (message: Message) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { message } = pin;
  const author = message.author;
  const name = authorName(author);
  const when = message.createdAt ? shortDateTime(timestampDate(message.createdAt)) : "";
  const pinnedBy = pinnedByName(pin);
  const files = message.attachments.map((attachment) => attachmentLabel(attachment));
  const poll = pollPreview(message);
  const reminder = reminderPreview(message);
  const event = eventCardPreview(message);
  const brief = poll ?? event ?? reminder;
  // Read aloud: the words with a spoiler covered, as the body draws it,
  // then the files' names, or those alone when there are no words.
  // A poll, event or reminder is read as its own line, so its words are
  // not looked up.
  const spoken = useSpokenPreview(brief === null ? message.content : "");
  const words = brief ?? spoken;
  const said = words && files.length > 0 ? `${words}, files: ${files.join(", ")}` : words || files.join(", ");
  // The words' three lines, at the system's text size.
  const line = tokens.textBody * tokens.leadingBody * useWindowDimensions().fontScale;
  const [cut, setCut] = useState(false);
  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={pinRowLabel(name, when, said, pinnedBy)}
      accessibilityHint="Opens the channel at this message"
      onPress={() => onPress(message)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Avatar name={name} fileId={author?.avatarFileId ?? ""} origin={origin} token={token} size={AVATAR} />
      <View style={styles.main}>
        <View style={styles.byline}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
            {author?.deleted && <Text style={styles.muted}> (deleted)</Text>}
          </Text>
          <Text style={styles.time}>{when}</Text>
        </View>
        {brief !== null ? (
          <View style={styles.brief}>
            <View style={styles.glyph}>
              {poll !== null ? (
                <PollIcon color={theme.textMuted} size={16} />
              ) : event !== null ? (
                <EventIcon color={theme.textMuted} size={16} />
              ) : (
                <BellIcon color={theme.textMuted} size={16} />
              )}
            </View>
            <Text style={styles.briefText} numberOfLines={LINES}>
              {brief}
            </Text>
          </View>
        ) : (
          message.content !== "" && (
            <View
              style={[styles.words, { maxHeight: LINES * line }]}
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              {/* Laid out at its own height, so the row knows the words go on. */}
              <View onLayout={(event) => setCut(wordsCut(event.nativeEvent.layout.height, line))}>
                <MessageBody
                  content={message.content}
                  myUserId={myUserId}
                  editedAt={message.editedAt}
                  mentionsEntireChannel={message.mentionsEntireChannel}
                  mentionsHere={message.mentionsHere}
                  place="pins"
                />
              </View>
              {cut && <EdgeFade edge="bottom" height={line} />}
            </View>
          )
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
        <View style={styles.by}>
          <PinIcon color={theme.textMuted} size={14} />
          <Text style={styles.byText} numberOfLines={1}>
            Pinned by {pinnedBy}
          </Text>
        </View>
      </View>
    </Pressable>
  );
});

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      gap: GAP,
      marginHorizontal: 8,
      paddingHorizontal: 8,
      paddingVertical: 12,
    },
    // Not the hover fill: the words' fade is the surface's colour.
    pressed: {
      opacity: 0.6,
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
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    words: {
      overflow: "hidden",
    },
    // The glyph on the first line of words that may wrap.
    brief: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 6,
    },
    glyph: {
      paddingTop: 2,
    },
    briefText: {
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
    by: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      marginTop: 4,
    },
    byText: {
      flexShrink: 1,
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
  });
}

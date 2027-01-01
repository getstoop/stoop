import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { BlockedIds } from "@stoop/core/blocks";
import { linkedMessageCards } from "@stoop/core/linkedMessages";
import { shownPreviews } from "@stoop/core/linkPreviews";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { memo, useContext, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { authorName } from "../../api/authors";
import Attachments from "../../components/Attachments";
import Avatar from "../../components/Avatar";
import { PinIcon } from "../../components/Icons";
import LinkedMessages from "../../components/LinkedMessages";
import LinkPreviews from "../../components/LinkPreviews";
import { LinkPreviewsContext } from "../../components/LinkPreviews/context";
import MessageBody from "../../components/MessageBody";
import { type Theme, tokens, useTheme } from "../../theme";
import BlockedTag from "./BlockedTag";
import { messageTime } from "./messageTime";
import Reactions from "./Reactions";
import ThreadLine from "./ThreadLine";

// The row's widths around the words are repeated in BODY_INSETS
// (components/MessageBody/insets.ts); a change here changes them there.
const AVATAR = 36;
const GAP = 10;

// One message: the author's face, name and time, unless it continues the
// one before (same author, within five minutes, same day); its words; and
// its files (Attachments), small on the card. A reply says whom it answers
// and the first words of that message over its byline, as the mockup draws
// it (the server's preview; a quoted message since deleted reads as such). The
// message the reader is quoting or editing in the composer, or the one a
// jump landed on, for a moment (`target`), is ringed in the accent on the
// panel surface, one ring for each, told apart by the row's label. A
// long press anywhere
// on it opens the message menu (MessageMenu), which draws the row again
// as a card: the mockup's 12px inset, no ring, and the day with
// the time, since the list's day lines are not there to carry it. A
// root with replies has the thread's line under it (ThreadLine), which
// opens the thread (onOpenThread); a root deleted while its thread has
// replies stays as a placeholder with that line, which no long press
// opens. In a thread (`withDay`) the time carries its day, as the card's
// does. A reply also sent to the channel says, there, which thread it
// answers ("↳ replied to a thread:", the root's author and first words,
// as web's row has it), a line that opens the thread on it
// (onOpenOrigin); in its thread it says where else it went
// (`alsoSentTo`). Its reactions are chips under its words and files,
// over the thread's line (Reactions), each toggling the reader's own
// (onReact; with none they only show); not on the card, nor on a
// placeholder. The messages its links lead to, as cards
// (LinkedMessages), and its other links' preview cards (LinkPreviews)
// come after its files, as on web; not on the card,
// as web's pins, search and linked-message cards draw none. An edited
// message's "(edited)" closes its words, unless it has files or cards:
// then it comes after them, before "Also sent to" and the reactions,
// where web's row puts it. A pinned message (`message.pinned`, which
// the menu's Pin message sets and the message_pinned event carries)
// says "Pinned" with a small pin over everything else, as web's
// pinned-marker eyebrow does, in the muted small style of the reply
// line; not on the card, which is for acting on the message. The row
// is not one element to a screen reader, so that line is what it hears
// first, as the words say. A message by someone the reader blocked,
// once they opened it (`opened`; BlockedMessage is its placeholder),
// says "Blocked" after its time (BlockedTag); the thread's line leaves
// out the faces of the people blocked (`blocked`).
export default memo(function MessageRow({
  message,
  continued,
  myUserId,
  origin,
  token,
  onLongPress,
  card = false,
  withDay = false,
  target,
  onOpenThread,
  onOpenOrigin,
  onReact,
  alsoSentTo,
  opened = false,
  blocked,
}: {
  message: Message;
  continued: boolean;
  myUserId: string;
  origin: string;
  token: string;
  onLongPress?: (message: Message) => void;
  card?: boolean;
  withDay?: boolean;
  target?: "reply" | "edit" | "focus";
  onOpenThread?: (message: Message) => void;
  onOpenOrigin?: (message: Message) => void;
  // A chip tapped: the reader's own reaction with its emoji, toggled.
  onReact?: (message: Message, emoji: string) => void;
  // In its thread, a reply also sent to the channel: "#general".
  alsoSentTo?: string;
  // By someone the reader blocked, and opened by the reader.
  opened?: boolean;
  // The people the reader blocked, for the thread line's faces.
  blocked?: BlockedIds;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const previews = useContext(LinkPreviewsContext);
  const origins = previews?.origins ?? NO_ORIGINS;
  const linked = useMemo(
    () => (card ? [] : linkedMessageCards(message.content, origins, message.dismissedLinkUrls)),
    [card, message.content, message.dismissedLinkUrls, origins],
  );
  const thread =
    !card && onOpenThread && message.thread && message.thread.replyCount > 0 ? (
      <ThreadLine
        thread={message.thread}
        origin={origin}
        token={token}
        blocked={blocked}
        onPress={() => onOpenThread(message)}
      />
    ) : null;

  if (message.deleted) {
    return (
      <View style={[styles.row, styles.indent]}>
        <Text style={styles.placeholder}>Original message deleted</Text>
        {thread}
      </View>
    );
  }

  const author = message.author;
  const name = authorName(author);
  const created = message.createdAt ? timestampDate(message.createdAt) : undefined;
  const hold = onLongPress && (() => onLongPress(message));
  const ringed = !card && !!target;
  // A quoted message since deleted comes with no author (and no preview;
  // core/channelLog withQuotesBlanked, as the server reads it).
  const quoted = message.replyTo;
  // The thread a reply also sent here answers; its root, once deleted,
  // with no author or preview either.
  const answered = onOpenOrigin && message.threadRootId ? message.threadRoot : undefined;
  const answeredName = answered?.author ? authorName(answered.author) : "";
  const editedLast =
    message.attachments.length > 0 ||
    linked.length > 0 ||
    (!card && shownPreviews(message.linkPreviews, origins).length > 0);
  const pinnedMark =
    !card && message.pinned ? (
      <View style={styles.pinned}>
        <PinIcon color={theme.textMuted} size={12} />
        <Text style={styles.quote}>Pinned</Text>
      </View>
    ) : null;
  const body = (
    <>
      {message.content !== "" && (
        <MessageBody
          content={message.content}
          myUserId={myUserId}
          editedAt={message.editedAt}
          mentionsEntireChannel={message.mentionsEntireChannel}
          mentionsHere={message.mentionsHere}
          onLongPress={hold}
          onLinkFailed={previews?.openFailed}
          compact={card}
          place={card ? "menuCard" : "row"}
          markEdited={!editedLast}
        />
      )}
      <Attachments
        attachments={message.attachments}
        origin={origin}
        token={token}
        compact={card}
        onLongPress={hold}
      />
      <LinkedMessages
        message={message}
        cards={linked}
        myUserId={myUserId}
        origin={origin}
        token={token}
        onLongPress={hold}
      />
      {!card && (
        <LinkPreviews message={message} myUserId={myUserId} origin={origin} token={token} onLongPress={hold} />
      )}
      {message.editedAt && editedLast && <Text style={styles.edited}>(edited)</Text>}
      {alsoSentTo && <Text style={styles.time}>Also sent to {alsoSentTo}</Text>}
      {!card && (
        <Reactions
          message={message}
          myUserId={myUserId}
          origin={origin}
          token={token}
          onReact={onReact}
          onLongPress={hold}
        />
      )}
      {thread}
    </>
  );

  return (
    <Pressable
      onLongPress={hold}
      // Not one element: its name, time and words stay readable apart.
      accessible={false}
      accessibilityLabel={ringed && target ? TARGET_LABELS[target] : undefined}
      testID={ringed ? `${target}-target` : undefined}
      style={({ pressed }) => [
        card ? styles.card : styles.row,
        ringed && styles.targetSurface,
        ringed && styles.ring,
        pressed && !!hold && styles.pressed,
      ]}
    >
      {continued ? (
        <View style={styles.indent}>
          {pinnedMark}
          {body}
        </View>
      ) : (
        <View style={styles.lead}>
          <Avatar name={name} fileId={author?.avatarFileId ?? ""} origin={origin} token={token} size={AVATAR} />
          <View style={styles.main}>
            {pinnedMark}
            {quoted && (
              <Text style={styles.quote} numberOfLines={1}>
                {quoted.author ? (
                  <>
                    ↳ Replying to <Text style={styles.quotedName}>{authorName(quoted.author)}</Text>: {quoted.preview}
                  </>
                ) : (
                  "↳ Replying to a deleted message"
                )}
              </Text>
            )}
            {answered && (
              <Text
                style={styles.quote}
                numberOfLines={1}
                accessibilityRole="button"
                accessibilityLabel={`replied to a thread: ${answeredName ? `${answeredName}, ` : ""}${answered.preview || "(message deleted)"}, open the thread`}
                onPress={() => onOpenOrigin?.(message)}
                onLongPress={hold}
              >
                ↳ replied to a thread: {answeredName !== "" && <Text style={styles.quotedName}>{answeredName}</Text>}{" "}
                {answered.preview || "(message deleted)"}
              </Text>
            )}
            <View style={styles.byline}>
              <Text style={styles.name} numberOfLines={1}>
                {name}
                {author?.deleted && <Text style={styles.muted}> (deleted)</Text>}
              </Text>
              {created && <Text style={styles.time}>{messageTime(created, card || withDay)}</Text>}
              {opened && !card && <BlockedTag />}
            </View>
            {body}
          </View>
        </View>
      )}
    </Pressable>
  );
});

const NO_ORIGINS: string[] = [];

// What the ring means, for a screen reader.
const TARGET_LABELS = {
  reply: "Replying to this message",
  edit: "Editing this message",
  focus: "Found message",
};

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      marginHorizontal: 8,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: tokens.radiusMd,
    },
    // The lead's own 8px top makes the mockup's 12 all round.
    card: {
      paddingHorizontal: 12,
      paddingTop: 4,
      paddingBottom: 12,
    },
    targetSurface: {
      backgroundColor: theme.panel,
    },
    // Inset, so the row's words don't move when the ring comes and goes.
    ring: {
      boxShadow: `inset 0 0 0 1.5px ${theme.accent}`,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    lead: {
      flexDirection: "row",
      gap: GAP,
      paddingTop: 8,
    },
    indent: {
      paddingLeft: AVATAR + GAP,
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
    quote: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    quotedName: {
      fontWeight: "700",
    },
    // The pin and "Pinned" on one line, as web's pinned-marker.
    pinned: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      // Web's margin-bottom: a continued row's indent has no gap of its own.
      marginBottom: 2,
    },
    time: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    // As MessageBody's "(edited)" on a line of its own.
    edited: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
    placeholder: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      fontStyle: "italic",
    },
  });
}

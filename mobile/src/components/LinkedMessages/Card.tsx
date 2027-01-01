import { timestampDate } from "@bufbuild/protobuf/wkt";
import { shortDateTime } from "@stoop/core/dates";
import { isBot } from "@stoop/core/identity";
import type { LinkedMessage } from "@stoop/core/shareLinks";
import type { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { authorName } from "../../api/authors";
import { useLinkedMessage } from "../../linkedMessages/LinkedMessagesProvider";
import { markdown, type Theme, tokens, useTheme } from "../../theme";
import Avatar from "../Avatar";
import { BotIcon } from "../Icons";
import { cardShell } from "../LinkPreviews/cardShell";
import DismissButton, { DISMISS_REACH } from "../LinkPreviews/DismissButton";
import { briefImages, briefLabel, briefWords } from "./brief";
import Thumbs from "./Thumbs";

// Web's small avatar.
const AVATAR = 24;
// The lines of words shown.
const LINES = 2;

// The message a link leads to, as web's LinkedMessageCard lays it out:
// who said it and when, the channel, its words in brief on up to two
// lines, and its images as small squares. A tap anywhere on it goes to
// the message, where web's opens from its head alone; a long press is
// the row's. Nothing for a message that gets no card (useLinkedMessage),
// or until it has loaded.
export default function Card({
  target,
  serverId,
  origin,
  token,
  onOpen,
  onLongPress,
  onDismiss,
}: {
  target: LinkedMessage;
  serverId: string;
  origin: string;
  token: string;
  onOpen: (target: LinkedMessage, kind: ChannelKind) => void;
  onLongPress?: () => void;
  onDismiss?: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const linked = useLinkedMessage(serverId, target);
  if (!linked) return null;

  const { channel, message } = linked;
  const { author } = message;
  const name = authorName(author);
  const when = message.createdAt ? shortDateTime(timestampDate(message.createdAt)) : "";
  const words = briefWords(message);
  const images = briefImages(message);
  return (
    <View style={styles.frame}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={briefLabel(message, name, channel.name, when)}
        accessibilityHint="Opens the message"
        testID="linked-message"
        onPress={() => onOpen(target, channel.kind)}
        onLongPress={onLongPress}
        style={({ pressed }) => [styles.card, pressed && styles.down]}
      >
        <View style={[styles.head, onDismiss && styles.clearOfDismiss]}>
          <Avatar name={name} fileId={author?.avatarFileId ?? ""} origin={origin} token={token} size={AVATAR} />
          <View style={styles.lines}>
            <View style={styles.title}>
              <Text style={styles.name} numberOfLines={1}>
                {name}
                {author?.deleted && <Text style={styles.deleted}> (deleted)</Text>}
              </Text>
              {isBot(author?.kind) && <BotIcon color={theme.textMuted} size={14} />}
              <Text style={styles.time}>{when}</Text>
            </View>
            <Text style={styles.where} numberOfLines={1}>
              Posted in #{channel.name}
            </Text>
          </View>
        </View>
        {words !== "" && (
          <Text style={styles.words} numberOfLines={LINES}>
            {words}
          </Text>
        )}
        {images.length > 0 && <Thumbs images={images} origin={origin} token={token} />}
      </Pressable>
      {onDismiss && <DismissButton onPress={onDismiss} onLongPress={onLongPress} />}
    </View>
  );
}

function makeStyles(theme: Theme) {
  const leading = (size: number) => size * tokens.leadingBody;
  return StyleSheet.create({
    // The room over each card is its own, so a link that gets none
    // leaves no gap.
    frame: {
      maxWidth: markdown.previewMaxWidth,
      marginTop: markdown.previewsMarginTop,
    },
    card: {
      ...cardShell(theme),
      gap: 4,
    },
    // As a link preview takes a press.
    down: {
      opacity: 0.85,
    },
    head: {
      flexDirection: "row",
      gap: 8,
    },
    clearOfDismiss: {
      paddingRight: DISMISS_REACH,
    },
    lines: {
      flex: 1,
      minWidth: 0,
    },
    title: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    name: {
      flexShrink: 1,
      color: theme.accent,
      fontSize: tokens.textUi,
      lineHeight: leading(tokens.textUi),
      fontWeight: "600",
    },
    deleted: {
      color: theme.textMuted,
      fontWeight: "400",
    },
    time: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    where: {
      color: theme.textMuted,
      fontSize: tokens.textXs,
      lineHeight: leading(tokens.textXs),
    },
    words: {
      color: theme.text,
      fontSize: tokens.textUi,
      lineHeight: leading(tokens.textUi),
    },
  });
}

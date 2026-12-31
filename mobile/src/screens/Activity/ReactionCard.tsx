import { reactionCustomEmoji, shownReactions } from "@stoop/core/customEmoji";
import { personName } from "@stoop/core/dms";
import { reactionChips, reactorsLine } from "@stoop/core/reactionCards";
import type { ReactionCard as Card } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { memo, useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Avatar from "../../components/Avatar";
import CustomEmojiImage from "../../customEmoji/CustomEmojiImage";
import { useCustomEmoji } from "../../customEmoji/CustomEmojiProvider";
import { useCurrentServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import { reactionName } from "../Channel/reactionWords";
import KindGlyph from "./KindGlyph";
import { reactionLabel, reactionPlace, reactionTime } from "./reactionCards";

const AVATAR = 40;

// How far sideways a finger may move and still tap (as the viewer's
// TAP_SLOP): further is a swipe, which a Pressable otherwise counts as a
// press when it ends on the card, and here a swipe does nothing.
const TAP_SLOP = 10;

// A custom emoji's image in a chip, as tall as the emoji in the next one.
const CUSTOM_SIZE = 14;

// One of the reader's messages that others reacted to, as web's
// ReactionCard: the newest reactor's face, who reacted (the names cut
// short before the count is) and when; the place; a chip per emoji with
// its count, the six most used and "+N" for the rest; then the message,
// quoted on two lines. Always drawn as a card under Seen: nothing here
// is ever new. A custom emoji's chip is drawn and left out as a
// message's is (Channel/Reactions.tsx). A press opens the message
// (onPress).
export default memo(function ReactionCard({
  card,
  channelName,
  spaceName,
  origin,
  token,
  onPress,
}: {
  card: Card;
  // Undefined while not known.
  channelName?: string;
  spaceName?: string;
  origin: string;
  token: string;
  onPress: (card: Card) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const customEmoji = useCustomEmoji(useCurrentServer().id);
  const { shown, more } = reactionChips(shownReactions(card.reactions, customEmoji.index));
  const face = card.reactors[0];
  const who = reactorsLine(card.reactors, card.reactorCount);
  const place = reactionPlace(card, channelName, spaceName);
  // Where the press came down, across the screen.
  const downX = useRef(0);

  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={reactionLabel(card, who.names + who.others, place, shown)}
      onPressIn={(event) => {
        downX.current = event.nativeEvent.pageX;
      }}
      onPress={(event) => {
        if (Math.abs(event.nativeEvent.pageX - downX.current) <= TAP_SLOP) onPress(card);
      }}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.avatar}>
        <Avatar
          name={personName(face) || "Someone"}
          fileId={face?.avatarFileId ?? ""}
          origin={origin}
          token={token}
          size={AVATAR}
        />
        <KindGlyph unread={false} ring={theme.surface} />
      </View>
      <View style={styles.main}>
        <View style={styles.titleLine}>
          <View style={styles.who}>
            <Text style={[styles.title, styles.names]} numberOfLines={1}>
              {who.names}
            </Text>
            {who.others !== "" && <Text style={styles.title}>{who.others}</Text>}
          </View>
          <Text style={styles.time}>{reactionTime(card)}</Text>
        </View>
        <Text style={styles.place} numberOfLines={1}>
          {place}
        </Text>
        <View style={styles.chips}>
          {shown.map((reaction) => {
            const custom = reactionCustomEmoji(reaction.emoji);
            const image = custom && customEmoji.index?.get(custom.id);
            return (
              <View key={reaction.emoji} style={styles.chip}>
                {!custom ? (
                  <Text style={styles.emoji}>{reaction.emoji}</Text>
                ) : image ? (
                  <CustomEmojiImage emoji={image} origin={origin} token={token} size={CUSTOM_SIZE} />
                ) : customEmoji.failed ? (
                  <Text style={styles.emojiName}>{reactionName(reaction.emoji)}</Text>
                ) : (
                  <View style={styles.held} />
                )}
                <Text style={styles.count}>{reaction.userIds.length}</Text>
              </View>
            );
          })}
          {more > 0 && (
            <View style={styles.chip}>
              <Text style={styles.count}>{`+${more}`}</Text>
            </View>
          )}
        </View>
        {card.preview !== "" && (
          <Text style={styles.quote} numberOfLines={2}>
            {card.preview}
          </Text>
        )}
      </View>
    </Pressable>
  );
});

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // As ActivityCard's under Seen.
    card: {
      flexDirection: "row",
      gap: 10,
      padding: 10,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    avatar: {
      width: AVATAR,
      height: AVATAR,
    },
    main: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    titleLine: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 8,
    },
    who: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row",
    },
    title: {
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingUi,
      fontWeight: "600",
    },
    // The names give way, never the count after them.
    names: {
      flexShrink: 1,
    },
    time: {
      flexShrink: 0,
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    place: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    chips: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 4,
      marginTop: 2,
    },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      height: 22,
      paddingHorizontal: 6,
      borderRadius: tokens.radiusPill,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.raised,
    },
    emoji: {
      fontSize: tokens.textUi,
    },
    emojiName: {
      color: theme.text,
      fontSize: tokens.textSm,
    },
    held: {
      width: CUSTOM_SIZE,
      height: CUSTOM_SIZE,
    },
    count: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    quote: {
      marginTop: 3,
      paddingLeft: 8,
      borderLeftWidth: 2,
      borderLeftColor: theme.border,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingUi,
    },
  });
}

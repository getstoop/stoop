import { reactionCustomEmoji, shownReactions } from "@stoop/core/customEmoji";
import { mentionText } from "@stoop/core/mentions";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { Pressable, StyleSheet, Text, View } from "react-native";
import CustomEmojiImage from "../../customEmoji/CustomEmojiImage";
import { useCustomEmoji } from "../../customEmoji/CustomEmojiProvider";
import { useCurrentServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";

// A custom emoji's image in a chip, as tall as the emoji in the next one.
const CUSTOM_SIZE = 16;

// The chips under a message's words, one per emoji it has, as the mockup
// and web's ReactionBar draw them: the emoji and how many, filled and
// ringed in the accent when the reader is among them, wrapping to more
// lines when there are many. A tap toggles the reader's own reaction
// with that emoji (onReact, the same path as the menu's; with none, as
// where nothing can be written, a tap does nothing); a long press
// is the row's (onLongPress), since a touch on a chip never reaches the
// row. No chips, no row. Who reacted isn't said: the app has no member
// list to name them from yet. A custom emoji's chip (its emoji a token,
// <%ID:name>) draws the server's image (CustomEmojiImage) and is read
// as :name:. While the server's list loads its place is held empty; a
// list that could not load leaves the name; once loaded, a reaction
// whose emoji the server no longer has is left out (core/customEmoji
// shownReactions), as removing one restamps no message.
export default function Reactions({
  message,
  myUserId,
  origin,
  token,
  onReact,
  onLongPress,
}: {
  message: Message;
  myUserId: string;
  origin: string;
  token: string;
  // None where nothing can be written: the chips then only show.
  onReact?: (message: Message, emoji: string) => void;
  onLongPress?: () => void;
}) {
  const styles = makeStyles(useTheme());
  const customEmoji = useCustomEmoji(useCurrentServer().id);
  const shown = shownReactions(message.reactions, customEmoji.index);
  if (shown.length === 0) return null;
  return (
    <View style={styles.row}>
      {shown.map((group) => {
        const mine = group.userIds.includes(myUserId);
        const count = group.userIds.length;
        const custom = reactionCustomEmoji(group.emoji);
        const image = custom && customEmoji.index?.get(custom.id);
        const name = custom ? mentionText(custom) : group.emoji;
        const label = `${name} ${count} ${count === 1 ? "reaction" : "reactions"}`;
        return (
          <Pressable
            key={group.emoji}
            accessibilityRole="button"
            accessibilityLabel={mine ? `${label}, including yours` : label}
            accessibilityState={{ selected: mine, disabled: !onReact }}
            onPress={onReact && (() => onReact(message, group.emoji))}
            onLongPress={onLongPress}
            style={({ pressed }) => [styles.chip, mine && styles.mine, pressed && styles.down]}
          >
            {!custom ? (
              <Text style={styles.emoji}>{group.emoji}</Text>
            ) : image ? (
              <CustomEmojiImage emoji={image} origin={origin} token={token} size={CUSTOM_SIZE} />
            ) : customEmoji.failed ? (
              <Text style={styles.name}>{name}</Text>
            ) : (
              <View style={styles.held} />
            )}
            <Text style={styles.count}>{count}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
      marginTop: 4,
    },
    // The border is always there, in the chip's own fill on another's, so
    // a chip keeps its size as the reader's own reaction comes and goes.
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      height: 28,
      paddingHorizontal: 10,
      borderRadius: tokens.radiusPill,
      borderWidth: 1,
      borderColor: theme.raised,
      backgroundColor: theme.raised,
    },
    mine: {
      borderColor: "transparent",
      backgroundColor: theme.accentMine,
    },
    // As the menu's quick reactions take a press.
    down: {
      opacity: 0.85,
    },
    emoji: {
      fontSize: tokens.textUi,
    },
    name: {
      color: theme.text,
      fontSize: tokens.textUi,
    },
    held: {
      width: CUSTOM_SIZE,
      height: CUSTOM_SIZE,
    },
    count: {
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "700",
    },
  });
}

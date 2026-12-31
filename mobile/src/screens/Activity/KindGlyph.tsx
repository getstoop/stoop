import { type ActivityCard, ActivityCardKind, type ActivityItem, ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { StyleSheet, Text, View } from "react-native";
import { BubbleGlyph, MailGlyph, ReplyGlyph, SmileGlyph } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// What happened: a bubble for a thread, an envelope for a direct
// message, an arrow for a reply, @ for a mention, a smile for a
// reaction. On a card it sits on the corner of the avatar, ringed in the
// card's own background so it reads as cut out of it; on a stack's line
// it stands alone at its start. Badge red while new, quiet once read.
// Decorative: the card's words say what it is.
export default function KindGlyph({
  card,
  item,
  unread,
  ring,
}: {
  // None on a reaction's card.
  card?: ActivityCard;
  // A stack's line: its own kind, drawn inline.
  item?: ActivityItem;
  unread: boolean;
  // The card's background, for the ring; none on a line.
  ring?: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const color = unread ? theme.onAccent : theme.textMuted;
  const kind = (item ?? card?.items[0])?.kind;
  return (
    <View
      style={[styles.glyph, ring ? [styles.corner, { borderColor: ring }] : styles.inline, unread && styles.unread]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {!card ? (
        <SmileGlyph color={color} />
      ) : card.kind === ActivityCardKind.THREAD ? (
        <BubbleGlyph color={color} />
      ) : (item ? kind === ActivityKind.DM : card.kind === ActivityCardKind.DM) ? (
        <MailGlyph color={color} />
      ) : kind === ActivityKind.REPLY ? (
        <ReplyGlyph color={color} />
      ) : (
        <Text style={[styles.at, { color }]}>@</Text>
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    glyph: {
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.raised,
    },
    corner: {
      position: "absolute",
      right: -4,
      bottom: -4,
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 2,
    },
    inline: {
      width: 18,
      height: 18,
      borderRadius: 9,
    },
    unread: {
      backgroundColor: theme.danger,
    },
    at: {
      fontSize: tokens.textXs,
      fontWeight: "700",
      includeFontPadding: false,
    },
  });
}

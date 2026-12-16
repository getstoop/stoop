import { timestampDate } from "@bufbuild/protobuf/wkt";
import { activityTime } from "@stoop/core/activity";
import { personName } from "@stoop/core/dms";
import { type ActivityCard as Card, ActivityCardKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Avatar from "../../components/Avatar";
import { ChevronDownIcon, ChevronUpIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import { chipWords, kindWord } from "./cards";
import ItemText from "./ItemText";
import KindGlyph from "./KindGlyph";

const AVATAR = 40;

// One card, as web's: who mentioned you (a thread: its root's opening
// line) and when; the place, "#channel · Space", with a chip; then the
// newest line, a thread's with who replied. A new thread's chip says how
// many replies are new, with an @ when one names you or replies to you.
// A stack (two or more mentions and replies from one person in one
// channel) has a chip with its count and a chevron; closed, its older
// items peek beneath as layers, and a press opens it in place, its lines
// then listed under it (StackLine) and its own line hidden. A card under
// Seen has a lighter border. A press opens a card that is not a stack (onPress).
export default memo(function ActivityCard({
  card,
  stack,
  expanded,
  channelName,
  spaceName,
  handle,
  origin,
  token,
  onPress,
  onRead,
}: {
  card: Card;
  stack: boolean;
  expanded: boolean;
  // Undefined while not known.
  channelName?: string;
  spaceName?: string;
  handle: string;
  origin: string;
  token: string;
  onPress: (card: Card) => void;
  // A new card's Read, for a screen reader's actions; none under Seen.
  onRead?: (card: Card) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const newest = card.items[0];
  const who = personName(newest?.actor) || "Someone";
  const thread = card.kind === ActivityCardKind.THREAD;
  const title = thread ? card.rootPreview || "…" : who;
  const when = card.latestAt ? activityTime(timestampDate(card.latestAt), true) : "";
  const place = `${channelName ? `#${channelName}` : "…"}${spaceName ? ` · ${spaceName}` : ""}`;
  const counted = thread && card.unread && card.newCount > 0;
  const chip = counted ? `${card.atYou ? "@ · " : ""}${card.newCount} new` : stack ? `${card.itemCount}` : "";
  const line = newest ? `${thread ? `${who}: ` : ""}${newest.preview}` : "";
  const spoken = chipWords(card, stack);
  const label =
    [kindWord(card), title, place, spoken, when].filter(Boolean).join(", ") +
    (line && !(stack && expanded) ? `: ${line}` : "");
  const ring = card.unread ? theme.panel : theme.surface;
  const layered = stack && !expanded;

  return (
    <View style={layered && styles.layered}>
      {layered && (
        <>
          <View style={[styles.layer, styles.layerBack, card.unread ? styles.unread : styles.read]} />
          <View style={[styles.layer, styles.layerFront, card.unread ? styles.unread : styles.read]} />
        </>
      )}
      <Pressable
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={stack ? { expanded } : undefined}
        accessibilityActions={onRead ? [{ name: "read", label: "Read" }] : undefined}
        onAccessibilityAction={() => onRead?.(card)}
        onPress={() => onPress(card)}
        style={({ pressed }) => [
          styles.card,
          card.unread ? styles.unread : styles.read,
          expanded && styles.open,
          pressed && styles.pressed,
        ]}
      >
        <View style={styles.avatar}>
          <Avatar name={who} fileId={newest?.actor?.avatarFileId ?? ""} origin={origin} token={token} size={AVATAR} />
          <KindGlyph card={card} unread={card.unread} ring={ring} />
        </View>
        <View style={styles.main}>
          <View style={styles.titleLine}>
            <Text style={[styles.title, !card.unread && styles.titleRead]} numberOfLines={1}>
              {title}
            </Text>
            <Text style={styles.time}>{when}</Text>
          </View>
          <View style={styles.placeLine}>
            <Text style={styles.place} numberOfLines={1}>
              {place}
            </Text>
            {counted && (
              <View style={[styles.newChip, card.atYou ? styles.newChipAt : styles.newChipPlain]}>
                <Text style={[styles.newChipText, card.atYou && styles.newChipTextAt]}>{chip}</Text>
              </View>
            )}
            {stack && (
              <View style={[styles.stackChip, card.unread ? styles.stackChipNew : styles.stackChipRead]}>
                <Text style={[styles.stackChipText, card.unread && styles.stackChipTextNew]}>{chip}</Text>
                {expanded ? (
                  <ChevronUpIcon color={card.unread ? theme.onAccent : theme.text} size={12} />
                ) : (
                  <ChevronDownIcon color={card.unread ? theme.onAccent : theme.text} size={12} />
                )}
              </View>
            )}
          </View>
          {newest && !(stack && expanded) && (
            <ItemText
              item={newest}
              handle={handle}
              lead={thread ? <Text style={styles.who}>{`${who}: `}</Text> : undefined}
            />
          )}
        </View>
      </Pressable>
    </View>
  );
});

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // Room inside the card for its layers, so a swipe's row holds them.
    layered: {
      paddingBottom: 8,
    },
    layer: {
      position: "absolute",
      height: 20,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
    },
    layerBack: {
      bottom: 0,
      left: 8,
      right: 8,
      opacity: 0.6,
    },
    layerFront: {
      bottom: 4,
      left: 4,
      right: 4,
    },
    card: {
      flexDirection: "row",
      gap: 10,
      padding: 10,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
    },
    // New cards are drawn in a clearly stronger line than seen ones.
    unread: {
      borderColor: theme.textMuted,
      backgroundColor: theme.panel,
    },
    read: {
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    open: {
      backgroundColor: theme.raised,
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
    title: {
      flex: 1,
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingUi,
      fontWeight: "700",
    },
    titleRead: {
      fontWeight: "600",
    },
    time: {
      flexShrink: 0,
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    placeLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    place: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    newChip: {
      flexShrink: 0,
      height: 18,
      paddingHorizontal: 7,
      borderRadius: tokens.radiusPill,
      borderWidth: 1,
      justifyContent: "center",
    },
    // Red, as a badge, only when a reply in the thread is for you;
    // otherwise neutral.
    newChipAt: {
      borderColor: theme.danger,
      backgroundColor: theme.danger,
    },
    newChipPlain: {
      borderColor: theme.border,
      backgroundColor: "transparent",
    },
    newChipText: {
      color: theme.text,
      fontSize: tokens.textXs,
      fontWeight: "700",
    },
    newChipTextAt: {
      color: theme.onAccent,
    },
    stackChip: {
      flexShrink: 0,
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      height: 20,
      paddingLeft: 8,
      paddingRight: 6,
      borderRadius: tokens.radiusPill,
      borderWidth: 1,
    },
    // A new stack's count is a badge, in the badges' colour; a seen
    // stack's is neutral.
    stackChipNew: {
      borderColor: theme.danger,
      backgroundColor: theme.danger,
    },
    stackChipRead: {
      borderColor: theme.border,
      backgroundColor: "transparent",
    },
    stackChipText: {
      color: theme.text,
      fontSize: tokens.textXs,
      fontWeight: "700",
    },
    stackChipTextNew: {
      color: theme.onAccent,
    },
    who: {
      color: theme.textMuted,
    },
  });
}

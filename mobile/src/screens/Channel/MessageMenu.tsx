import { COMMON_EMOJI } from "@stoop/core/emoji";
import { plainLines } from "@stoop/core/markdown";
import { replyCountLabel } from "@stoop/core/threadReplies";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { type ReactNode, useRef, useState } from "react";
import { Alert, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { recentEmoji } from "../../api/emoji";
import {
  BlockIcon,
  CopyIcon,
  FlagIcon,
  LinkIcon,
  PencilIcon,
  PinIcon,
  QuoteReplyIcon,
  SmileyIcon,
  ThreadIcon,
  TrashIcon,
} from "../../components/Icons";
import SheetFrame from "../../components/SheetFrame";
import { useSheet } from "../../hooks/useSheet";
import { useCurrentServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import EmojiPicker, { type EmojiPickerHandle } from "./EmojiPicker";
import MessageRow from "./MessageRow";
import MessageReportSheet from "./MessageReportSheet";
import type { ReportSheetHandle } from "./ReportSheet";

// The message menu, opened by a long press on a row: a scrim over the
// channel, the message drawn once more as a card above a sheet of the
// quick reactions and the actions the reader may take on it, as the
// mockup draws it. Edit is the author's; Delete is the author's or a
// moderator's (core/permissions canDeleteAnyMessage, as on web). A
// reaction the reader already has is filled. A quick reaction toggles
// itself on the message and closes the sheet; More reactions puts the
// emoji picker (EmojiPicker) in the sheet's place, under the same scrim
// and card, once the phone's recent emoji on this server are read so it is drawn
// final, and a pick there does the same; Copy text puts the message's
// words on the clipboard, as the row draws them, closes it, and says so
// (onCopyTextFailed) when the clipboard refuses; Copy link does the same
// with the message's link, as the screen built it (onCopyFailed); Pin
// message, or
// Unpin message once it is pinned, hands the message to the screen
// (onPin), which is given only where the reader may pin, as web decides
// it (core/permissions canManageChannels, in the channel, not on a
// reply); Quote in reply
// hands the message to the screen (onQuote), which holds it as the
// composer's quote and opens the composer once the sheet has gone, and
// Edit message does the same (onEdit) for the composer to edit it;
// Delete message asks first, and the confirm's Delete sends it; Delete
// thread, under it where the screen gives one (onDeleteThread: a
// thread's first message, to a moderator), asks in web's words and takes
// every reply too. Report message, above the deletes where the screen
// gives it (`report`: someone else's message in a space, as web decides
// it, core/permissions canReportMessage), puts the report sheet
// (ReportSheet) in the menu's place as More reactions puts the picker;
// sent, the sheet goes and the screen says so (`report.onSent`), with a
// block of the author too if the sheet's box was ticked. Hide message,
// before it on a message by someone the reader blocked that they opened
// (onHide), puts its placeholder back (BlockedMessage). What a
// toggle or a delete does to the log is the screen's (useChannelLog
// react and remove), and so is saying when one is refused. Reply in
// thread hands the message to the screen (onThread), which opens its
// thread once the sheet has gone; in a thread there is none, nor where
// threads can't be started, and where nothing can be written there is
// no Quote in reply or Edit message either. Either sheet goes on a tap
// on the scrim, a swipe down, or Android's back (useSheet), and the
// picker's going closes the menu with it; a sheet on its way out takes
// no more taps.

const QUICK_REACTIONS = COMMON_EMOJI.slice(0, 5);

export default function MessageMenu({
  message,
  myUserId,
  canModerate,
  origin,
  token,
  link,
  onReact,
  onCopyTextFailed,
  onCopyFailed,
  onThread,
  onPin,
  onQuote,
  onEdit,
  onDelete,
  onDeleteThread,
  onHide,
  report,
  onClose,
}: {
  message: Message;
  myUserId: string;
  canModerate: boolean;
  origin: string;
  token: string;
  // The message's link, ready to copy.
  link: string;
  // Not where nothing can be written (a one-to-one conversation with a
  // deleted account): then no reactions row, and no picker.
  onReact?: (emoji: string) => void;
  onCopyTextFailed: () => void;
  onCopyFailed: () => void;
  // Not in a thread, where every message is in it already.
  onThread?: () => void;
  // Only where the reader may pin: in the channel, on a message that is
  // not a reply, with manage_channels.
  onPin?: () => void;
  // Not where nothing can be written: a thread that takes no replies, or
  // a channel the reader can't post in.
  onQuote?: () => void;
  onEdit?: () => void;
  onDelete: () => void;
  // Only on a thread's first message, on the thread's screen, where the
  // reader moderates the space (Thread/deleteThread.ts).
  onDeleteThread?: () => void;
  // Only on a message by someone the reader blocked, which is open
  // because they asked to see it.
  onHide?: () => void;
  // Only where the reader may report the message (core/permissions
  // canReportMessage): the space it is in, for the sheet's line about
  // who will see it, its server for the block list behind the sheet's
  // "Also block" box, what the screen says once the report is sent
  // (with what became of the block, if asked for) and what it says of a
  // report refused after the sheet has gone.
  report?: {
    serverId: string;
    spaceName: string;
    onSent: (text: string) => void;
    onLateFailure: (text: string) => void;
  };
  onClose: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  // The scrim and the card fade in with the sheet (useSheet), and out
  // with whichever sheet is up.
  const shown = useSharedValue(0);
  const sheet = useSheet(shown, onClose);
  const { dismiss, closing, fade } = sheet;
  // The picker in the menu's place, with the recent emoji it opens on.
  const [picking, setPicking] = useState<string[] | null>(null);
  const picker = useRef<EmojiPickerHandle>(null);
  // The report sheet in the menu's place.
  const [askedToReport, setReporting] = useState(false);
  const reporting = askedToReport && !!report;
  const reportSheet = useRef<ReportSheetHandle>(null);
  const serverId = useCurrentServer().id;
  const close = () =>
    reporting ? reportSheet.current?.dismiss() : picking ? picker.current?.dismiss() : dismiss();
  const openPicker = () => {
    if (closing()) return;
    recentEmoji(serverId).then((recent) => {
      if (!closing()) setPicking(recent);
    });
  };

  const mine = message.author?.id === myUserId;
  const replies = message.thread?.replyCount ?? 0;
  const reacted = (emoji: string) =>
    message.reactions.some((group) => group.emoji === emoji && group.userIds.includes(myUserId));

  const react = (emoji: string) => {
    if (closing() || !onReact) return;
    onReact(emoji);
    dismiss();
  };
  const tap = () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  // The words as the row draws them (core/markdown plainLines): a mention
  // as its name, a link as its words or its address, lines kept. A light
  // tap says it happened, only once the clipboard has them; one that
  // refuses them is said, since nothing else shows whether they were
  // copied. The sheet closes either way.
  const copy = () => {
    if (closing()) return;
    Clipboard.setStringAsync(plainLines(message.content)).then(tap, onCopyTextFailed);
    dismiss();
  };
  // The link the same way.
  const copyLink = () => {
    if (closing()) return;
    Clipboard.setStringAsync(link).then(tap, onCopyFailed);
    dismiss();
  };
  const thread = () => {
    if (closing()) return;
    onThread?.();
    dismiss();
  };
  const quote = () => {
    if (closing()) return;
    onQuote?.();
    dismiss();
  };
  const edit = () => {
    if (closing()) return;
    onEdit?.();
    dismiss();
  };
  const togglePin = () => {
    if (closing()) return;
    onPin?.();
    dismiss();
  };
  const hide = () => {
    if (closing()) return;
    onHide?.();
    dismiss();
  };
  // The system's confirm over the sheet; Cancel leaves the sheet open.
  const confirmDelete = () =>
    Alert.alert("Delete this message?", "It's removed for everyone and can't be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          onDelete();
          dismiss();
        },
      },
    ]);
  const confirmDeleteThread = () =>
    Alert.alert("Delete this thread?", "The message and every reply in its thread are deleted for everyone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete thread",
        style: "destructive",
        onPress: () => {
          onDeleteThread?.();
          dismiss();
        },
      },
    ]);

  const items: {
    label: string;
    icon: ReactNode;
    note?: string;
    lead?: boolean;
    danger?: boolean;
    testID?: string;
    onPress?: () => void;
  }[] = [];
  if (onThread) {
    items.push({
      label: "Reply in thread",
      icon: <ThreadIcon color={theme.accent} />,
      note: replies > 0 ? replyCountLabel(replies) : undefined,
      lead: true,
      testID: "menu-reply-in-thread",
      onPress: thread,
    });
  }
  if (onQuote) items.push({ label: "Quote in reply", icon: <QuoteReplyIcon color={theme.textMuted} />, onPress: quote });
  items.push(
    { label: "Copy text", icon: <CopyIcon color={theme.textMuted} />, onPress: copy },
    { label: "Copy link", icon: <LinkIcon color={theme.textMuted} size={22} />, onPress: copyLink },
  );
  if (onPin) {
    items.push({
      label: message.pinned ? "Unpin message" : "Pin message",
      icon: <PinIcon color={theme.textMuted} filled={message.pinned} />,
      onPress: togglePin,
    });
  }
  if (mine && onEdit) items.push({ label: "Edit message", icon: <PencilIcon color={theme.textMuted} />, onPress: edit });
  if (onHide) {
    items.push({
      label: "Hide message",
      icon: <BlockIcon color={theme.textMuted} />,
      testID: "menu-hide",
      onPress: hide,
    });
  }
  if (report) {
    items.push({
      label: "Report message",
      icon: <FlagIcon color={theme.textMuted} />,
      testID: "menu-report",
      onPress: () => {
        if (!closing()) setReporting(true);
      },
    });
  }
  if (mine || canModerate) {
    items.push({
      label: "Delete message",
      icon: <TrashIcon color={theme.danger} />,
      danger: true,
      onPress: confirmDelete,
    });
  }
  if (onDeleteThread) {
    items.push({
      label: "Delete thread",
      icon: <TrashIcon color={theme.danger} />,
      danger: true,
      testID: "menu-delete-thread",
      onPress: confirmDeleteThread,
    });
  }

  return (
    <Modal transparent visible animationType="none" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={styles.fill} onAccessibilityEscape={close}>
        <Animated.View style={[styles.scrim, fade]} pointerEvents="none" />
        <View style={styles.above}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={close}
            testID="message-menu-close"
          />
          <Animated.View style={[styles.card, fade]} pointerEvents="none">
            <MessageRow message={message} continued={false} myUserId={myUserId} origin={origin} token={token} card />
          </Animated.View>
        </View>
        {reporting && report ? (
          <MessageReportSheet
            ref={reportSheet}
            shown={shown}
            message={message}
            serverId={report.serverId}
            spaceName={report.spaceName}
            origin={origin}
            token={token}
            onSent={report.onSent}
            onLateFailure={report.onLateFailure}
            onClose={onClose}
          />
        ) : picking && onReact ? (
          <EmojiPicker
            ref={picker}
            shown={shown}
            label="Add reaction"
            recent={picking}
            origin={origin}
            token={token}
            reacted={reacted}
            onPick={onReact}
            onClose={onClose}
          />
        ) : (
          <SheetFrame
            sheet={sheet}
            style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 8) + 8 }]}
            accessibilityRole="menu"
            accessibilityLabel="Message actions"
          >
            <View style={styles.handle} />
            {onReact && (
              <View style={styles.reactions}>
                {QUICK_REACTIONS.map((emoji) => {
                  const on = reacted(emoji);
                  return (
                    <Pressable
                      key={emoji}
                      accessibilityRole="button"
                      accessibilityLabel={`React with ${emoji}`}
                      accessibilityState={{ selected: on }}
                      onPress={() => react(emoji)}
                      style={({ pressed }) => [styles.reaction, on && styles.reacted, pressed && styles.down]}
                    >
                      <Text style={styles.emoji}>{emoji}</Text>
                    </Pressable>
                  );
                })}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="More reactions"
                  onPress={openPicker}
                  style={({ pressed }) => [styles.reaction, pressed && styles.down]}
                >
                  <SmileyIcon color={theme.textMuted} />
                </Pressable>
              </View>
            )}
            {items.map((item) => (
              <Pressable
                key={item.label}
                testID={item.testID}
                accessibilityRole="menuitem"
                accessibilityLabel={item.note ? `${item.label}, ${item.note}` : item.label}
                onPress={item.onPress ?? dismiss}
                style={({ pressed }) => [styles.item, pressed && styles.pressed]}
              >
                {item.icon}
                <Text style={[styles.label, item.lead && styles.lead, item.danger && styles.danger]}>{item.label}</Text>
                {item.note && <Text style={styles.note}>{item.note}</Text>}
              </Pressable>
            ))}
          </SheetFrame>
        )}
      </GestureHandlerRootView>
    </Modal>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    fill: {
      flex: 1,
    },
    scrim: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: theme.scrim,
    },
    above: {
      flex: 1,
      justifyContent: "flex-end",
      // Counted in the card's BODY_INSETS (components/MessageBody/insets.ts).
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    card: {
      borderRadius: tokens.radiusLg,
      backgroundColor: theme.surface,
    },
    sheet: {
      paddingTop: 8,
      paddingHorizontal: 8,
      borderTopLeftRadius: tokens.radiusLg,
      borderTopRightRadius: tokens.radiusLg,
      backgroundColor: theme.panel,
    },
    handle: {
      alignSelf: "center",
      width: 36,
      height: 5,
      marginBottom: 12,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.border,
    },
    reactions: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: 8,
      paddingBottom: 12,
    },
    reaction: {
      width: 48,
      height: 48,
      borderRadius: tokens.radiusLg,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.raised,
    },
    reacted: {
      backgroundColor: theme.accentMine,
    },
    down: {
      opacity: 0.85,
    },
    emoji: {
      fontSize: 22,
    },
    item: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      minHeight: 52,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusMd,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    label: {
      flex: 1,
      color: theme.text,
      fontSize: 16,
    },
    lead: {
      fontWeight: "600",
    },
    danger: {
      color: theme.danger,
    },
    note: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
  });
}

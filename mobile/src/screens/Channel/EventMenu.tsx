import type { VoiceRooms } from "@stoop/core/channelHeader";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { type ReactNode, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { BlockIcon, CalendarIcon, FlagIcon, LinkIcon, PinIcon, TrashIcon } from "../../components/Icons";
import Sheet from "../../components/Sheet";
import { type Theme, tokens, useTheme } from "../../theme";
import EventRow from "./EventRow";
import MessageReportSheet from "./MessageReportSheet";
import type { ReportSheetHandle } from "./ReportSheet";

// An event's menu, opened by a long press on its card: the card drawn
// once more over a sheet (Sheet) of what the reader may do to it, as
// PollMenu is. Add to calendar while it is still to come or happening
// (onAddToCalendar, which the screen opens once the sheet has gone);
// Copy link for everyone; Pin message, or Unpin message, where the
// reader may pin (onPin); Hide message on a card by someone the reader
// blocked that they opened (onHide); Report message where the reader may
// report it (`report`), which puts the report sheet in this one's place;
// Delete event for whoever may (onDelete: a moderator always, its
// creator once it is over), asking first. Editing and cancelling an
// event are not here yet. The card is cut at its foot past its share of
// the screen, so its author and title stay in view over the sheet.

// The most of the screen's height the card takes.
const CARD_SHARE = 0.45;
export default function EventMenu({
  message,
  myUserId,
  origin,
  token,
  rooms,
  voiceOn,
  link,
  onCopyFailed,
  onAddToCalendar,
  onPin,
  onDelete,
  onHide,
  report,
  onClose,
}: {
  message: Message;
  myUserId: string;
  origin: string;
  token: string;
  rooms: VoiceRooms;
  voiceOn: boolean;
  // The card's link, ready to copy.
  link: string;
  onCopyFailed: () => void;
  onAddToCalendar?: () => void;
  onPin?: () => void;
  onDelete?: () => void;
  onHide?: () => void;
  // As the message menu's: the report sheet's server, space and notices.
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
  const most = useWindowDimensions().height * CARD_SHARE;
  const [reporting, setReporting] = useState(false);
  const reportSheet = useRef<ReportSheetHandle>(null);

  return (
    <Sheet
      label="Event actions"
      menu
      // Add to calendar presents the system's sheet once this has gone.
      afterDismissed
      closeTestID="event-menu-close"
      card={
        <View style={[styles.cut, { maxHeight: most }]}>
          <EventRow
            message={message}
            myUserId={myUserId}
            origin={origin}
            token={token}
            rooms={rooms}
            voiceOn={voiceOn}
            card
          />
        </View>
      }
      instead={
        reporting && report
          ? {
              render: (shown) => (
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
              ),
              dismiss: () => reportSheet.current?.dismiss(),
            }
          : undefined
      }
      onClose={onClose}
    >
      {({ dismiss, closing }) => {
        const items: { label: string; icon: ReactNode; danger?: boolean; testID: string; onPress: () => void }[] = [];
        if (onAddToCalendar) {
          items.push({
            label: "Add to calendar",
            icon: <CalendarIcon color={theme.textMuted} size={22} />,
            testID: "event-menu-calendar",
            onPress: () => {
              onAddToCalendar();
              dismiss();
            },
          });
        }
        items.push({
          label: "Copy link",
          icon: <LinkIcon color={theme.textMuted} size={22} />,
          testID: "event-menu-copy-link",
          onPress: () => {
            Clipboard.setStringAsync(link).then(
              () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}),
              onCopyFailed,
            );
            dismiss();
          },
        });
        if (onPin) {
          items.push({
            label: message.pinned ? "Unpin message" : "Pin message",
            icon: <PinIcon color={theme.textMuted} filled={message.pinned} />,
            testID: "event-menu-pin",
            onPress: () => {
              onPin();
              dismiss();
            },
          });
        }
        if (onHide) {
          items.push({
            label: "Hide message",
            icon: <BlockIcon color={theme.textMuted} />,
            testID: "event-menu-hide",
            onPress: () => {
              onHide();
              dismiss();
            },
          });
        }
        if (report) {
          items.push({
            label: "Report message",
            icon: <FlagIcon color={theme.textMuted} />,
            testID: "event-menu-report",
            onPress: () => setReporting(true),
          });
        }
        if (onDelete) {
          items.push({
            label: "Delete event",
            icon: <TrashIcon color={theme.danger} />,
            danger: true,
            testID: "event-menu-delete",
            onPress: () =>
              Alert.alert("Delete this event?", "It's removed for everyone, with everyone's answers.", [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Delete",
                  style: "destructive",
                  onPress: () => {
                    onDelete();
                    dismiss();
                  },
                },
              ]),
          });
        }
        return items.map((item) => (
          <Pressable
            key={item.label}
            testID={item.testID}
            accessibilityRole="menuitem"
            accessibilityLabel={item.label}
            onPress={() => {
              if (!closing()) item.onPress();
            }}
            style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          >
            {item.icon}
            <Text style={[styles.label, item.danger && styles.danger]}>{item.label}</Text>
          </Pressable>
        ));
      }}
    </Sheet>
  );
}

// As the poll menu's items.
function makeStyles(theme: Theme) {
  return StyleSheet.create({
    cut: {
      overflow: "hidden",
      borderRadius: tokens.radiusLg,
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
    danger: {
      color: theme.danger,
    },
  });
}

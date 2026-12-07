import {
  capReportNote,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  reportAudience,
  reportNoteLength,
} from "@stoop/core/reports";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ReportReason } from "@stoop/gen/stoop/chat/v1/report_pb";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Keyboard,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useActivity } from "../../activity/ActivityProvider";
import { useAlerts } from "../../alerts/AlertsProvider";
import { authorName } from "../../api/authors";
import { blockPerson, conversationsChanged } from "../../api/conversations";
import { reportMessage } from "../../api/reports";
import { useBlockedIds, useBlocks } from "../../blocks/BlocksProvider";
import { CheckIcon } from "../../components/Icons";
import SheetFrame from "../../components/SheetFrame";
import { useKeyboardHeight } from "../../hooks/useKeyboardHeight";
import { useSheet } from "../../hooks/useSheet";
import { type Theme, tokens, useTheme } from "../../theme";
import { reportRefusal } from "./reportRefusal";
import ReportSentStep from "./ReportSentStep";
import { afterReportSent, blockRefusal } from "./reportSent";

// Report message, in a menu's place (MessageMenu, PollMenu) as the emoji
// picker takes the message menu's: the menu's modal, scrim and card
// stay, and this sheet comes up under them (useSheet, on the menu's
// `shown`). Web's report dialog as a sheet: "Report message", one of
// five reasons (core/reports; Send report is off until one is picked),
// an optional note of up to 500 characters (counted as the server
// counts them, core/reports), and the line saying the
// space's admins will see the message and who reported it and that its
// author is not told, then Send report and Cancel. While the request is
// out Send report reads "Sending…", the reasons and the note are locked
// and a second press sends nothing. A refusal is said over Send report
// in plain words (reportRefusal), everything chosen kept, until the
// reason or the note changes. Cancel still works while the request is
// out: a refusal landing after the sheet has gone is the screen's to say
// (onLateFailure), as is a late "sent" (onSent). The sheet sits on the
// keyboard while the note has it, the buttons with it, and what does
// not fit scrolls, the note brought into view; a swipe down on the
// fields scrolls them, so only the sheet's top drags it away.
// `ref.dismiss` closes it from the menu's scrim and Android's back, and
// with it the modal.
//
// Sent, the same whether or not someone reported it first, the sheet
// stays and the form gives way to the "Report sent" step
// (ReportSentStep), which offers a block of the message's author as
// web's dialog does; the keyboard goes, the step is announced, and the
// reasons and the note are gone with the form, so nothing is sent
// twice. There is no step, and the sheet goes with the screen saying
// "Report sent" (onSent), when there is nobody to offer (reportSent.ts
// afterReportSent: blocked already on this server's held list,
// src/blocks, a deleted account, no author). The step's words scroll
// where a large text size leaves them no room over its buttons. "Block <author>" asks the
// server at once and then tells what a block from the profile tells
// (useProfileActions): the held block list, the Messages tab, the
// badges and the activity feed; then the sheet goes. A refusal is one
// line in the step; Done, the scrim, back and a drag down just close,
// while the block is out too, and then its answer still counts: a
// block that went through is told all the same, a refusal is the
// screen's to say (onLateFailure, "Couldn't block <author>").

export type ReportSheetHandle = { dismiss: () => void };

// What the sheet leaves above itself, over the keyboard, of the card.
const ABOVE = 48;
// The note's tallest before it scrolls within itself.
const NOTE_MAX_HEIGHT = 120;

export default forwardRef<
  ReportSheetHandle,
  {
    shown: SharedValue<number>;
    message: Message;
    // The server the message is on, for its held block list.
    serverId: string;
    spaceName: string;
    origin: string;
    token: string;
    onSent: () => void;
    onLateFailure: (text: string) => void;
    onClose: () => void;
  }
>(function ReportSheet({ shown, message, serverId, spaceName, origin, token, onSent, onLateFailure, onClose }, ref) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const window = useWindowDimensions();
  const sheet = useSheet(shown, onClose);
  const { dismiss, closing, hold } = sheet;
  useImperativeHandle(ref, () => ({ dismiss }), [dismiss]);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [noteFocused, setNoteFocused] = useState(false);
  // The report is in and the sheet is offering a block.
  const [sent, setSent] = useState(false);
  const [blocking, setBlocking] = useState(false);
  // Set at once, so two presses in one frame send one report, or ask
  // for one block.
  const sendingRef = useRef(false);
  const blockingRef = useRef(false);
  const blocks = useBlocks();
  const { refresh: refreshAlerts } = useAlerts();
  const { reload: reloadActivity } = useActivity();
  // Who is blocked as the report's answer lands, not as it was sent:
  // by ID, which holds a block noted before the list ever loaded too.
  const blockedIds = useBlockedIds(serverId);
  const blocked = useRef(blockedIds);
  blocked.current = blockedIds;
  const scroll = useRef<ScrollViewInstance>(null);
  // Whether the sheet is still there to say what became of the request.
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const send = async () => {
    if (reason === null || sendingRef.current || closing()) return;
    sendingRef.current = true;
    setSending(true);
    setFailure(null);
    try {
      await reportMessage(origin, token, message.id, reason, note.trim());
    } catch (err) {
      const text = reportRefusal(err);
      if (!mounted.current || closing()) {
        onLateFailure(text);
        return;
      }
      sendingRef.current = false;
      setSending(false);
      setFailure(text);
      return;
    }
    const sheetUp = mounted.current && !closing();
    const blockedNow = Array.from(blocked.current, (id) => ({ id }));
    if (afterReportSent({ sheetUp, author: message.author, blocked: blockedNow }) === "offer") {
      // The form's fields no longer keep swipes for themselves; the
      // step says whether its words do.
      hold(null);
      Keyboard.dismiss();
      setSent(true);
      AccessibilityInfo.announceForAccessibility("Report sent");
      return;
    }
    onSent();
    if (sheetUp) dismiss();
  };
  const block = async () => {
    const person = message.author;
    if (!person || blockingRef.current || closing()) return;
    blockingRef.current = true;
    setBlocking(true);
    setFailure(null);
    try {
      await blockPerson(origin, token, person.id);
    } catch (err) {
      const refusal = blockRefusal({
        sheetUp: mounted.current && !closing(),
        authorName: authorName(person),
        err,
      });
      if (refusal.where === "screen") {
        onLateFailure(refusal.text);
        return;
      }
      blockingRef.current = false;
      setBlocking(false);
      setFailure(refusal.text);
      return;
    }
    // What a block from the profile tells, whether or not the sheet is
    // still here.
    blocks.noteBlocked(serverId, person);
    conversationsChanged({ serverId, blockedId: person.id });
    void refreshAlerts();
    void reloadActivity();
    if (mounted.current && !closing()) dismiss();
  };
  const cancel = () => {
    if (!closing()) dismiss();
  };

  const author = message.author ? authorName(message.author) : "The author";
  const bottom = keyboard > 0 ? 8 : Math.max(insets.bottom, 8) + 8;
  const most = window.height - keyboard - insets.top - ABOVE;
  const sendable = reason !== null && !sending;

  return (
    <View style={{ marginBottom: keyboard }}>
      <SheetFrame
        sheet={sheet}
        style={[styles.sheet, { maxHeight: most, paddingBottom: bottom }]}
        accessibilityLabel={sent ? "Report sent" : "Report message"}
      >
        <View style={styles.handle} />
        {sent ? (
          <ReportSentStep
            spaceName={spaceName}
            authorName={author}
            blocking={blocking}
            failure={failure}
            onBlock={block}
            onDone={cancel}
            hold={hold}
          />
        ) : (
          <>
            <Text style={styles.heading} accessibilityRole="header">
              Report message
            </Text>
            <ScrollView
              ref={scroll}
              style={styles.scroll}
              contentContainerStyle={styles.fields}
              keyboardShouldPersistTaps="handled"
              persistentScrollbar
              // Swipes on the fields are the fields', from where they start;
              // shrunk for the keyboard with the note focused, the note and
              // the line under it are brought into view.
              onLayout={(event) => {
                hold(event.nativeEvent.layout.y);
                if (noteFocused) scroll.current?.scrollToEnd({ animated: true });
              }}
            >
              <View style={styles.field}>
                <Text style={styles.label}>What is wrong with it?</Text>
                <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel="What is wrong with it?">
                  {REPORT_REASONS.map((item) => {
                    const on = reason === item.reason;
                    return (
                      <Pressable
                        key={item.reason}
                        accessibilityRole="radio"
                        accessibilityLabel={item.label}
                        accessibilityState={{ checked: on, selected: on, disabled: sending }}
                        testID={`report-reason-${item.reason}`}
                        disabled={sending}
                        onPress={() => {
                          setReason(item.reason);
                          setFailure(null);
                        }}
                        style={({ pressed }) => [styles.option, on && styles.optionOn, pressed && styles.pressed]}
                      >
                        <View style={[styles.mark, on && styles.markOn]}>
                          {on && <CheckIcon color={theme.onAccent} size={13} />}
                        </View>
                        <Text style={styles.optionLabel}>{item.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              <View style={styles.field}>
                <View style={styles.noteHead}>
                  <Text style={styles.label}>Note (optional)</Text>
                  <Text style={styles.count}>
                    {reportNoteLength(note)}/{REPORT_NOTE_MAX}
                  </Text>
                </View>
                <TextInput
                  value={note}
                  onChangeText={(text) => {
                    setNote(capReportNote(text));
                    setFailure(null);
                  }}
                  editable={!sending}
                  multiline
                  placeholder="Anything the admins should know"
                  placeholderTextColor={theme.textMuted}
                  accessibilityLabel="Note (optional)"
                  testID="report-note"
                  onFocus={() => {
                    setNoteFocused(true);
                    scroll.current?.scrollToEnd({ animated: true });
                  }}
                  onBlur={() => setNoteFocused(false)}
                  style={[styles.input, noteFocused && styles.inputFocused]}
                />
              </View>
              <Text style={styles.audience}>{reportAudience(spaceName, author)}</Text>
            </ScrollView>
            <View style={styles.foot}>
              {failure && (
                <Text style={styles.failure} accessibilityRole="alert" accessibilityLiveRegion="polite">
                  {failure}
                </Text>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={sending ? "Sending" : "Send report"}
                accessibilityState={{ disabled: !sendable, busy: sending }}
                disabled={!sendable}
                testID="report-send"
                onPress={send}
                style={({ pressed }) => [styles.send, !sendable && styles.off, pressed && styles.sendPressed]}
              >
                <Text style={styles.sendText}>{sending ? "Sending…" : "Send report"}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel"
                testID="report-cancel"
                onPress={cancel}
                style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
            </View>
          </>
        )}
      </SheetFrame>
    </View>
  );
});

// As the poll form's sheet and the reminder form's choices.
function makeStyles(theme: Theme) {
  return StyleSheet.create({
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
    heading: {
      marginHorizontal: 8,
      marginBottom: 12,
      color: theme.text,
      fontSize: 17,
      fontWeight: "700",
    },
    scroll: {
      flexGrow: 0,
    },
    fields: {
      gap: 16,
      paddingHorizontal: 8,
      paddingBottom: 4,
    },
    field: {
      gap: 6,
    },
    label: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    options: {
      gap: 6,
    },
    option: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 48,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    optionOn: {
      borderColor: theme.accent,
    },
    pressed: {
      backgroundColor: theme.raised,
    },
    mark: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 1.5,
      borderColor: theme.textMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    markOn: {
      borderColor: theme.accent,
      backgroundColor: theme.accent,
    },
    optionLabel: {
      flex: 1,
      color: theme.text,
      fontSize: 16,
    },
    noteHead: {
      flexDirection: "row",
      justifyContent: "space-between",
    },
    count: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    input: {
      minHeight: 48,
      maxHeight: NOTE_MAX_HEIGHT,
      paddingHorizontal: 12,
      paddingTop: 12,
      paddingBottom: 12,
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
      color: theme.text,
      fontSize: 16,
      textAlignVertical: "top",
    },
    inputFocused: {
      borderColor: theme.accent,
    },
    audience: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    foot: {
      gap: 4,
      paddingTop: 12,
      paddingHorizontal: 8,
    },
    failure: {
      marginBottom: 4,
      color: theme.danger,
      fontSize: tokens.textUi,
    },
    send: {
      minHeight: 48,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: tokens.radiusLg,
      backgroundColor: theme.accent,
    },
    sendPressed: {
      opacity: 0.85,
    },
    off: {
      opacity: tokens.disabled,
    },
    sendText: {
      color: theme.onAccent,
      fontSize: 16,
      fontWeight: "600",
    },
    cancel: {
      minHeight: 48,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: tokens.radiusLg,
    },
    cancelText: {
      color: theme.text,
      fontSize: 16,
      fontWeight: "600",
    },
  });
}

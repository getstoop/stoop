import { capReportNote, REPORT_NOTE_MAX, REPORT_REASONS, reportNoteLength } from "@stoop/core/reports";
import type { MessageAuthor } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ReportReason } from "@stoop/gen/stoop/chat/v1/report_pb";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  AccessibilityInfo,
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
import { useBlockedIds } from "../../blocks/BlocksProvider";
import { CheckIcon } from "../../components/Icons";
import SheetFrame from "../../components/SheetFrame";
import { useKeyboardHeight } from "../../hooks/useKeyboardHeight";
import { useSheet } from "../../hooks/useSheet";
import { type Theme, tokens, useTheme } from "../../theme";
import AlsoBlockRow from "./AlsoBlockRow";
import { alsoBlockShown, reportSentNotice, sendLabel } from "./reportSent";

// The report form as a sheet, for a message (MessageReportSheet) and for
// a person (Profile/ProfileReportSheet). Each passes in its title, the
// line over the reasons, the lines saying who will see the report and
// that the reported is not told (core/reports, core/userReports), what
// is sent, how a refusal reads and what a block does; the rest below is
// the same for both.
//
// It takes a menu's place (MessageMenu, PollMenu, ProfileMenu) as the
// emoji picker takes the message menu's: the menu's modal and scrim
// stay, and this sheet comes up under them (useSheet, on the menu's
// `shown`). Web's report dialog as a sheet: the title ("Report message",
// "Report <name>"), one of five reasons (core/reports; Send report is
// off until one is picked), an optional note of up to 500 characters
// (counted as the server counts them, core/reports), and the line
// saying who will see the report, then Send report and Cancel. While
// the request is out Send report reads "Sending…", the reasons and the
// note are locked and a second press sends nothing. A refusal is said
// over Send report in plain words (`refusal`), everything chosen kept,
// until the reason or the note changes. Cancel still works while the
// request is out: a refusal landing after the sheet has gone is the
// screen's to say (onLateFailure), as is a late "sent" (onSent). The
// sheet sits on the keyboard while the note has it, the buttons with
// it, and what does not fit scrolls, the note brought into view; a
// swipe down on the fields scrolls them, so only the sheet's top drags
// it away. `ref.dismiss` closes it from the menu's scrim and Android's
// back, and with it the modal.
//
// Below the note, above that line, is an "Also block <name>" checkbox,
// off until ticked (AlsoBlockRow), for the person reported (a message's
// author, the profile's person) as web's dialog has it. It is not there
// where there is nobody to block (reportSent.ts alsoBlockShown: already
// blocked on this server's held list, src/blocks, a deleted account, no
// author). Send report sends the report first; only once the server has
// it, and only with the box ticked, does it ask for the block
// (`block`, which also tells what a block from the profile tells: the
// held block list, the Messages tab, the badges and the activity feed).
// The sheet then goes and the screen says "Report sent", with "<name> is
// blocked." or "Couldn't block <name>." after it (`onSent`,
// reportSentNotice): a block refused never undoes the report or brings
// the sheet back. Send report reads "Sending…" through both requests
// and sends nothing twice. A report refused blocks nobody.

export type ReportSheetHandle = { dismiss: () => void };

// Who a report is about, as the "Also block" box needs them: nobody when
// the message has no known author.
export type ReportedPerson = Pick<MessageAuthor, "id" | "deleted">;

// What the sheet leaves above itself, over the keyboard, of the card.
const ABOVE = 48;
// The note's tallest before it scrolls within itself.
const NOTE_MAX_HEIGHT = 120;

export default forwardRef<
  ReportSheetHandle,
  {
    shown: SharedValue<number>;
    // The sheet's title ("Report message") and the label over the
    // reasons.
    title: string;
    prompt: string;
    // Who will see the report, and that the person is not told.
    audience: string;
    // The test IDs' start: "report" or "user-report".
    testPrefix: string;
    // The server the report is on, for its held block list.
    serverId: string;
    // Who is reported and how the checkbox names them.
    person: ReportedPerson | undefined;
    personName: string;
    // Sends the report; a refusal is said by `refusal`.
    send: (reason: ReportReason, note: string) => Promise<void>;
    refusal: (err: unknown) => string;
    // Blocks the person and tells what a block tells; throws when the
    // server refuses.
    block: (person: ReportedPerson) => Promise<void>;
    // The report is in: the screen's words for it (reportSentNotice).
    onSent: (text: string) => void;
    onLateFailure: (text: string) => void;
    onClose: () => void;
  }
>(function ReportSheet(
  {
    shown,
    title,
    prompt,
    audience,
    testPrefix,
    serverId,
    person,
    personName,
    send: sendReport,
    refusal,
    block: blockPerson,
    onSent,
    onLateFailure,
    onClose,
  },
  ref,
) {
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
  const [alsoBlock, setAlsoBlock] = useState(false);
  // Set at once, so two presses in one frame send one report.
  const sendingRef = useRef(false);
  // Who is blocked, by ID, which holds a block noted before the list
  // ever loaded too; read as the report's answer lands.
  const blockedIds = useBlockedIds(serverId);
  const blocked = useRef(blockedIds);
  blocked.current = blockedIds;
  // Held as it was when Send report was pressed, so the row does not
  // go, and the sheet shrink, as the block lands while it still says
  // "Sending…".
  const rowAtSend = useRef<boolean | null>(null);
  const canBlock = rowAtSend.current ?? alsoBlockShown(person, blockedIds);
  const ticked = alsoBlock && canBlock;
  const tickedRef = useRef(ticked);
  tickedRef.current = ticked;
  const scroll = useRef<ScrollViewInstance>(null);
  // Set when the row is ticked; its next layout scrolls the fields
  // so that all of it shows (its top, if it is taller than what shows).
  const followGrowth = useRef(false);
  const view = useRef({ offset: 0, height: 0 });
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
    rowAtSend.current = canBlock;
    setSending(true);
    setFailure(null);
    try {
      await sendReport(reason, note.trim());
    } catch (err) {
      const text = refusal(err);
      if (!mounted.current || closing()) {
        onLateFailure(text);
        return;
      }
      sendingRef.current = false;
      rowAtSend.current = null;
      setSending(false);
      setFailure(text);
      return;
    }
    // The box as it stands as the answer lands: someone blocked
    // meanwhile needs no second block.
    let outcome: "none" | "blocked" | "failed" = "none";
    if (person && tickedRef.current && alsoBlockShown(person, blocked.current)) {
      try {
        await blockPerson(person);
        outcome = "blocked";
      } catch {
        outcome = "failed";
      }
    }
    const notice = reportSentNotice(personName, outcome);
    AccessibilityInfo.announceForAccessibility(notice);
    onSent(notice);
    if (mounted.current && !closing()) dismiss();
  };
  const cancel = () => {
    if (!closing()) dismiss();
  };

  const bottom = keyboard > 0 ? 8 : Math.max(insets.bottom, 8) + 8;
  const most = window.height - keyboard - insets.top - ABOVE;
  const sendable = reason !== null && !sending;

  return (
    <View style={{ marginBottom: keyboard }}>
      <SheetFrame
        sheet={sheet}
        style={[styles.sheet, { maxHeight: most, paddingBottom: bottom }]}
        accessibilityLabel={title}
      >
        <View style={styles.handle} />
        <Text style={styles.heading} accessibilityRole="header">
          {title}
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
          onScroll={(event) => {
            view.current.offset = event.nativeEvent.contentOffset.y;
          }}
          scrollEventThrottle={16}
          onLayout={(event) => {
            view.current.height = event.nativeEvent.layout.height;
            hold(event.nativeEvent.layout.y);
            if (noteFocused) scroll.current?.scrollToEnd({ animated: true });
          }}
        >
          <View style={styles.field}>
            <Text style={styles.label}>{prompt}</Text>
            <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel={prompt}>
              {REPORT_REASONS.map((item) => {
                const on = reason === item.reason;
                return (
                  <Pressable
                    key={item.reason}
                    accessibilityRole="radio"
                    accessibilityLabel={item.label}
                    accessibilityState={{ checked: on, selected: on, disabled: sending }}
                    testID={`${testPrefix}-reason-${item.reason}`}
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
              testID={`${testPrefix}-note`}
              onFocus={() => {
                setNoteFocused(true);
                scroll.current?.scrollToEnd({ animated: true });
              }}
              onBlur={() => setNoteFocused(false)}
              style={[styles.input, noteFocused && styles.inputFocused]}
            />
          </View>
          {canBlock && (
            <View
              onLayout={(event) => {
                if (!followGrowth.current) return;
                followGrowth.current = false;
                // Once the row has its new size: its top if it is taller
                // than what shows, else its bottom edge at the foot of what
                // shows, if it is below that.
                const { y, height } = event.nativeEvent.layout;
                const { offset, height: shown } = view.current;
                if (shown <= 0) return;
                const target = height > shown ? y : y + height - shown;
                const moves = height > shown ? offset !== y : y + height > offset + shown || y < offset;
                if (moves) scroll.current?.scrollTo({ y: Math.max(0, target), animated: true });
              }}
            >
              <AlsoBlockRow
                name={personName}
                checked={alsoBlock}
                disabled={sending}
                testID={`${testPrefix}-also-block`}
                onChange={(next) => {
                  setAlsoBlock(next);
                  // The row grows when ticked: show all of it once it has.
                  followGrowth.current = next;
                }}
              />
            </View>
          )}
          <Text style={styles.audience}>{audience}</Text>
        </ScrollView>
        <View style={styles.foot}>
          {failure && (
            <Text style={styles.failure} accessibilityRole="alert" accessibilityLiveRegion="polite">
              {failure}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={sending ? "Sending" : sendLabel(ticked, false)}
            accessibilityState={{ disabled: !sendable, busy: sending }}
            disabled={!sendable}
            testID={`${testPrefix}-send`}
            onPress={send}
            style={({ pressed }) => [
              styles.send,
              ticked && styles.sendDanger,
              !sendable && styles.off,
              pressed && styles.sendPressed,
            ]}
          >
            <Text style={styles.sendText}>{sendLabel(ticked, sending)}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel"
            testID={`${testPrefix}-cancel`}
            onPress={cancel}
            style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
        </View>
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
    sendDanger: {
      backgroundColor: theme.danger,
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

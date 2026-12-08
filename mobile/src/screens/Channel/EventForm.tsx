import {
  checkEventForm,
  EVENT_DETAILS_MAX,
  EVENT_TITLE_MAX,
  type EventField,
  type EventFormCheck,
  type EventForm as Form,
  eventCount,
  eventProblemText,
  newEventForm,
  withEventField,
} from "@stoop/core/eventForm";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { useEffect, useRef, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PeopleIcon } from "../../components/Icons";
import SheetFrame from "../../components/SheetFrame";
import { useKeyboardHeight } from "../../hooks/useKeyboardHeight";
import { useSheet } from "../../hooks/useSheet";
import { type Theme, tokens, useTheme } from "../../theme";
import EdgeFade from "./EdgeFade";
import { type EventRefusal, eventRefusal, problemShown, whoSeesEvent, withRoomChosen } from "./eventFormRules";
import EventPlaceFields from "./EventPlaceFields";
import EventTextField from "./EventTextField";
import EventTimeFields from "./EventTimeFields";

// What the sheet leaves above itself, over the keyboard, of the channel.
const ABOVE = 48;
// How long after the modal shows the title takes the caret (PollForm).
const FOCUS_DELAY_MS = 300;
// How often the times are judged again while the sheet is up, so a start
// that goes by meanwhile is said before it is sent (web's).
const TICK_MS = 15_000;
// How long a field given the caret, or a picker or list opened, gets for
// the keyboard to rise and the sheet to lay out before it is scrolled
// into view.
const REVEAL_DELAY_MS = 350;
// Room kept around a stretch scrolled into view; under it the fade over
// the fields' foot too.
const REVEAL_MARGIN = 8;
// How tall the fade the fields scroll under is, above the main button.
const FADE = 24;

type Section = "title" | "time" | "place" | "details";

// The stretch of the form each field is in, in the order they are laid
// out: the first with a problem is scrolled to when a submit is refused.
const SECTIONS: readonly [EventField, Section][] = [
  ["title", "title"],
  ["start", "time"],
  ["end", "time"],
  ["place", "place"],
  ["room", "place"],
  ["address", "place"],
  ["link", "place"],
  ["details", "details"],
];
const sectionOf = (field: EventField): Section => SECTIONS.find(([each]) => each === field)?.[1] ?? "title";

// An event's form (docs/architecture/messaging.md → Events), creating one
// from Event in the attach sheet or /event in the composer, or editing
// one from its card's menu: a sheet over a scrim drawn as the poll's form
// is (PollForm), with the heading and Cancel, the title, when
// (EventTimeFields), where (EventPlaceFields), details, a line on who
// will see it, and the main button at the foot. The rules are web's,
// shared (core/eventForm; an edit's core/eventEdit, through `checkForm`):
// a problem is said under its field, at once for one typing cannot mend
// (too long, a start gone by), otherwise once the field is left or the
// main button is pressed, which then says every one and sends nothing;
// the button looks off while anything is wrong. A voice room is chosen
// for the reader, the first the event may use; with none, a new event
// starts on In person. While the request is out the button reads
// `busyLabel` and the fields are locked; the screen sends it (onSubmit),
// and once the server has it the sheet goes (onDone). A refusal that
// names a field is said under it, any other over the button, everything
// kept. Cancel still works while the request is out, as on the poll's
// form: a refusal arriving after the sheet has gone is the screen's to
// say (onLateFailure). Cancel, a tap on the scrim, a swipe down from the
// top or Android's back closes it with nothing sent.
export default function EventForm({
  heading,
  submitLabel,
  busyLabel,
  failureLead,
  channel,
  spaceName,
  rooms,
  initial,
  isNew,
  checkForm = checkEventForm,
  startLocked = false,
  placeless = false,
  onSubmit,
  onDone,
  onLateFailure,
  onClose,
}: {
  // "Create an event", or "Edit event".
  heading: string;
  // The main button, and what it says while the request is out.
  submitLabel: string;
  busyLabel: string;
  // A refusal's lead: "Couldn't create the event".
  failureLead: string;
  // The channel the event is in, for who will see it.
  channel: Channel;
  spaceName: string;
  // The voice rooms the event may use (core/eventForm eventRooms).
  rooms: readonly Channel[];
  // The values it opens with: the title typed after /event, or the
  // event's own (core/eventEdit eventFormOf).
  initial: Partial<Form>;
  // A new event: the title takes the caret, unless /event filled it, and
  // with no voice room to use the form starts on In person.
  isNew: boolean;
  checkForm?: (form: Form, now: Date) => EventFormCheck;
  // The event has started: its start is shown but cannot change.
  startLocked?: boolean;
  // An edit of an event whose voice room was deleted: no room is chosen
  // for the reader, and "No place set" stays a choice, kept unless they
  // pick a place (core/eventEdit placeless).
  placeless?: boolean;
  // Sends the form; a rejection is the server's refusal.
  onSubmit: (form: Form) => Promise<void>;
  // The request went through while the sheet was still up.
  onDone: () => void;
  // The request was refused after the sheet had gone.
  onLateFailure: (err: unknown) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const window = useWindowDimensions();
  const shown = useSharedValue(0);
  const sheet = useSheet(shown, onClose);
  const { dismiss, closing, hold, fade } = sheet;
  const firstRoom = rooms[0]?.id;
  const [form, setForm] = useState(() =>
    placeless ? newEventForm(initial) : withRoomChosen(newEventForm(initial), firstRoom, isNew),
  );
  const [startsFilled] = useState(!isNew || form.title !== "");
  const [now, setNow] = useState(() => new Date());
  // The fields left once, whose every problem is said, and whether the
  // main button was pressed, which says them all.
  const [visited, setVisited] = useState<ReadonlySet<EventField>>(() => new Set());
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<EventRefusal | null>(null);
  const [posting, setPosting] = useState(false);
  const title = useRef<TextInputInstance>(null);
  // The fields' scroll: where it is, how much shows, how much there is,
  // and where each stretch sits in it, to keep the one in use in view.
  const scroll = useRef<ScrollViewInstance>(null);
  const scrolled = useRef(0);
  const shownHeight = useRef(0);
  const [overflows, setOverflows] = useState(false);
  const contentHeight = useRef(0);
  const sections = useRef(new Map<Section, { y: number; height: number }>());
  // Whether the sheet is still there to say what became of the request,
  // and the guard against a second, set at once.
  const mounted = useRef(true);
  const postingNow = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const tick = setInterval(() => setNow(new Date()), TICK_MS);
    return () => {
      mounted.current = false;
      clearInterval(tick);
    };
  }, []);
  const check = checkForm(form, now);

  const change = (update: (current: Form) => Form) => {
    if (posting) return;
    setRefused(null);
    // Voice room picked again with none chosen: the first room, unless
    // having none is the event's own "No place set".
    setForm((current) => (placeless ? update(current) : withRoomChosen(update(current), firstRoom, false)));
    setNow(new Date());
  };
  const leave = (field: EventField) => setVisited((current) => (current.has(field) ? current : new Set(current).add(field)));

  const errorOf = (field: EventField): string | null => {
    if (refused?.field === field) return refused.text;
    const problem = check.problems[field];
    if (!problem) return null;
    return problemShown(problem, { tried, visited: visited.has(field) }) ? eventProblemText(field, problem) : null;
  };

  const reveal = (section: Section) =>
    setTimeout(() => {
      const at = sections.current.get(section);
      if (!at || !mounted.current) return;
      const from = at.y - REVEAL_MARGIN;
      const to = at.y + at.height + REVEAL_MARGIN + FADE;
      const height = shownHeight.current;
      if (to - from > height) scroll.current?.scrollTo({ y: Math.max(0, from), animated: true });
      else if (to > scrolled.current + height) scroll.current?.scrollTo({ y: to - height, animated: true });
      else if (from < scrolled.current) scroll.current?.scrollTo({ y: Math.max(0, from), animated: true });
    }, REVEAL_DELAY_MS);
  const placed = (section: Section) => (event: { nativeEvent: { layout: { y: number; height: number } } }) => {
    const { y, height } = event.nativeEvent.layout;
    sections.current.set(section, { y, height });
  };

  const submit = async () => {
    if (postingNow.current || closing()) return;
    // Judged again at this moment: the start may have gone by.
    const sentAt = new Date();
    setNow(sentAt);
    const judged = checkForm(form, sentAt);
    if (!judged.ok) {
      setTried(true);
      const first = SECTIONS.find(([field]) => judged.problems[field]);
      if (first) reveal(first[1]);
      return;
    }
    postingNow.current = true;
    setPosting(true);
    setRefused(null);
    try {
      await onSubmit(form);
    } catch (err) {
      postingNow.current = false;
      if (!mounted.current || closing()) onLateFailure(err);
      else {
        const said = eventRefusal(err, failureLead);
        setRefused(said);
        setPosting(false);
        if (said.field) reveal(sectionOf(said.field));
      }
      return;
    }
    if (!mounted.current || closing()) return;
    onDone();
    dismiss();
  };

  const bottom = keyboard > 0 ? 8 : Math.max(insets.bottom, 8) + 8;
  const most = window.height - keyboard - insets.top - ABOVE;
  const failure = refused && refused.field === null ? refused.text : null;

  return (
    <Modal
      transparent
      visible
      animationType="none"
      onRequestClose={dismiss}
      // The title takes the caret a moment after the modal shows
      // (PollForm says why); not when /event filled it, nor in an edit.
      onShow={() => {
        if (!startsFilled) setTimeout(() => title.current?.focus(), FOCUS_DELAY_MS);
      }}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <GestureHandlerRootView style={styles.fill} onAccessibilityEscape={dismiss}>
        <Animated.View style={[styles.scrim, fade]} pointerEvents="none" />
        <Pressable
          style={styles.fill}
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={dismiss}
          testID="event-form-close"
        />
        <View style={{ marginBottom: keyboard }}>
          <SheetFrame sheet={sheet} style={[styles.sheet, { maxHeight: most, paddingBottom: bottom }]} accessibilityLabel={heading}>
            <View style={styles.handle} />
            <View style={styles.title}>
              <Text style={styles.heading} accessibilityRole="header">
                {heading}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel"
                testID="event-form-cancel"
                onPress={() => {
                  if (!closing()) dismiss();
                }}
                style={styles.cancel}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
            </View>
            <ScrollView
              ref={scroll}
              style={styles.scroll}
              contentContainerStyle={styles.fields}
              keyboardShouldPersistTaps="handled"
              persistentScrollbar
              // Swipes on the fields are the fields', from where they start.
              onLayout={(event) => {
                hold(event.nativeEvent.layout.y);
                shownHeight.current = event.nativeEvent.layout.height;
                setOverflows(contentHeight.current > shownHeight.current + 1);
              }}
              onContentSizeChange={(_width, height) => {
                contentHeight.current = height;
                setOverflows(height > shownHeight.current + 1);
              }}
              onScroll={(event) => {
                scrolled.current = event.nativeEvent.contentOffset.y;
              }}
              scrollEventThrottle={16}
            >
              <EventTextField
                label="Title"
                value={form.title}
                onChangeText={(text) => change((current) => withEventField(current, "title", text))}
                onBlur={() => leave("title")}
                onFocus={() => reveal("title")}
                onLayout={placed("title")}
                inputRef={title}
                locked={posting}
                placeholder="What's happening?"
                counter={eventCount(form.title, EVENT_TITLE_MAX)}
                error={errorOf("title")}
                maxLength={EVENT_TITLE_MAX * 2}
                testID="event-title"
              />
              <View onLayout={placed("time")}>
                <EventTimeFields
                  form={form}
                  now={now}
                  errors={{ start: errorOf("start"), end: errorOf("end") }}
                  locked={posting}
                  startLocked={startLocked}
                  onChange={change}
                  onLeave={leave}
                  onPickerShown={() => reveal("time")}
                />
              </View>
              <View onLayout={placed("place")}>
                <EventPlaceFields
                  form={form}
                  rooms={rooms}
                  errors={{
                    place: errorOf("place"),
                    room: errorOf("room"),
                    address: errorOf("address"),
                    link: errorOf("link"),
                  }}
                  locked={posting}
                  noPlace={placeless}
                  onChange={change}
                  onLeave={leave}
                  onReveal={() => reveal("place")}
                />
              </View>
              <EventTextField
                label="Details"
                value={form.details}
                onChangeText={(text) => change((current) => withEventField(current, "details", text))}
                onBlur={() => leave("details")}
                onFocus={() => reveal("details")}
                onLayout={placed("details")}
                locked={posting}
                counter="Optional"
                error={errorOf("details")}
                multiline
                maxLength={EVENT_DETAILS_MAX * 2}
                testID="event-details"
              />
              <View style={styles.audience}>
                <PeopleIcon color={theme.textMuted} size={16} />
                <Text style={styles.audienceText}>{whoSeesEvent(channel, spaceName)}</Text>
              </View>
            </ScrollView>
            {/* The main button on a strip of the sheet's own, the fields
                fading out into it while they scroll under it (PollForm). */}
            <View style={styles.foot}>
              {overflows && (
                <View style={styles.fade} pointerEvents="none">
                  <EdgeFade edge="bottom" height={FADE} color={theme.panel} />
                </View>
              )}
              {failure && (
                <Text style={[styles.error, styles.failure]} accessibilityRole="alert">
                  {failure}
                </Text>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={posting ? busyLabel : submitLabel}
                accessibilityState={{ disabled: posting, busy: posting }}
                accessibilityHint={check.ok ? undefined : "Says what is missing"}
                disabled={posting}
                testID="event-submit"
                onPress={submit}
                style={({ pressed }) => [styles.post, (!check.ok || posting) && styles.off, pressed && styles.postPressed]}
              >
                <Text style={styles.postText}>{posting ? busyLabel : submitLabel}</Text>
              </Pressable>
            </View>
          </SheetFrame>
        </View>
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
    title: {
      flexDirection: "row",
      alignItems: "center",
      marginLeft: 12,
      marginRight: 4,
      marginBottom: 8,
    },
    heading: {
      flex: 1,
      color: theme.text,
      fontSize: 17,
      fontWeight: "700",
    },
    cancel: {
      minHeight: 44,
      paddingHorizontal: 8,
      justifyContent: "center",
    },
    cancelText: {
      color: theme.accent,
      fontSize: 16,
    },
    scroll: {
      flexGrow: 0,
    },
    fields: {
      gap: 12,
      paddingHorizontal: 8,
      paddingBottom: 4,
    },
    audience: {
      flexDirection: "row",
      gap: 6,
    },
    audienceText: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    error: {
      color: theme.danger,
      fontSize: tokens.textSm,
    },
    foot: {
      paddingTop: 12,
      backgroundColor: theme.panel,
    },
    // Over the fields' foot, just above the strip.
    fade: {
      position: "absolute",
      left: 0,
      right: 0,
      top: -FADE,
      height: FADE,
    },
    failure: {
      marginHorizontal: 8,
      marginBottom: 8,
      fontSize: tokens.textUi,
    },
    post: {
      minHeight: 48,
      marginHorizontal: 8,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: tokens.radiusLg,
      backgroundColor: theme.accent,
    },
    postPressed: {
      opacity: 0.85,
    },
    off: {
      opacity: tokens.disabled,
    },
    postText: {
      color: theme.onAccent,
      fontSize: 16,
      fontWeight: "600",
    },
  });
}

import type { UploadedFile } from "@stoop/core/attachments";
import {
  type Command,
  type CommandName,
  commandsOffered,
  type ParsedCommand,
  parseCommand,
  pickedText,
} from "@stoop/core/commands";
import type { Format } from "@stoop/core/editor/formats";
import { clipLength, clock } from "@stoop/core/clips";
import { customEmojiTokens } from "@stoop/core/customEmoji";
import { fromMarkdown, toMarkdown } from "@stoop/core/editor/markdown";
import { isBlankMessage, plainText } from "@stoop/core/markdown";
import type { Replace } from "@stoop/core/mentionPicks";
import { MAX_MESSAGE_LENGTH, typedMentionEnding, withTypedMentions, writtenLength } from "@stoop/core/mentions";
import { messagePreview } from "@stoop/core/messagePreview";
import { replaceShortcodes } from "@stoop/core/shortcodes";
import { restoreDraft } from "@stoop/core/unsent";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import { forwardRef, type ReactNode, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { authorName } from "../../api/authors";
import type { DraftAddress } from "../../api/drafts";
import { recentEmoji } from "../../api/emoji";
import type { LocalFile, UploadOptions } from "../../api/files";
import { useCallHasAudio } from "../../call/CallProvider";
import type { AudioPlayback } from "../../components/Attachments/audio";
import {
  CameraIcon,
  CheckIcon,
  CloseIcon,
  ExternalIcon,
  MicIcon,
  PencilIcon,
  PlusIcon,
  QuoteReplyIcon,
  SendIcon,
  SmileyIcon,
} from "../../components/Icons";
import type { LinkDraft } from "../../../modules/stoop-rich-text";
import { useCustomEmoji } from "../../customEmoji/CustomEmojiProvider";
import { openSettings } from "../../openSettings";
import { useCurrentServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import { afterKeyboard } from "./afterKeyboard";
import AlsoSendRow from "./AlsoSendRow";
import AttachmentCount from "./AttachmentCount";
import AttachmentStrip from "./AttachmentStrip";
import AttachSheet from "./AttachSheet";
import { cameraBlocked, captureOff } from "./cameraClip";
import { KEYBOARD_ASKS, keyboardWasPutAway } from "./cardKeyboard";
import { useComposerAbove } from "./composerAbove";
import ComposerEmojiPicker from "./ComposerEmojiPicker";
import ComposerFrame from "./ComposerFrame";
import FormatRow from "./FormatRow";
import LinkDialog from "./LinkDialog";
import { MIC_REFUSED, micBlocked, NOT_STARTED, TOO_SHORT, TOO_SMALL, UNSAVED, voiceLimitMs } from "./recording";
import RecordingStrip from "./RecordingStrip";
import RichField, { type RichFieldHandle } from "./RichField";
import { saveFailure, sendFailure } from "./sendFailure";
import { useAttachments } from "./useAttachments";
import { useCommandQuery } from "./useCommandQuery";
import { useEmojiQuery } from "./useEmojiQuery";
import type { ComposerMentions } from "./useMentionNames";
import { useMentionQuery } from "./useMentionQuery";
import { restoredDraft, useSavedDraft } from "./useSavedDraft";
import { useTypingSignal } from "./useTypingSignal";
import { type RecorderProblem, useVoiceRecorder } from "./useVoiceRecorder";

// Where a message is written: one control in two states. At rest it is a
// pill floating over the list, Attach and "Message #channel"; tapped, it
// becomes a card above the keyboard, the text on top and under it
// Attach, Aa (which opens the formatting row), @, the emoji button, the
// microphone, the camera and Send. Losing focus
// returns it to the pill, the draft kept. The surface grows from the
// one's height to the other's, Attach where it was (ComposerFrame). The
// text is the native rich text field (RichField), which shows a draft
// formatted, its markers never; the draft is held here as Markdown, and
// the pill shows it as plain words.
//
// The draft is kept on the device under its account and conversation
// (`draftAddress`, useSavedDraft): the field opens on what was there,
// and the words are saved as they change, as the app leaves the front
// and as the composer goes, so going back, a session ending or the app
// being killed loses nothing. A stored quote is the screen's to put back
// (`onRestoreQuote`), once it can see whether the message is loaded.
// Emptying the field and leaving is how a draft is discarded.
//
// Attach, in either state, puts the keyboard away and opens the attach
// sheet (AttachSheet); the photo library, the camera or files picked
// there opens that system picker once the sheet has gone (pickers.ts),
// and the card comes back with what was
// picked along its top (AttachmentStrip), each uploading as it arrives
// (useAttachments). Send waits, dimmed and saying so to a screen reader,
// while any is uploading; one that failed is left out of the send, and a
// message may be files alone. With the keyboard down the pill shows a
// paperclip and how many files are held, before the draft. A refused
// send puts its files back with the draft, ahead of any picked since.
// Where the screen opens command forms (`onCommand`, below), the sheet
// has the ones offered here under its sources (Poll, Find a time and Reminder in a
// channel or a conversation, Event too in a space's text channel, none in
// a thread), each handing over to the screen once the sheet has gone,
// with no words.
//
// The microphone in the card's buttons records a voice clip
// (useVoiceRecorder): once the microphone is open the keyboard goes and
// the card holds the recording strip in the field's and the buttons'
// place (RecordingStrip: the time, the level, the limit, Discard and
// Stop), so nothing is sent meanwhile. Stop, or the limit, brings the
// card back with the clip among its files, uploading like any of them
// and playing from the phone (PendingClip); Discard brings it back
// without. A recording a call, a covered screen (`focused`) or the
// background ended is kept the same way, the pill counting it, the card
// left down. One under half a second, or with no file to send, is
// dropped, and the card says so. In a call, and until one left has
// closed, the button is dimmed and a press says "Leave the call to
// record"; while another composer records, "Already recording"; with
// ten files held it says there is no room; a microphone refused says so
// over Open Settings. Each is a line in the card, gone when the card
// closes or a message is sent. It is disabled during an edit and while a
// send is out.
//
// The camera beside it opens the system camera for a video
// (useAttachments recordCamera), which comes back among the files as a
// camera clip, held and sent as a picked video is. There is no camera
// of the app's own and no limit on the clip's length but the server's
// cap on a file. What plays is paused first, as for a recording. The
// microphone's reasons are its own: in a call, while another composer
// records and with ten files held it is dimmed and a press says why.
// Both buttons are disabled during an edit, while a send is out, and
// from the press of either until it is done with, so a recording and
// the camera never run together (cameraClip.ts captureOff).
//
// A message being quoted (`replyTo`, the screen's to hold) is the card's
// first line, the reply strip: "Replying to NAME · the first words", and
// Cancel reply, which drops it and keeps the draft. The pill says
// "Replying to NAME" with the strip's arrow, or the draft under that
// arrow, so the quote shows while the keyboard is down. `ref.open` puts
// the card up with the field focused, as a quote picked from the
// message menu does once the menu has gone.
//
// Sending is send-then-merge, never a pending row: the draft, the files
// and the quote are cleared as Send is pressed and the row appears when the
// server answers (or its event lands first; core/channelScreen `sent`).
// A refusal puts the draft back ahead of anything typed since, with the
// server's words under it, and the quote back unless another was picked
// meanwhile (web's rule); pressing Send again is the retry. The words
// are held on the device apart from the draft while the send is out, and
// a refusal after the screen was left joins them to the stored draft, so
// they are there on return.
//
// Typing a @handle or #name in the card lists who or what it may name over
// the card (useMentionQuery, MentionList), and a pick puts a pill in the
// field, one unit to the caret and to a backspace; the @ button beside Aa
// types an "@" that opens the list. A @handle or #name typed in full that
// exactly one person, group or channel has becomes a pill as the word
// ends (core/mentions typedMentionEnding), as web's editor makes one, and
// any left as words go as their tokens on send (withTypedMentions).
//
// Typing a colon and two letters or more lists the emoji they may name,
// the server's own and standard ones, over the card (useEmojiQuery,
// EmojiList), but not in code or a link's words; a pick puts a custom
// emoji in as a pill the field draws as its image, or a standard one as
// itself. A :name: typed in full goes as its emoji on send and save, a
// standard one's as the emoji and a custom one's as its token (core
// replaceShortcodes, as web's composer and editor send them). The emoji
// button after @ opens the picker reactions use, as a sheet over the
// card with the keyboard put away (ComposerEmojiPicker); a pick goes in
// at the caret by web's rules (emojiInsert), and the keyboard comes back
// either way, the card open throughout. Adding custom emoji stays on web.
//
// Where the screen opens command forms (`onCommand`), a draft of "/" and
// letters lists the commands offered here over the card instead
// (core/commands, useCommandQuery, CommandList), shut while a @handle or
// #name is typed. A tap on one, or Send on a draft that starts with a
// known name (then a space or the end), opens that command's form with
// the words after the name, read as a send reads them, and sends
// nothing: the words leave the field and do not come back if the form
// is cancelled, while the files and a quote stay for the next message.
// An unknown "/word" is a message; a thread's composer offers none and
// sends one as typed; an edit never runs one.
//
// In a thread (`inThread`) the pill says "Reply in thread", and the card
// has "Also send to #channel" over the field, a checkbox that sends the
// reply to the channel's timeline as well. As on web it is cleared by
// each send and set again by a refusal.
//
// A message being edited (`editing`, the screen's to hold, never
// together with a quote) puts the composer in editing mode: the draft
// is set aside, the field holds the message,
// the strip says "Editing message" with Cancel editing, Attach is dimmed
// and the files held are out of sight, since an edit changes words only,
// and Send is Save; the pill says
// "Editing message" under the pencil while the keyboard is down. The
// field loads the message's Markdown as it is stored, its mentions as
// mentions, and Save sends what the field holds as EditMessage; the
// answer merges like a send's. Words unchanged (the content, or the
// content as the field writes it back) end the
// edit with no request; none at all are refused with web's wording, the
// edit going on; a refusal keeps the edited words with the server's
// under them, and Cancel editing waits for the answer. Editing ends on
// Save, Cancel editing, or the screen letting the message go (deleted,
// or quoted instead), and the set-aside draft comes back each way. A
// copy of the same message arriving edited elsewhere leaves the field's
// words alone; saving then replaces it, as on web. A send refused while
// an edit is open puts its words into the draft set aside, never into
// the field, and its reason waits for the edit to end.

// The pill's height and the gap under it, for the screen to keep the
// list's newest message clear of it.
export const PILL = 48;
export const GAP = 8;

const MAX_LINES = 6;

// Under this window width the card's row of seven 40pt buttons and their
// gaps (308) doesn't fit inside the card (the window less 32), as on an
// iPhone SE with Display Zoom (320) or an Android phone at its largest
// display size: the row is drawn at 36 with gaps of 2 (266) instead.
const NARROW_WINDOW = 340;

// Where the emoji list stays shut: an emoji there would be its words.
const EMOJI_OFF: Format[] = ["code", "codeblock", "link"];

export type ComposerHandle = { open: () => void };

export default forwardRef<
  ComposerHandle,
  {
    // #name, or a conversation's title (core headerPlace), for "Message …".
    place: string;
    // Who and what a handle typed here names, and the server and session
    // the list's avatars are fetched with.
    mentionNames: ComposerMentions;
    origin: string;
    token: string;
    // A thread's composer, with Also send to the channel.
    inThread?: boolean;
    // A space's text channel: not a conversation, nor a voice room's
    // chat. Only there is an event offered (core/commands).
    textChannel?: boolean;
    // A command picked or sent, or its form picked in the attach sheet:
    // the screen opens its form, starting with the words typed after the
    // name (core/commands). None, no commands and no forms.
    onCommand?: (command: CommandName, text: string) => void;
    // Whose draft this is, and where: the server, the account, the
    // channel and the root (api/drafts).
    draftAddress: DraftAddress;
    // The channel's space, empty for a conversation.
    spaceId: string;
    // A restored draft's quote, for the screen to set if the message is
    // loaded; none takes back one still waiting.
    onRestoreQuote: (messageId: string | undefined) => void;
    send: (content: string, replyToMessageId: string, alsoSend: boolean, attachmentIds: string[]) => Promise<void>;
    // A picked file, uploaded for this channel; an upload in parts that
    // failed, removed from the server; and the server's cap on one file
    // and its part size, once known (0 when it has no chunked uploads).
    upload: (file: LocalFile, options: UploadOptions) => Promise<UploadedFile>;
    cancelUpload: (uploadId: string) => void;
    maxUploadBytes: number;
    uploadPartBytes: () => Promise<number>;
    // The screen's audio player: a recording pauses it, and a recorded
    // clip plays on it.
    playback: AudioPlayback;
    // The screen is the one in front, nothing over it: a recording
    // stops, its clip kept, when it is not.
    focused: boolean;
    edit: (messageId: string, content: string) => Promise<void>;
    // The message being quoted, if any.
    replyTo: Message | null;
    onCancelReply: () => void;
    // A refused send's quote, coming back.
    onReply: (message: Message) => void;
    // The reader's own message being edited, if any.
    editing: Message | null;
    // Saved, or Cancel editing.
    onEditDone: () => void;
  }
>(function Composer(
  {
    place,
    mentionNames,
    origin,
    token,
    inThread = false,
    textChannel = false,
    onCommand,
    draftAddress,
    spaceId,
    onRestoreQuote,
    send,
    upload,
    cancelUpload,
    maxUploadBytes,
    uploadPartBytes,
    playback,
    focused,
    edit,
    replyTo,
    onCancelReply,
    onReply,
    editing,
    onEditDone,
  },
  ref,
) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const narrow = useWindowDimensions().width < NARROW_WINDOW;
  // The draft kept on the device for this conversation is the field's
  // first state.
  const [restored] = useState(() => restoredDraft(draftAddress));
  const [draft, setDraft] = useState(restored?.text ?? "");
  const signalTyping = useTypingSignal(spaceId, draftAddress);
  // Counts the drafts put in the field from outside, so it loads each
  // (RichField loadKey), even one whose Markdown is what it already holds.
  const [loads, setLoads] = useState(0);
  // The same count as it stands, for a callback made renders ago.
  const loadsNow = useRef(0);
  const putDraft = (text: string | ((typedSince: string) => string)) => {
    setDraft(text);
    setLoads((count) => count + 1);
    loadsNow.current++;
  };
  const [writing, setWriting] = useState(false);
  const [formatting, setFormatting] = useState(false);
  const [sending, setSending] = useState(false);
  const [alsoSend, setAlsoSend] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The caret's line up to the caret, for the mention list, and the
  // formats in effect there, for the format row.
  const [before, setBefore] = useState<string | null>(null);
  const [formats, setFormats] = useState<Format[]>([]);
  // The files held, and the attach sheet; back to the card after a pick.
  const attachments = useAttachments(
    { upload, cancel: cancelUpload, maxBytes: maxUploadBytes, partBytes: uploadPartBytes },
    () => openCard(),
    onCommand && ((form) => onCommand(form, "")),
  );
  const input = useRef<RichFieldHandle>(null);
  // The draft set aside while a message is edited, to come back after,
  // and a send's refusal that waits with it.
  const setAside = useRef("");
  const heldError = useRef<string | null>(null);
  // Which message the field holds for editing, so a change of it (in,
  // out, or to another message) is taken in the same render, while a
  // copy of the same one, edited elsewhere, leaves the field alone; and a
  // count of the edits begun, so a Save's answer is only the edit it was
  // pressed in.
  const editingShown = useRef<string | null>(null);
  const session = useRef(0);
  const editingId = editing?.id ?? null;
  if (editingShown.current !== editingId) {
    session.current++;
    if (editingShown.current === null) {
      setAside.current = draft;
      heldError.current = error;
    }
    editingShown.current = editingId;
    if (editing) {
      putDraft(editing.content);
      setError(null);
    } else {
      putDraft(setAside.current);
      setError(heldError.current);
      heldError.current = null;
    }
  }
  // Saved as it changes: the field, or while the field holds an edit the
  // draft set aside for it (an edit begun drops the quote, so a stored
  // quote goes with it; nothing of the edit is saved).
  const { startSend } = useSavedDraft({
    address: draftAddress,
    restored,
    words: { text: editingShown.current !== null ? setAside.current : draft, quotedMessageId: replyTo?.id },
    onRestoreQuote,
  });
  // The link dialog or the emoji picker is up: the field losing the
  // keyboard to it doesn't close the card.
  const holding = useRef(false);
  // Send pressed again before React commits the sending state must not
  // send twice, so the guard is a ref as well.
  const sendingRef = useRef(false);
  // The quote as it stands when a send's answer lands.
  const replyToRef = useRef(replyTo);
  replyToRef.current = replyTo;
  const glass = Platform.OS === "ios" && isLiquidGlassAvailable();
  // A pick from the mention or emoji list in place of its query.
  const replaceQuery = ({ count, text, mention }: Replace) =>
    mention ? input.current?.insertMention(count, mention, text) : input.current?.replaceBeforeCaret(count, text);
  const mentions = useMentionQuery({
    before,
    writing,
    names: mentionNames,
    origin,
    token,
    replace: replaceQuery,
  });
  const server = useCurrentServer();
  const { list: customEmoji } = useCustomEmoji(server.id);
  const emojiTokens = useMemo(() => customEmojiTokens(customEmoji), [customEmoji]);
  const { myUserId, channelAndHere } = mentionNames;
  const reader = useMemo(() => ({ userId: myUserId, channelAndHere }), [myUserId, channelAndHere]);
  const emoji = useEmojiQuery({
    before,
    open: writing && !mentions.active && !formats.some((format) => EMOJI_OFF.includes(format)),
    list: customEmoji,
    origin,
    token,
    replace: replaceQuery,
  });
  // What is sent for words as typed: a handle typed in full as its
  // token, and a :name: as its emoji.
  const written = (text: string) => replaceShortcodes(withTypedMentions(text, mentionNames), emojiTokens);
  // Where this composer is, for the commands it offers; none where the
  // screen opens no forms, and none in an edit.
  const commandPlace = { thread: inThread, canPost: true, spaceTextChannel: textChannel, opens: MOBILE_FORMS };
  const commandsOn = !!onCommand && !editing;
  const commandList = useCommandQuery({
    draft,
    open: commandsOn && writing && !mentions.active && !emoji.active,
    place: commandPlace,
    onPick: (command) => void pickCommand(command),
  });
  useComposerAbove(mentions.list ?? emoji.list ?? commandList);

  // The card, with the field focused: mounted so (autoFocus), and focused
  // once more on the frame after it is up, since Android does not always
  // honour autoFocus on a field mounted as a modal goes; or focused again
  // if it is already up.
  const focusWanted = useRef(false);
  const recordingNow = useRef(false);
  const openCard = () => {
    // The strip has the card while a clip is recorded.
    if (recordingNow.current) return;
    if (writing) {
      input.current?.focus();
      return;
    }
    focusWanted.current = true;
    setWriting(true);
  };
  useImperativeHandle(ref, () => ({ open: openCard }), [writing]);
  // The card back after a recording, or after the Camera button's
  // camera, once the keyboard that went as it began says it has gone. On Android that is said as it
  // starts to go, so the card may be back while it still is: the
  // keyboard's rule below is what keeps the card up then.
  const openCardLatest = useRef(openCard);
  openCardLatest.current = openCard;
  const cardWait = useRef<(() => void) | null>(null);
  const openCardAfterKeyboard = () => {
    cardWait.current?.();
    cardWait.current = afterKeyboard(() => {
      cardWait.current = null;
      openCardLatest.current();
    });
  };
  useEffect(() => () => cardWait.current?.(), []);
  useEffect(() => {
    if (!writing || !focusWanted.current) return;
    focusWanted.current = false;
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [writing]);

  // When the keyboard last came up for the card as it now stands: not
  // yet as the card opens. While none has, the field asks for it a few
  // more times, since a keyboard asked for while the last is still
  // going may never come.
  const shownAt = useRef(0);
  const openedAt = useRef(0);
  useEffect(() => {
    shownAt.current = 0;
    if (!writing) return;
    openedAt.current = Date.now();
    const asks = KEYBOARD_ASKS.map((after) =>
      setTimeout(() => {
        if (shownAt.current === 0 && !holding.current) input.current?.focus();
      }, after),
    );
    return () => asks.forEach(clearTimeout);
  }, [writing]);
  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidShow", () => {
      shownAt.current = Date.now();
    });
    return () => sub.remove();
  }, []);

  // Android hides the keyboard (the back gesture) without blurring the
  // field; iOS blurs it, so the field's own onBlur covers it there. Only
  // a keyboard the member put away closes the card (cardKeyboard.ts):
  // the going of the one before this card's, said late, is ignored, and
  // the field asks for its keyboard again.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = Keyboard.addListener("keyboardDidHide", () => {
      if (holding.current) return;
      const now = Date.now();
      if (keyboardWasPutAway(now - openedAt.current, shownAt.current ? now - shownAt.current : null)) {
        input.current?.blur();
        return;
      }
      shownAt.current = 0;
      input.current?.focus();
    });
    return () => sub.remove();
  }, []);

  // The voice recorder. A call has the microphone, until one left has
  // closed, so none starts then, and joining one ends a recording with
  // its clip kept.
  const inCall = useCallHasAudio();
  // Why the microphone did not record, said in the card; with the way
  // to the system's settings when it was refused there.
  const [micNotice, setMicNotice] = useState<{ text: string; settings?: boolean } | null>(null);
  const recorder = useVoiceRecorder({
    maxUploadBytes,
    inCall,
    focused,
    // What plays would be recorded.
    onStart: () => playback.pause(),
    onClip: (clip, end) => {
      attachments.addClip(clip);
      AccessibilityInfo.announceForAccessibility(`Voice clip recorded, ${clipLength(clip.clip.durationMs)}`);
      // Stop opens the card itself; taken by a call, a covered screen or
      // the background, the clip waits in the pill.
      if (end === "limit") openCardAfterKeyboard();
    },
    onProblem: (problem, end) => {
      setMicNotice({ text: PROBLEMS[problem], settings: problem === "refused" });
      // Said in the card, which a recording taken from here leaves down:
      // the screen may be covered.
      if (end !== "taken") openCardAfterKeyboard();
    },
  });
  const recording = recorder.phase === "recording";
  recordingNow.current = recording;
  // The keyboard goes as the microphone opens, and the strip takes the
  // card once the field has let go (blurred, not unmounted, as a
  // command's form waits); should the field never say so, the card
  // goes with the keyboard anyway.
  useEffect(() => {
    if (!recording) return;
    AccessibilityInfo.announceForAccessibility(
      `Recording a voice clip, ${clock(Math.floor(voiceLimitMs(maxUploadBytes) / 1000))} at most`,
    );
    input.current?.blur();
    return afterKeyboard(() => setWriting(false));
  }, [recording]);
  const heldCount = attachments.files.length;
  const micReason = micBlocked(inCall, heldCount, recorder.elsewhere);
  // A reason no longer true is not left standing, nor one the card
  // closed on.
  useEffect(() => setMicNotice(null), [inCall, heldCount, recorder.elsewhere]);
  useEffect(() => {
    if (!writing) setMicNotice(null);
  }, [writing]);
  const pressMic = () => {
    // The camera is on its way up.
    if (attachments.filmingNow()) return;
    setMicNotice(micReason ? { text: micReason } : null);
    if (micReason) return;
    dropCommand();
    void recorder.start();
  };
  // The Camera button: a camera clip, from the system camera. What
  // keeps the microphone from recording keeps it from this too, said
  // on the same line.
  const cameraReason = cameraBlocked(inCall, heldCount, recorder.elsewhere);
  const pressCamera = () => {
    // The recorder is starting.
    if (recorder.busy()) return;
    setMicNotice(cameraReason ? { text: cameraReason } : null);
    if (cameraReason) return;
    dropCommand();
    // What plays would be recorded.
    playback.pause();
    // The card back as after a recording: the camera may answer at
    // once (refused), while the keyboard is still going.
    void attachments.recordCamera().then((keyboardWent) => {
      if (keyboardWent) openCardAfterKeyboard();
    });
  };
  const stopRecording = () => {
    recordingNow.current = false;
    void recorder.stop();
    openCardAfterKeyboard();
  };
  const discardRecording = () => {
    recordingNow.current = false;
    void recorder.discard();
    AccessibilityInfo.announceForAccessibility("Recording discarded");
    openCardAfterKeyboard();
  };

  const placeholder = editing ? "Edit message" : inThread ? "Reply in thread" : `Message ${place}`;
  const blank = isBlankMessage(draft);
  // Past the server's limit (written characters, a mention as its handle):
  // Send dims, and a line under the field says by how much.
  const over = writtenLength(draft) - MAX_MESSAGE_LENGTH;
  const files = editing ? [] : attachments.files;
  const quotedName = replyTo ? authorName(replyTo.author) : "";

  // Save: what the field holds. The same as the latest copy, as stored or
  // as the field writes it back, ends the edit with nothing sent, as on
  // web; no words are refused. The answer counts only for the edit Save
  // was pressed in: ended, or begun again on the same message, meanwhile,
  // it is nobody's.
  const save = async (message: Message) => {
    const mine = session.current;
    sendingRef.current = true;
    let content: string;
    try {
      content = ((await input.current?.commit()) ?? draft).trim();
    } catch {
      content = draft.trim();
    } finally {
      sendingRef.current = false;
    }
    if (session.current !== mine) return;
    // A handle typed in full and not yet a pill goes as its token, and a
    // :name: as its emoji, as on send and as web's editor saves them.
    content = written(content);
    if (content === message.content || content === toMarkdown(fromMarkdown(message.content))) {
      onEditDone();
      return;
    }
    if (isBlankMessage(content)) {
      setError("A message can't be empty — delete it instead.");
      return;
    }
    sendingRef.current = true;
    setError(null);
    setSending(true);
    try {
      await edit(message.id, content);
      if (session.current === mine) onEditDone();
    } catch (err) {
      if (session.current === mine) setError(saveFailure(err));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  // What Send would send, read the same way for a send and for a pick
  // from the command list: the field's text as it stands, a word still
  // being composed taken (the draft as last reported if the field can't
  // answer), and the content with any handle typed in full as its token
  // and any :name: as its emoji.
  const outgoing = async () => {
    let typed: string;
    try {
      typed = (await input.current?.commit()) ?? draft;
    } catch {
      typed = draft;
    }
    return { typed, content: isBlankMessage(typed) ? "" : written(typed.trim()) };
  };

  // A command opens its form and sends nothing. Only its own words go:
  // the files and a quote stay for the next message, and closing the form
  // does not bring the words back; a send's old refusal goes with them,
  // as a new send clears it. The card goes down, and the form opens once
  // the keyboard has gone, as Poll in the attach sheet opens it once the
  // sheet has: the form is a sheet of its own on the keyboard. Until
  // then Send does nothing, so a second tap while the field lets go can't
  // send the files alone. (The field is blurred, not unmounted: a blur
  // reaching a view already gone is refused on Android.) A wait the
  // person moves on from (Attach tapped, the composer gone) is dropped
  // with its command; the words are already gone, which is accepted.
  const commandOut = useRef(false);
  const commandWait = useRef<(() => void) | null>(null);
  const dropCommand = () => {
    commandWait.current?.();
    commandWait.current = null;
    commandOut.current = false;
  };
  useEffect(() => () => dropCommand(), []);
  const openCommand = ({ command, text }: ParsedCommand) => {
    dropCommand();
    commandOut.current = true;
    putDraft("");
    setError(null);
    input.current?.blur();
    commandWait.current = afterKeyboard(() => {
      commandWait.current = null;
      commandOut.current = false;
      onCommand?.(command.name, text);
    });
  };
  const pickCommand = async (command: Command) => {
    const { content } = await outgoing();
    openCommand({ command, text: pickedText(content, command) });
  };
  // The draft as last reported is a command: Send opens its form even
  // while files upload, since nothing is sent.
  const commandAhead = commandsOn && parseCommand(draft.trim(), commandPlace) !== null;

  const submit = async () => {
    if (sendingRef.current || commandOut.current || recorder.phase !== "idle") return;
    if (editing) {
      await save(editing);
      return;
    }
    // Uploads in flight are waited for (Send is dimmed meanwhile); failed
    // files are left out.
    if ((attachments.uploading && !commandAhead) || (blank && !attachments.ready)) return;
    sendingRef.current = true;
    const { typed, content } = await outgoing();
    // A command offered here opens its form instead of sending; in a
    // thread, or unknown, it is sent as typed.
    const command = commandsOn ? parseCommand(content, commandPlace) : null;
    if (command || attachments.uploading) {
      sendingRef.current = false;
      if (command) openCommand(command);
      return;
    }
    const quoted = replyTo;
    const also = alsoSend;
    const held = attachments.take();
    setMicNotice(null);
    const attachmentIds = held.flatMap((file) => (file.fileId ? [file.fileId] : []));
    putDraft("");
    setError(null);
    setSending(true);
    setAlsoSend(false);
    if (quoted) onCancelReply();
    // Held on the device apart from the draft while the send is out, and
    // joined to the stored draft if it fails, whether or not this
    // composer is still there to show the refusal.
    const ticket = startSend({ text: typed, quotedMessageId: quoted?.id });
    try {
      await send(content, quoted?.id ?? "", also, attachmentIds);
      ticket.finish();
      attachments.delivered(held);
    } catch (err) {
      ticket.fail();
      setAlsoSend(also);
      attachments.restore(held);
      if (editingShown.current !== null) {
        // An edit has begun meanwhile: the words go into the draft set
        // aside, and the reason waits with them for the edit to end.
        setAside.current = restoreDraft(typed, setAside.current);
        heldError.current = sendFailure(err);
      } else {
        putDraft((typedSince) => restoreDraft(typed, typedSince));
        setError(sendFailure(err));
      }
      const quotedNow = replyToRef.current;
      if (quoted && (!quotedNow || quotedNow.id === quoted.id)) onReply(quoted);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  // A format from the row: the inline marks and the blocks, and Link,
  // which opens the link dialog on what the field says it would link. A screen reader hears a mark go on or off, as the
  // field next reports it (a tap that changes nothing says nothing).
  const announcing = useRef<Format | null>(null);
  const applyFormat = (format: Format) => {
    if (format === "link") {
      void openLink();
      return;
    }
    announcing.current = format;
    input.current?.format(format);
  };

  // The link dialog takes the keyboard from the field while it is up; the
  // card stays open meanwhile, and the field has it back after.
  const [link, setLink] = useState<LinkDraft | null>(null);
  const openLink = async () => {
    const opened = await input.current?.linkDraft();
    if (!opened) return;
    hold();
    setLink(opened);
  };
  // The field has the keyboard back a moment after the dialog goes, and
  // only then does losing it close the card again: on Android the
  // dialog's own field going hides the keyboard for an instant, and the
  // field's focus event can land after the dialog's state has cleared.
  const closeLink = () => {
    setLink(null);
    fieldBack();
  };
  // The field takes the keyboard back from the dialog or the picker. On
  // Android a modal's field going (with the next commit) hides the
  // keyboard; the field takes it back once that has happened.
  const holdEnds = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fieldBack = () => {
    if (Platform.OS === "android") {
      setTimeout(() => input.current?.focus(), 100);
    } else {
      input.current?.focus();
    }
    if (holdEnds.current) clearTimeout(holdEnds.current);
    holdEnds.current = setTimeout(() => {
      holding.current = false;
    }, 1000);
  };
  const hold = () => {
    if (holdEnds.current) clearTimeout(holdEnds.current);
    holding.current = true;
  };

  // The emoji button puts the keyboard away and opens the emoji picker
  // over the card (ComposerEmojiPicker), once this phone's recent emoji
  // on this server are read, so it is drawn final; the card stays open
  // meanwhile. A pick goes in at the caret (RichField insertEmoji), and
  // either way the field has the keyboard back once the picker has gone.
  // A pick lands only in the words the picker opened over: not once the
  // field has been loaded with others meanwhile (an edit ended because its
  // message went, a refused send's words put back).
  const [emojiRecent, setEmojiRecent] = useState<string[] | null>(null);
  const emojiAsked = useRef(false);
  const emojiOver = useRef({ session: 0, loads: 0 });
  const openEmoji = () => {
    if (emojiAsked.current) return;
    emojiAsked.current = true;
    emojiOver.current = { session: session.current, loads: loadsNow.current };
    hold();
    // Before the blur, which on Android collapses a selection.
    input.current?.holdSelection();
    input.current?.blur();
    void recentEmoji(server.id).then(setEmojiRecent);
  };
  const closeEmoji = (emoji: string | null) => {
    emojiAsked.current = false;
    setEmojiRecent(null);
    const same = emojiOver.current.session === session.current && emojiOver.current.loads === loadsNow.current;
    if (emoji && same) input.current?.insertEmoji(emoji);
    else input.current?.releaseSelection();
    fieldBack();
  };

  // The height the surface stands at, for the other state's to start
  // from as the pill opens into the card and the card closes into it
  // (ComposerFrame).
  const frameHeight = useRef<number | undefined>(undefined);
  const setFrameHeight = (height: number) => {
    frameHeight.current = height;
  };
  const raised = glass ? styles.glassRaised : styles.raised;
  const captureDisabled = captureOff({
    editing: !!editing,
    sending,
    recorderIdle: recorder.phase === "idle",
    filming: attachments.filming,
  });
  const waiting = attachments.uploading && !editing && !commandAhead;
  const openAttach = () => {
    dropCommand();
    attachments.openSheet(writing);
  };
  // Keyed, so it stays the same sheet when the field's blur swaps the card
  // for the pill, which hold it at different positions. Remounted, the iOS
  // modal being dismissed reports its dismissal to the new sheet.
  // The forms the attach sheet offers: the commands offered here.
  const sheetForms = onCommand ? commandsOffered(commandPlace).map((command) => command.name) : [];
  const sheet = attachments.attaching && (
    <AttachSheet key="attach-sheet" forms={sheetForms} onClose={attachments.sheetClosed} />
  );

  if (recording && !writing) {
    return (
      <ComposerFrame
        key="recording"
        glass={glass}
        margin={8}
        from={frameHeight.current}
        onHeight={setFrameHeight}
        style={styles.card}
      >
        <RecordingStrip meter={recorder.meter} onStop={stopRecording} onDiscard={discardRecording} />
      </ComposerFrame>
    );
  }

  if (!writing) {
    const words = plainText(draft);
    const shownText = editing ? "Editing message" : words || (replyTo ? `Replying to ${quotedName}` : placeholder);
    return (
      <>
        <ComposerFrame
          key="pill"
          glass={glass}
          margin={12}
          from={frameHeight.current}
          onHeight={setFrameHeight}
          style={styles.pill}
        >
          <Round label="Attach files" disabled={!!editing} onPress={openAttach} style={raised}>
            <PlusIcon color={theme.text} size={22} />
          </Round>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={files.length > 0 ? `${fileCount(files.length)} attached, ${shownText}` : undefined}
            onPress={() => setWriting(true)}
            style={styles.prompt}
          >
            {files.length > 0 && <AttachmentCount count={files.length} style={raised} />}
            {editing ? (
              <PencilIcon color={theme.accent} size={16} />
            ) : (
              replyTo && <QuoteReplyIcon color={theme.accent} size={16} />
            )}
            <Text numberOfLines={1} style={words || replyTo || editing ? styles.draft : styles.placeholder}>
              {shownText}
            </Text>
          </Pressable>
          {/* A send that failed after the field lost focus: the reason waits in
              the card, so the pill says there is one. */}
          {error && <Text style={styles.failed}>{editing ? "Couldn't save" : "Couldn't send"}</Text>}
        </ComposerFrame>
        {sheet}
      </>
    );
  }

  return (
    <>
      {link && (
        <LinkDialog
          draft={link}
          onSave={(text, href) => {
            input.current?.setLink(text, href);
            closeLink();
          }}
          onRemove={() => {
            input.current?.removeLink();
            closeLink();
          }}
          onCancel={closeLink}
        />
      )}
      <ComposerFrame
        key="card"
        glass={glass}
        margin={8}
        from={frameHeight.current}
        onHeight={setFrameHeight}
        style={styles.card}
      >
        {files.length > 0 && (
          <AttachmentStrip
            files={files}
            raised={raised}
            playback={playback}
            onRemove={attachments.remove}
            onRetry={attachments.retry}
          />
        )}
        {attachments.notice && !editing && (
          <Text style={styles.error} accessibilityRole="alert">
            {attachments.notice}
          </Text>
        )}
        {micNotice && !editing && micNotice.text !== attachments.notice && (
          <View style={styles.micNotice}>
            <Text style={styles.micNoticeText} accessibilityRole="alert" testID="mic-notice">
              {micNotice.text}
            </Text>
            {micNotice.settings && (
              <Pressable
                accessibilityRole="link"
                onPress={openSettings}
                // A line of text; a 44 touch target.
                hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
                testID="mic-open-settings"
                style={({ pressed }) => [styles.settingsLink, pressed && roundStyles.disabled]}
              >
                <Text style={styles.settings}>Open Settings</Text>
                <ExternalIcon color={theme.accent} size={16} />
              </Pressable>
            )}
          </View>
        )}
        {editing ? (
          <View style={styles.reply}>
            <PencilIcon color={theme.accent} size={16} />
            <Text numberOfLines={1} style={styles.editingText} testID="edit-strip">
              Editing message
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel editing"
              accessibilityState={{ disabled: sending }}
              disabled={sending}
              onPress={onEditDone}
              hitSlop={6}
              style={({ pressed }) => [
                styles.cancel,
                raised,
                sending && roundStyles.disabled,
                pressed && roundStyles.down,
              ]}
            >
              <CloseIcon color={theme.text} />
            </Pressable>
          </View>
        ) : (
          replyTo && (
          <View style={styles.reply}>
            <QuoteReplyIcon color={theme.accent} size={16} />
            <Text numberOfLines={1} style={styles.replyText} testID="reply-strip">
              Replying to <Text style={styles.replyName}>{quotedName}</Text> · {messagePreview(replyTo)}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel reply"
              onPress={onCancelReply}
              // Drawn at 32; a 44 touch target.
              hitSlop={6}
              style={({ pressed }) => [styles.cancel, raised, pressed && roundStyles.down]}
            >
              <CloseIcon color={theme.text} />
            </Pressable>
          </View>
          )
        )}
        {inThread && !editing && <AlsoSendRow place={place} checked={alsoSend} onChange={setAlsoSend} />}
        <RichField
          ref={input}
          testID="composer"
          autoFocus
          value={draft}
          loadKey={loads}
          onChange={(text) => {
            setDraft(text);
            // Not while editing, as on web.
            if (!editing) signalTyping(draft, text);
          }}
          onTyped={(line, caret) => {
            const typed = typedMentionEnding(line, mentionNames);
            if (typed) {
              const location = caret - line.length + typed.start;
              input.current?.markMention(location, line.slice(typed.start, typed.start + typed.length), typed.ref);
            }
          }}
          onCaret={(text, active) => {
            setBefore(text);
            setFormats(active);
            const format = announcing.current;
            if (format) {
              announcing.current = null;
              const state = active.includes(format) ? "on" : "off";
              AccessibilityInfo.announceForAccessibility(`${FORMAT_LABELS[format]}, ${state}`);
            }
          }}
          onBlur={() => {
            if (!holding.current) setWriting(false);
          }}
          preparePaste={(text) => withTypedMentions(text, mentionNames)}
          onKey={(key) => {
            if (key === "link") applyFormat("link");
          }}
          placeholder={placeholder}
          label={placeholder}
          reader={reader}
          minHeight={44}
          maxHeight={11 + 8 + 23 * MAX_LINES}
        />
        {error && (
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
        )}
        {over > 0 && (
          <Text style={styles.error} accessibilityRole="alert">
            {over === 1 ? "1 character over" : `${over} characters over`}
          </Text>
        )}
        {formatting && (
          <FormatRow
            active={formats}
            onFormat={applyFormat}
            onIndent={(step) => input.current?.format(step > 0 ? "indent" : "outdent")}
          />
        )}
        <View style={[styles.buttons, narrow && styles.buttonsNarrow]}>
          <Round compact={narrow} label="Attach files" disabled={!!editing} onPress={openAttach} style={raised}>
            <PlusIcon color={theme.text} size={22} />
          </Round>
          <Round
            compact={narrow}
            label="Formatting"
            pressed={formatting}
            onPress={() => setFormatting((open) => !open)}
            style={formatting && styles.toggled}
          >
            <Text style={styles.aa}>Aa</Text>
          </Round>
          <Round compact={narrow} label="Mention someone" onPress={mentions.typeAt}>
            <Text style={styles.at}>@</Text>
          </Round>
          <Round compact={narrow} label="Emoji" onPress={openEmoji}>
            <SmileyIcon color={theme.text} size={22} />
          </Round>
          <Round
            compact={narrow}
            label="Record a voice clip"
            hint={micReason ?? undefined}
            dimmed={!!micReason}
            disabled={captureDisabled}
            onPress={pressMic}
          >
            <MicIcon color={theme.text} size={22} />
          </Round>
          <Round
            compact={narrow}
            label="Record a camera clip"
            hint={cameraReason ?? undefined}
            dimmed={!!cameraReason}
            disabled={captureDisabled}
            onPress={pressCamera}
          >
            <CameraIcon color={theme.text} size={22} />
          </Round>
          <View style={styles.spacer} />
          {editing ? (
            <Round compact={narrow} label="Save" disabled={sending || over > 0} onPress={submit} style={styles.send}>
              {sending ? <ActivityIndicator color={theme.onAccent} /> : <CheckIcon color={theme.onAccent} size={20} />}
            </Round>
          ) : (
            <Round
            compact={narrow}
              label={waiting ? "Send, waiting for uploads" : "Send"}
              disabled={(blank && !attachments.ready) || sending || waiting || over > 0 || recorder.phase !== "idle"}
              onPress={submit}
              style={styles.send}
            >
              {sending ? <ActivityIndicator color={theme.onAccent} /> : <SendIcon color={theme.onAccent} />}
            </Round>
          )}
        </View>
      </ComposerFrame>
      {sheet}
      {emojiRecent && (
        <ComposerEmojiPicker recent={emojiRecent} origin={origin} token={token} onClose={closeEmoji} />
      )}
    </>
  );
});

// Why there is no clip, as the card says it.
const PROBLEMS: Record<RecorderProblem, string> = {
  refused: MIC_REFUSED,
  small: TOO_SMALL,
  failed: NOT_STARTED,
  short: TOO_SHORT,
  unsaved: UNSAVED,
};

const FORMAT_LABELS: Record<Format, string> = {
  bold: "Bold",
  italic: "Italic",
  underline: "Underline",
  strike: "Strikethrough",
  code: "Inline code",
  spoiler: "Spoiler",
  link: "Link",
  quote: "Quote",
  list: "Bulleted list",
  orderedList: "Numbered list",
  codeblock: "Code block",
};

const fileCount = (count: number) => (count === 1 ? "1 file" : `${count} files`);

// A 40px round button. One that is `dimmed` looks disabled and still
// takes its press, to say why (`hint`).
function Round({
  label,
  hint,
  children,
  onPress,
  disabled,
  dimmed,
  pressed,
  compact,
  style,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  dimmed?: boolean;
  pressed?: boolean;
  // Drawn at 36, for the card's row on a narrow window, its touch area
  // 40 high and into half of each 2pt gap.
  compact?: boolean;
  style?: ViewStyle | false;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled, selected: pressed }}
      disabled={disabled}
      hitSlop={compact ? COMPACT_SLOP : undefined}
      onPress={onPress}
      style={({ pressed: down }) => [
        roundStyles.round,
        compact && roundStyles.compact,
        style,
        (disabled || dimmed) && roundStyles.disabled,
        down && roundStyles.down,
      ]}
    >
      {children}
    </Pressable>
  );
}

const COMPACT_SLOP = { top: 2, bottom: 2, left: 1, right: 1 };

const roundStyles = StyleSheet.create({
  round: {
    width: 40,
    height: 40,
    borderRadius: tokens.radiusPill,
    alignItems: "center",
    justifyContent: "center",
  },
  compact: {
    width: 36,
    height: 36,
  },
  disabled: {
    opacity: 0.5,
  },
  down: {
    opacity: 0.85,
  },
});

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // Inside ComposerFrame, which draws the surface and its corners.
    pill: {
      height: PILL,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingLeft: 4,
      paddingRight: 8,
    },
    prompt: {
      flex: 1,
      height: 40,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingLeft: 6,
    },
    placeholder: {
      flexShrink: 1,
      color: theme.textMuted,
      fontSize: 17,
    },
    draft: {
      flexShrink: 1,
      color: theme.text,
      fontSize: 17,
    },
    reply: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 36,
      paddingLeft: 10,
      paddingRight: 4,
    },
    replyText: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    replyName: {
      color: theme.text,
      fontWeight: "700",
    },
    editingText: {
      flex: 1,
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "700",
    },
    cancel: {
      width: 32,
      height: 32,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
    },
    card: {
      paddingTop: 6,
      paddingBottom: 8,
      paddingHorizontal: 8,
      gap: 4,
    },
    error: {
      marginHorizontal: 10,
      color: theme.danger,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    micNotice: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      columnGap: 12,
      rowGap: 4,
      marginHorizontal: 10,
    },
    micNoticeText: {
      flexShrink: 1,
      color: theme.danger,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    settingsLink: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    settings: {
      color: theme.accent,
      fontSize: tokens.textUi,
      fontWeight: "600",
      textDecorationLine: "underline",
    },
    buttons: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    buttonsNarrow: {
      gap: 2,
    },
    spacer: {
      flex: 1,
    },
    raised: {
      backgroundColor: theme.raised,
    },
    // On glass a solid disc reads as a hole: the mockup's translucent one.
    glassRaised: {
      backgroundColor: theme.scheme === "dark" ? "rgba(255, 255, 255, 0.10)" : "rgba(0, 0, 0, 0.06)",
    },
    failed: {
      marginRight: 4,
      color: theme.danger,
      fontSize: tokens.textSm,
    },
    toggled: {
      backgroundColor: theme.accentSoft,
    },
    aa: {
      color: theme.text,
      fontSize: 17,
      fontWeight: "600",
    },
    at: {
      color: theme.text,
      fontSize: 19,
      fontWeight: "600",
    },
    send: {
      backgroundColor: theme.accent,
    },
  });
}

// The commands this composer has a form for (core/commands opens).
const MOBILE_FORMS: readonly CommandName[] = ["poll", "when", "event", "remind"];

import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { EditorLine } from "@stoop/core/editor/lines";
import type { MentionRef } from "@stoop/core/mentions";
import type { ImageRef } from "expo-image";
import type { Ref } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";

// One styled run of a message's words (RichLayout.swift RichRun on iOS,
// RichDoc.kt on Android).
export type RichRun = {
  text: string;
  size: number;
  weight?: number;
  italic?: boolean;
  mono?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  link?: string;
  linkId?: number;
  linkHidden?: boolean;
  fill?: string;
  fillId?: number;
  fillPad?: number;
  // A ring inside the fill's edge, this many points wide: the reader's
  // own mention.
  fillBorder?: string;
  fillBorderWidth?: number;
  // A drawn mark in place of the run's words, in the run's colour and at
  // its size: the person or group after a mention's handle, as web's
  // pill has (messages.css), or the speech bubble before the words of a
  // link to a message (markdown.css .message-link). Its text is a
  // placeholder the views replace.
  glyph?: "person" | "group" | "message";
  // A custom emoji in place of the run's words, its name: a square this
  // many points wide, centred on the run's line, its size known before
  // the image is. `image` is the key of the image drawn in it
  // (keepEmojiImage); without one, or until it is kept, it is empty.
  // `moving` is an animated one's GIF (keepMovingEmoji), which plays in
  // the image's place once it is kept, while it is in sight.
  emoji?: { side: number; image?: string; moving?: string };
  spoiler?: number;
  covered?: boolean;
  spoilerFill?: string;
};

export type RichDoc = {
  runs: RichRun[];
  lineHeight: number;
  bodySize: number;
  textColor: string;
  spoilerPad: number;
  radius: number;
  label: string;
  // False in the message menu's card: covered spoilers take no tap and
  // the paragraph offers no reveal.
  revealable: boolean;
};

export type RichTextProps = ViewProps & {
  doc: RichDoc;
  onPressLink?: (event: NativeSyntheticEvent<{ url: string }>) => void;
  onReveal?: (event: NativeSyntheticEvent<{ id: number }>) => void;
};

type Native = {
  measure(doc: RichDoc, width: number): number;
  keepEmojiImage(key: string, image: ImageRef): Promise<void>;
  keepMovingEmoji(key: string, image: ImageRef): Promise<void>;
  hasMovingEmoji(key: string): Promise<boolean>;
  forgetEmojiImages(): Promise<void>;
};

// The module is built for iOS and Android (expo-module.config.json);
// anywhere else without it, this is null and messages are drawn with
// React Native's Text instead.
const native = requireOptionalNativeModule<Native>("StoopRichText");

export const richText = native
  ? {
      // The paragraph's height at a width, synchronously.
      measure: (doc: RichDoc, width: number) => native.measure(doc, width),
      View: requireNativeView<RichTextProps>("StoopRichText"),
    }
  : null;

// The decoded custom emoji the native views draw from, by key, for as
// long as the app runs: every view showing a key draws it once it is
// kept (EmojiImages.swift, EmojiImages.kt). api/emojiImages loads them.
export const emojiImages = native
  ? {
      keep: (key: string, image: ImageRef) => native.keepEmojiImage(key, image),
      // A GIF to play, as expo-image loaded it. Rejects for anything else.
      keepMoving: (key: string, image: ImageRef) => native.keepMovingEmoji(key, image),
      hasMoving: (key: string) => native.hasMovingEmoji(key),
      // The GIFs too.
      forget: () => native.forgetEmojiImages(),
    }
  : null;

// The composer's field (RichEditorView.swift, RichEditorView.kt): the draft
// as lines (core/editor/lines.ts), drawn formatted. RichField.tsx is its
// React face.
export type EditorStyle = {
  textColor: string;
  mutedColor: string;
  accentColor: string;
  mentionFill: string;
  // The ring of a mention that reaches the reader: their own, or @channel
  // and @here.
  mentionRing: string;
  mentionRingWidth: number;
  raised: string;
  border: string;
  hatch: string;
  placeholderColor: string;
  fontSize: number;
  lineHeight: number;
  codeScale: number;
  quoteBarWidth: number;
  quotePadX: number;
  listIndent: number;
  prePadX: number;
  radius: number;
  fillPad: number;
  // A custom emoji's square, as a multiple of fontSize.
  emojiScale: number;
};

// The caret, and the caret's line up to it, each mention's words as
// U+FFFC so a query can't start inside one.
export type EditorSelection = {
  // The document revision the field held (RichEditorProps.document).
  revision: number;
  selection: { start: number; end: number };
  before: string;
  // The formats in effect, as web's toolbar names them: at a caret, what
  // typing carries; over a selection, what all of it has; and the line's
  // block.
  formats: string[];
};

export type EditorChange = EditorSelection & { lines: EditorLine[] };

export type RichEditorProps = ViewProps & {
  ref?: Ref<RichEditorMethods>;
  editorStyle: EditorStyle;
  placeholder: string;
  label: string;
  fieldId?: string;
  autoFocus?: boolean;
  // Text put in from outside, loaded each time its revision changes.
  document: { revision: number; lines: EditorLine[] };
  // The server's custom emoji, by ID: the key of each one's image
  // (emojiImages), or "" when it would not load, which draws the emoji as
  // its :name:. Null while the list is unknown: each is an empty square.
  // An emoji in the text the list no longer has becomes its :name: words.
  emoji: Record<string, string> | null;
  // The list could not be loaded: while `emoji` is null each emoji is
  // drawn as its :name:, still an emoji (its token kept).
  emojiFailed: boolean;
  // Who reads the field: their user ID ("" while unknown), whose own
  // mentions are ringed, and whether @channel and @here are theirs to use
  // here, ringed then too. Left out, nothing is ringed.
  reader?: { userId: string; channelAndHere: boolean };
  onEditorChange?: (event: NativeSyntheticEvent<EditorChange>) => void;
  onEditorSelection?: (event: NativeSyntheticEvent<EditorSelection>) => void;
  onEditorHeight?: (event: NativeSyntheticEvent<{ height: number }>) => void;
  onEditorFocus?: () => void;
  onEditorBlur?: () => void;
  // Paste outside a code block: the clipboard's text, for JS to read as
  // Markdown and hand back (insertLines).
  onEditorPaste?: (event: NativeSyntheticEvent<{ text: string }>) => void;
  // Copy or Cut: the selection's lines, for JS to put on the clipboard.
  onEditorCopy?: (event: NativeSyntheticEvent<{ lines: EditorLine[] }>) => void;
  // A hardware key the field leaves to JS (⌘K: "link").
  onEditorKey?: (event: NativeSyntheticEvent<{ key: string }>) => void;
};

// The link dialog's starting values: the link being edited (`editing`),
// else the selected words.
export type LinkDraft = { text: string; href: string; editing: boolean };

// What JS can ask of the field, through its ref.
export type RichEditorMethods = {
  focus(): Promise<void>;
  blur(): Promise<void>;
  replaceBeforeCaret(count: number, text: string): Promise<void>;
  // A format on or off: a mark (bold, italic, underline, strike, code,
  // spoiler), a block (quote, list, orderedList, codeblock), or a list
  // level (indent, outdent).
  format(name: string): Promise<void>;
  // The `count` characters before the caret replaced by a pill, then
  // `after`.
  insertMention(count: number, mention: MentionRef, after: string): Promise<void>;
  // A pick from the emoji picker in place of what is selected (or at the
  // caret): `text` as if typed, or with a mention its pill, then `after`.
  // In place of the selection held by holdSelection, when one is.
  replaceSelection(text: string, mention: MentionRef | null, after: string): Promise<void>;
  // The selection kept for the next replaceSelection, before the field
  // lets the keyboard go to the emoji picker (Android collapses it on
  // losing focus), and returned.
  holdSelection(): Promise<{ start: number; end: number }>;
  // The picker closed with no pick: the held selection selected again,
  // and let go.
  releaseSelection(): Promise<void>;
  // The words `typed` at `location` made a pill, if they are still there.
  markMention(location: number, typed: string, mention: MentionRef): Promise<void>;
  // What the link dialog opens with, null where links can't go; and its
  // Save and Remove, over the range it opened with.
  linkDraft(): Promise<LinkDraft | null>;
  setLink(text: string, href: string): Promise<void>;
  removeLink(): Promise<void>;
  // A paste's lines, in place of what was selected when it was asked.
  insertLines(lines: EditorLine[]): Promise<void>;
  commit(): Promise<EditorLine[]>;
};

export const richEditor = native
  ? { View: requireNativeView<RichEditorProps>("StoopRichText", "RichEditorView") }
  : null;

import { useRef, useState } from "react";
import { holdRow } from "../../api/channelLog";
import { chatClient } from "../../api/clients";
import { useCustomEmojiSet } from "../../api/customEmoji";
import { errorText } from "../../api/errors";
import { type Format, shortcutFormat } from "../../api/formatting";
import { replaceShortcodes, shortcodeQueryAt } from "../../api/shortcodes";
import { EmojiSuggest } from "../../components/EmojiSuggest";
import { FloatingSuggest } from "../../components/FloatingSuggest";
import { FormatToolbar } from "../../components/FormatToolbar";
import { RichEditor, type RichField } from "../../components/RichEditor";
import type { MentionContext } from "../../components/RichEditor/mentions";
import { type EmojiSuggestion, emojiSuggestions } from "../../core/customEmoji";
import { isBlankMessage } from "../../core/markdown";
import type { Message } from "../../gen/stoop/chat/v1/message_pb";
import { useTouchKeyboard } from "../../hooks/useTouchKeyboard";

// Inline editor: Enter saves, Shift+Enter breaks the line, Esc cancels,
// empty content is refused. An on-screen keyboard's Return breaks the line,
// so there the editor has Save and Cancel buttons. Typing :name: opens the
// composer's emoji list, which has the arrows, Enter, Tab and Esc while open.
export function MessageEditor({
  message,
  mentions,
  onDone,
}: {
  message: Message;
  // Who the message's mentions name, so they read with current handles.
  mentions: MentionContext;
  onDone: () => void;
}) {
  const [value, setValue] = useState(message.content);
  const [error, setError] = useState<string | null>(null);
  const [formats, setFormats] = useState<Format[]>([]);
  const ref = useRef<RichField>(null);
  const touchKeyboard = useTouchKeyboard();
  const { tokens: emojiTokens, list: customEmoji } = useCustomEmojiSet();
  const boxRef = useRef<HTMLDivElement>(null);
  // The :shortcode being typed, and the list's highlighted row.
  const [shortcode, setShortcode] = useState<{ query: string } | null>(null);
  const [selected, setSelected] = useState(0);
  const suggestions = shortcode
    ? emojiSuggestions(customEmoji, shortcode.query)
    : [];

  const updateShortcode = (textBefore: string) => {
    // Code keeps a :name: as typed.
    const code = ref.current?.codeAtCaret();
    setShortcode(code ? null : shortcodeQueryAt(textBefore, textBefore.length));
    setSelected(0);
  };

  const pickEmoji = (suggestion: EmojiSuggestion) => {
    if (!shortcode) return;
    ref.current?.suggestedEmoji(1 + shortcode.query.length, suggestion);
    setShortcode(null);
  };

  // The keys the open list takes; false leaves the key to the editor.
  const listKey = (event: KeyboardEvent): boolean => {
    const count = suggestions.length;
    if (count === 0) return false;
    if (event.key === "ArrowDown")
      setSelected((current) => (current + 1) % count);
    else if (event.key === "ArrowUp")
      setSelected((current) => (current - 1 + count) % count);
    else if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab")
      pickEmoji(suggestions[selected]);
    else if (event.key === "Escape") setShortcode(null);
    else return false;
    return true;
  };

  const save = async () => {
    const written = replaceShortcodes(
      ref.current?.sendable() ?? value,
      emojiTokens,
    );
    const content = written.trim();
    if (content === message.content) {
      onDone();
      return;
    }
    if (isBlankMessage(written)) {
      setError("A message can't be empty — delete it instead.");
      return;
    }
    try {
      const res = await chatClient.editMessage({
        messageId: message.id,
        content,
      });
      // The answer is the row at its new seq; the event will say the same.
      if (res.message) holdRow(res.message.channelId, res.message);
      onDone();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div ref={boxRef} className="message-editor">
      {suggestions.length > 0 && (
        <FloatingSuggest anchor={boxRef}>
          <EmojiSuggest
            candidates={suggestions}
            selected={selected}
            onPick={pickEmoji}
          />
        </FloatingSuggest>
      )}
      <FormatToolbar
        active={formats}
        onFormat={(f) => ref.current?.format(f)}
      />
      <RichEditor
        fieldRef={ref}
        onFormats={setFormats}
        value={value}
        mentions={mentions}
        autoFocus
        onChange={(markdown, textBefore) => {
          setValue(markdown);
          updateShortcode(textBefore);
        }}
        onCaret={updateShortcode}
        onBlur={() => setShortcode(null)}
        onKeyDown={(e) => {
          const shortcut = shortcutFormat(e);
          if (shortcut) {
            e.preventDefault();
            ref.current?.format(shortcut);
          } else if (listKey(e)) {
            e.preventDefault();
          } else if (e.key === "Enter" && !e.shiftKey) {
            if (touchKeyboard) return;
            e.preventDefault();
            save();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onDone();
          }
        }}
      />
      {touchKeyboard ? (
        <div className="message-editor-actions">
          <button type="button" className="chip" onClick={onDone}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={save}>
            Save
          </button>
        </div>
      ) : (
        <span className="muted small">
          Enter to save · Shift+Enter for a new line · Esc to cancel
        </span>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

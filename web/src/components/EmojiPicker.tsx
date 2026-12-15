import { useEffect, useRef, useState } from "react";
import { useCustomEmoji } from "../api/customEmoji";
import {
  COMMON_EMOJI,
  emojiName,
  recentEmoji,
  rememberEmoji,
  searchEmoji,
} from "../api/emoji";
import { EMOJI_GROUPS } from "../core/emojiData";
import { useEmojiWindowStore } from "../stores/emojiWindow";
import { PlusIcon } from "./Icons";

// The reaction picker, anchored below the button that opened it (same
// placement rules as UserCard): a text filter over every emoji's name,
// recently used from localStorage, a curated row of common emoji, then the
// whole set by group. Someone who may add custom emoji gets Add emoji at
// its foot, which opens the Emoji window in its place.
export function EmojiPicker({
  anchor,
  onPick,
  onClose,
}: {
  anchor: DOMRect;
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>(() => recentEmoji());
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // What opened the picker, for the Emoji window to give the focus back to.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const mayAdd = useCustomEmoji().data?.mayAdd;

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    // Deferred so the click that opened the picker doesn't close it.
    const id = setTimeout(() => window.addEventListener("mousedown", onClick));
    return () => {
      clearTimeout(id);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, [onClose]);

  const pick = (emoji: string) => {
    setRecent(rememberEmoji(emoji));
    onPick(emoji);
    onClose();
  };

  const addEmoji = () => {
    opener?.focus();
    onClose();
    useEmojiWindowStore.getState().show();
  };

  const width = 300;
  const left = Math.max(
    8,
    Math.min(anchor.left, window.innerWidth - width - 8),
  );
  // Its height, with the foot when there is one.
  const height = mayAdd ? 410 : 360;
  const top = Math.min(anchor.bottom + 6, window.innerHeight - height);
  const results = query.trim() ? searchEmoji(query) : null;

  const grid = (className: string, emojis: string[]) => (
    <div className={`emoji-grid ${className}`}>
      {emojis.map((e) => (
        <button
          key={e}
          type="button"
          className="emoji-option"
          title={emojiName(e)}
          aria-label={emojiName(e)}
          onClick={() => pick(e)}
        >
          {e}
        </button>
      ))}
    </div>
  );

  return (
    <div
      ref={ref}
      className="emoji-picker popover"
      role="dialog"
      aria-label="Add reaction"
      style={{ left, top, width }}
    >
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && results && results.length > 0) {
            e.preventDefault();
            pick(results[0].emoji);
          }
        }}
        placeholder="Search emoji"
        aria-label="Search emoji"
        autoComplete="off"
      />
      <div className="emoji-body">
        {results ? (
          results.length > 0 ? (
            grid(
              "emoji-results",
              results.map((r) => r.emoji),
            )
          ) : (
            <p className="muted small">No emoji match “{query}”</p>
          )
        ) : (
          <>
            {recent.length > 0 && (
              <>
                <div className="emoji-section eyebrow">Recent</div>
                {grid("emoji-recent", recent)}
              </>
            )}
            <div className="emoji-section eyebrow">Common</div>
            {grid("emoji-common", COMMON_EMOJI)}
            {EMOJI_GROUPS.map(([name, entries]) => (
              <div key={name} className="emoji-group">
                <div className="emoji-section eyebrow">{name}</div>
                {grid(
                  "emoji-all",
                  entries.map(([e]) => e),
                )}
              </div>
            ))}
          </>
        )}
      </div>
      {mayAdd && (
        <div className="emoji-picker-foot">
          <button type="button" className="option" onClick={addEmoji}>
            <PlusIcon />
            Add emoji
          </button>
        </div>
      )}
    </div>
  );
}

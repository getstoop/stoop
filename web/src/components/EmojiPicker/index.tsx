import { useEffect, useRef, useState } from "react";
import { useCustomEmojiOnOpen, useCustomEmojiSet } from "../../api/customEmoji";
import {
  COMMON_EMOJI,
  emojiName,
  recentEmoji,
  rememberEmoji,
} from "../../api/emoji";
import {
  type CustomEmojiIndex,
  customEmojiToken,
  pickerResults,
  reactionCustomEmoji,
  shownRecent,
} from "../../core/customEmoji";
import { EMOJI_GROUPS } from "../../core/emojiData";
import type { CustomEmoji } from "../../gen/stoop/chat/v1/emoji_pb";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { useEmojiWindowStore } from "../../stores/emojiWindow";
import { PlusIcon } from "../Icons";
import { CustomOption } from "./CustomOption";
import { EmojiLoader } from "./emojiLoader";

// The emoji picker, for a reaction anchored below the button that opened
// it (same placement rules as UserCard), for the composer above its box,
// clear of the words and as tall as the room there allows: a text filter over every emoji's name,
// recently used from localStorage, the server's own custom emoji, a
// curated row of common emoji, then the whole set by group. A custom
// emoji shows its still once it is near the screen, and plays once every
// one on screen has loaded, or at once when pointed at or focused
// (emojiLoader.ts). Someone who may add custom emoji gets Add
// emoji at its foot, which opens the Emoji window in its place.
export function EmojiPicker({
  anchor,
  above = false,
  label,
  onPick,
  onClose,
}: {
  anchor: DOMRect;
  // Opens above the anchor rather than below it.
  above?: boolean;
  // Its accessible name: what a pick does.
  label: string;
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>(() => recentEmoji());
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // What opened the picker, for the Emoji window to give the focus back to.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  // Asked again as it opens: nothing says when may_add changes.
  const mayAdd = useCustomEmojiOnOpen().data?.mayAdd;
  const bodyRef = useRef<HTMLDivElement>(null);
  const [loader] = useState(() => new EmojiLoader(bodyRef));
  const reduced = useReducedMotion();
  const { list, index } = useCustomEmojiSet();

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const onClick = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        onClose();
      }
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
  // Its height below, with the foot when there is one.
  const height = mayAdd ? 410 : 360;
  const place = above
    ? {
        bottom: window.innerHeight - anchor.top + 6,
        maxHeight: anchor.top - 14,
      }
    : { top: Math.min(anchor.bottom + 6, window.innerHeight - height) };
  const results = query.trim() ? pickerResults(list, query) : null;

  const grid = (className: string, emojis: string[]) => (
    <div className={`emoji-grid ${className}`}>
      {emojis.map((emoji) => {
        const custom = customOf(emoji, index);
        return custom ? (
          // Made afresh when reduced motion changes, so it is tracked anew.
          <CustomOption
            key={`${emoji}${reduced}`}
            emoji={custom}
            loader={loader}
            still={reduced}
            onPick={() => pick(emoji)}
          />
        ) : (
          <button
            key={emoji}
            type="button"
            className="emoji-option"
            title={emojiName(emoji)}
            aria-label={emojiName(emoji)}
            onClick={() => pick(emoji)}
          >
            {emoji}
          </button>
        );
      })}
    </div>
  );

  const recentShown = shownRecent(recent, index);

  return (
    <div
      ref={ref}
      className="emoji-picker popover"
      role="dialog"
      aria-label={label}
      style={{ left, width, ...place }}
    >
      <input
        ref={inputRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && results && results.length > 0) {
            event.preventDefault();
            pick(results[0]);
          }
        }}
        placeholder="Search emoji"
        aria-label="Search emoji"
        autoComplete="off"
      />
      <div ref={bodyRef} className="emoji-body">
        {results ? (
          results.length > 0 ? (
            grid("emoji-results", results)
          ) : (
            <p className="muted small">No emoji match “{query}”</p>
          )
        ) : (
          <>
            {recentShown.length > 0 && (
              <>
                <div className="emoji-section eyebrow">Recent</div>
                {grid("emoji-recent", recentShown)}
              </>
            )}
            {list.length > 0 && (
              <>
                <div className="emoji-section eyebrow">This server</div>
                {grid("emoji-custom", list.map(customEmojiToken))}
              </>
            )}
            <div className="emoji-section eyebrow">Common</div>
            {grid("emoji-common", COMMON_EMOJI)}
            {EMOJI_GROUPS.map(([name, entries]) => (
              <div key={name} className="emoji-group">
                <div className="emoji-section eyebrow">{name}</div>
                {grid(
                  "emoji-all",
                  entries.map(([emoji]) => emoji),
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

// The custom emoji an entry's token names, when the list has it.
function customOf(
  emoji: string,
  index: CustomEmojiIndex | null,
): CustomEmoji | undefined {
  const ref = reactionCustomEmoji(emoji);
  return ref ? index?.get(ref.id) : undefined;
}

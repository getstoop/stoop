import { useRef } from "react";
import type { EmojiSuggestion } from "../core/customEmoji";
import { useScrollToSelected } from "../hooks/useScrollToSelected";
import { CustomEmojiImage } from "./CustomEmojiImage";

// Autocomplete list shown above the composer while typing :shortcode:
// the server's custom emoji first, then the standard ones.
export function EmojiSuggest({
  candidates,
  selected,
  onPick,
}: {
  candidates: EmojiSuggestion[];
  selected: number;
  onPick: (s: EmojiSuggestion) => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  useScrollToSelected(listRef, selected);
  if (candidates.length === 0) return null;
  return (
    <ul
      ref={listRef}
      className="mention-picker emoji-suggest popover"
      aria-label="Insert an emoji"
    >
      {candidates.map((s, i) => {
        const name = s.kind === "custom" ? s.emoji.name : s.shortcode.code;
        return (
          <li key={`${s.kind}:${name}`}>
            <button
              type="button"
              className={`option mention-option ${i === selected ? "selected" : ""}`}
              aria-pressed={i === selected}
              onMouseDown={(e) => {
                e.preventDefault(); // keep the input focused
                onPick(s);
              }}
            >
              <span className="emoji-suggest-emoji">
                {s.kind === "custom" ? (
                  <CustomEmojiImage emoji={s.emoji} titled={false} />
                ) : (
                  s.shortcode.emoji
                )}
              </span>
              <span className="muted small">:{name}:</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

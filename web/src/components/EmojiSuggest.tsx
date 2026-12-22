import { useRef } from "react";
import type { EmojiSuggestion } from "../core/customEmoji";
import { useScrollToSelected } from "../hooks/useScrollToSelected";
import { CustomEmojiImage } from "./CustomEmojiImage";

// Autocomplete list for a :shortcode: typed in the composer or, in a
// FloatingSuggest, the inline editor: the server's custom emoji first,
// then the standard ones.
export function EmojiSuggest({
  candidates,
  selected,
  onPick,
}: {
  candidates: EmojiSuggestion[];
  selected: number;
  onPick: (suggestion: EmojiSuggestion) => void;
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
      {candidates.map((suggestion, index) => {
        const name =
          suggestion.kind === "custom"
            ? suggestion.emoji.name
            : suggestion.shortcode.code;
        return (
          <li key={`${suggestion.kind}:${name}`}>
            <button
              type="button"
              className={`option mention-option ${index === selected ? "selected" : ""}`}
              aria-pressed={index === selected}
              onMouseDown={(event) => {
                event.preventDefault(); // keep the input focused
                onPick(suggestion);
              }}
            >
              <span className="emoji-suggest-emoji">
                {suggestion.kind === "custom" ? (
                  <CustomEmojiImage emoji={suggestion.emoji} named={false} />
                ) : (
                  suggestion.shortcode.emoji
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

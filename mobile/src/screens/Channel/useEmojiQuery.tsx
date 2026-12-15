import { type EmojiSuggestion, emojiSuggestions } from "@stoop/core/customEmoji";
import { emojiPickReplace, type Replace } from "@stoop/core/mentionPicks";
import { shortcodeQueryAt } from "@stoop/core/shortcodes";
import type { CustomEmoji } from "@stoop/gen/stoop/chat/v1/emoji_pb";
import { useEffect, useMemo, useRef } from "react";
import { AccessibilityInfo } from "react-native";
import EmojiList from "./EmojiList";

// The composer field's emoji list: the :name being typed at the caret, a
// colon and at least two letters after a space or at the line's start
// (core/shortcodes shortcodeQueryAt, so a time like 10:30 never opens
// it), its matches by web's rules (core/customEmoji emojiSuggestions: the
// name typed in full first, then the server's own, then standard ones,
// which always keep a few places), the list for the composer to show
// over the card while there are any (useComposerAbove), as the mention
// list is, and a pick putting the emoji in place of the query. Shut
// where `open` says so: while a @handle or #name is typed, and in code
// or a link's words, where an emoji would be its words.
export function useEmojiQuery({
  before,
  open,
  list,
  origin,
  token,
  replace,
}: {
  // The caret's line up to the caret, null over a selection.
  before: string | null;
  open: boolean;
  // The server's custom emoji.
  list: readonly CustomEmoji[];
  origin: string;
  token: string;
  replace: (edit: Replace) => void;
}) {
  const text = open ? before : null;
  const query = text !== null ? shortcodeQueryAt(text, text.length) : null;
  const suggestions = useMemo(() => (query ? emojiSuggestions(list, query.query) : []), [query?.query, list]);

  const pick = (suggestion: EmojiSuggestion) => {
    if (query && text !== null) replace(emojiPickReplace(text, query.start, suggestion));
  };
  // The list keeps one callback, which reads the latest pick.
  const latestPick = useRef(pick);
  latestPick.current = pick;
  const onPick = useRef((suggestion: EmojiSuggestion) => latestPick.current(suggestion)).current;

  const shown = suggestions.length;
  const emojiList = useMemo(
    () =>
      shown > 0 ? <EmojiList suggestions={suggestions} onPick={onPick} origin={origin} token={token} /> : null,
    [shown, suggestions, onPick, origin, token],
  );

  // A screen reader hears that the list opened, and how long it is.
  const wasShown = useRef(0);
  useEffect(() => {
    if (shown > 0 && wasShown.current === 0) {
      AccessibilityInfo.announceForAccessibility(shown === 1 ? "1 suggestion" : `${shown} suggestions`);
    }
    wasShown.current = shown;
  }, [shown]);

  return {
    // The list over the card, null while nothing matches.
    list: emojiList,
    // A :name is being typed, matched or not: the command list stays shut
    // meanwhile.
    active: query !== null,
  };
}

import {
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { composing } from "../../../components/dialogKeys";
import {
  controlAttrs,
  type FieldControl,
} from "../../../components/fieldControl";
import {
  MentionPicker,
  mentionOptionId,
} from "../../../components/MentionPicker";
import {
  candidateMention,
  channelCandidates,
  channelQueryAt,
  type MentionCandidate,
  type MentionChannels,
  type MentionGroups,
  type MentionRef,
  mentionCandidates,
  mentionQueryAt,
  mentionText,
} from "../../../core/mentions";
import type { Member } from "../../../gen/stoop/chat/v1/member_pb";

// Who the reminder's text may mention: what the composer it was opened
// from offers in that channel or conversation.
export type ReminderMentions = {
  members: Member[] | undefined;
  groups: MentionGroups;
  channels: MentionChannels;
  // @channel and @here are offered.
  channelAndHere: boolean;
};

type Query = { start: number; query: string; channel?: boolean };

// The server reads a reminder's tokens through a message's Markdown, so
// one in `code` or a ||spoiler|| is saved as text and names nobody
// (docs/architecture/messaging.md → Mentions). The list does not open
// after an unclosed ` or || there, as the composer's does not in code.
const insideCodeOrSpoiler = (before: string) =>
  before.split("`").length % 2 === 0 || before.split("||").length % 2 === 0;

const sameQuery = (a: Query | null, b: Query | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.start === b.start &&
    a.query === b.query &&
    a.channel === b.channel);

// The reminder's one-line text, with the composer's mention list over it
// (docs/architecture/web.md → Reminders): "@" and "#" open the composer's
// MentionPicker with the composer's candidates, and a pick writes the
// @handle or #name it reads as, and a space. The field holds the words a
// reader sees, never a token; onPick hears each mention picked, and the
// form writes the tokens when it sends (withTypedMentions). The arrows
// move in the open list, Enter and Tab pick, and Escape shuts it without
// closing the dialog.
export function ReminderText({
  control,
  value,
  mentions,
  readOnly,
  onChange,
  onPick,
}: {
  control: FieldControl;
  value: string;
  mentions: ReminderMentions;
  readOnly: boolean;
  onChange: (value: string) => void;
  onPick: (mention: MentionRef) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState<Query | null>(null);
  const [selected, setSelected] = useState(0);
  // Where the caret goes once a pick's words are in the field.
  const caretAfter = useRef<number | null>(null);

  const candidates: MentionCandidate[] = !query
    ? []
    : query.channel
      ? channelCandidates(mentions.channels, query.query)
      : mentions.members
        ? mentionCandidates(
            mentions.members,
            [...mentions.groups.values()],
            query.query,
            { channelAndHere: mentions.channelAndHere },
          )
        : [];

  // The @ or # query at the caret, read again on each edit; the
  // highlighted row goes back to the first when it changes.
  const update = (text: string, caret: number) => {
    const channel =
      mentions.channels.size > 0 ? channelQueryAt(text, caret) : null;
    const next = insideCodeOrSpoiler(text.slice(0, caret))
      ? null
      : (mentionQueryAt(text, caret) ??
        (channel ? { ...channel, channel: true } : null));
    if (sameQuery(query, next)) return;
    setQuery(next);
    setSelected(0);
  };

  // Locked while the request is out: no list.
  useEffect(() => {
    if (readOnly) setQuery(null);
  }, [readOnly]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    const caret = caretAfter.current;
    if (!input || caret === null || input.value !== value) return;
    caretAfter.current = null;
    input.setSelectionRange(caret, caret);
  }, [value]);

  const pick = (candidate: MentionCandidate | undefined) => {
    const input = inputRef.current;
    if (!candidate || !query || !input) return;
    const caret = input.selectionStart ?? value.length;
    const mention = candidateMention(candidate);
    // @channel and @here are typed words, as in the composer.
    const words = mention
      ? mentionText(mention)
      : candidate.kind === "member"
        ? `@${candidate.member.username}`
        : "";
    // A space after it, unless one is already there.
    const after = value.slice(caret);
    const space = after.startsWith(" ") ? "" : " ";
    caretAfter.current = query.start + words.length + 1;
    onChange(`${value.slice(0, query.start)}${words}${space}${after}`);
    if (mention) onPick(mention);
    setQuery(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter sets the reminder, never while an input method is composing.
    if (composing(event)) {
      if (event.key === "Enter") event.preventDefault();
      return;
    }
    const count = candidates.length;
    if (count === 0) return;
    // Shift+Tab goes back out of the field as it would with no list.
    if (event.key === "Tab" && event.shiftKey) {
      setQuery(null);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : count - 1;
      setSelected((current) => (current + step) % count);
    } else if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      pick(candidates[selected]);
    } else if (event.key === "Escape") {
      // Spent here: the dialog stays open.
      event.preventDefault();
      event.stopPropagation();
      setQuery(null);
    }
  };

  const open = candidates.length > 0;
  return (
    <div className="reminder-text-field">
      <input
        {...controlAttrs(control)}
        ref={inputRef}
        // The list's state for a screen reader: whether it is open and
        // which row Enter would pick.
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={
          open ? mentionOptionId(listId, selected) : undefined
        }
        name="reminder-text"
        value={value}
        placeholder="What should everyone remember?"
        autoComplete="off"
        readOnly={readOnly}
        onChange={(event) => {
          const input = event.target;
          onChange(input.value);
          if (!readOnly)
            update(input.value, input.selectionStart ?? input.value.length);
        }}
        // A caret move follows or shuts an open list and never opens one,
        // so a text that opens ending in a handle (/remind ping @sam)
        // does not start with the list over it, and Enter sets it.
        onSelect={(event) => {
          const input = event.currentTarget;
          if (query)
            update(input.value, input.selectionStart ?? input.value.length);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setQuery(null)}
      />
      <MentionPicker
        candidates={candidates}
        selected={selected}
        onPick={pick}
        listId={listId}
      />
    </div>
  );
}

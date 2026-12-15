import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { chatClient } from "../../api/clients";
import { CUSTOM_EMOJI_KEY, customEmojiQuery } from "../../api/customEmoji";
import { errorText } from "../../api/errors";
import { useMe } from "../../api/queries";
import { MAX_CUSTOM_EMOJI, searchCustomEmoji } from "../../core/customEmoji";
import type { CustomEmoji } from "../../gen/stoop/chat/v1/emoji_pb";
import { confirm, notice } from "../../stores/dialogs";
import { Modal } from "../Modal";
import { AddEmojiForm } from "./AddEmojiForm";
import { EmojiRow } from "./EmojiRow";

// The Emoji window: add one at the top, then the server's list by name,
// with Remove where the server allows it. Opened from the emoji picker
// and from server settings (components/EmojiWindowHost.tsx).
export function EmojiWindow({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  // Asked again on every open (the query is never fresh): nothing says
  // when may_add changes.
  const { data, error, refetch } = useQuery(customEmojiQuery);
  const { data: me } = useMe();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const imageButton = useRef<HTMLButtonElement>(null);

  const remove = async (emoji: CustomEmoji) => {
    const ok = await confirm({
      title: `Remove :${emoji.name}:?`,
      body: "Reactions using it disappear, and messages show its name instead. This can’t be undone.",
      action: "Remove",
      danger: true,
    });
    if (!ok) return;
    try {
      await chatClient.removeCustomEmoji({ id: emoji.id });
      await queryClient.invalidateQueries({ queryKey: CUSTOM_EMOJI_KEY });
      // The search goes with the last one; adding is what is left.
      (list.length > 1 ? search : imageButton).current?.focus();
    } catch (err) {
      await notice({
        title: "Couldn't remove the emoji",
        body: errorText(err),
      });
    }
  };

  const list = data?.emoji ?? [];
  const shown = searchCustomEmoji(list, query);
  return (
    <Modal title="Emoji" onClose={onClose}>
      {data?.mayAdd && <AddEmojiForm imageButton={imageButton} />}
      {!data && error ? (
        <div className="emoji-failed">
          <p className="error" role="alert">
            Couldn't load the emoji: {errorText(error)}
          </p>
          <button type="button" className="chip" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <p className="muted">Loading…</p>
      ) : list.length === 0 ? (
        <div className="muted empty-state emoji-empty">
          <p>No custom emoji yet.</p>
          <p>Emoji you add here work in every space and direct message.</p>
        </div>
      ) : (
        <>
          <div className="emoji-search">
            <input
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                // Escape empties the search first, then closes the window.
                if (e.key === "Escape" && query) {
                  e.stopPropagation();
                  setQuery("");
                }
              }}
              placeholder="Search emoji"
              aria-label="Search emoji"
              autoComplete="off"
            />
            <span className="muted small">
              {list.length} of {MAX_CUSTOM_EMOJI}
            </span>
          </div>
          {shown.length === 0 ? (
            <p className="muted small">No emoji match “{query}”</p>
          ) : (
            <ul className="user-list emoji-list" aria-label="Custom emoji">
              {shown.map((emoji) => (
                <EmojiRow
                  key={emoji.id}
                  emoji={emoji}
                  meId={me?.id}
                  onRemove={remove}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </Modal>
  );
}

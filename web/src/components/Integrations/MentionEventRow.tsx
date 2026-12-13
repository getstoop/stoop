import { useId } from "react";
import { Select } from "../Select";

// The "A message mentions" row of an outgoing webhook's Send when list: a
// tick and the bot whose mentions it watches for, picked from the bots of
// the hook's space.
export function MentionEventRow({
  label,
  checked,
  onToggle,
  bots,
  botId,
  onPick,
  error,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
  bots: { id: string; username: string }[];
  botId: string;
  onPick: (botId: string) => void;
  error?: string;
}) {
  const labelId = useId();
  return (
    <div className="mention-event">
      <label className="toggle-row">
        <input
          type="checkbox"
          name="event-message.mentioned"
          checked={checked}
          onChange={onToggle}
        />
        <span id={labelId}>{label}</span>
      </label>
      <Select
        name="event-mention-bot"
        aria-labelledby={labelId}
        aria-invalid={error ? true : undefined}
        value={botId}
        disabled={!checked || bots.length === 0}
        onChange={(e) => onPick(e.target.value)}
      >
        <option value="">
          {bots.length === 0 ? "No bots in this space" : "Choose a bot"}
        </option>
        {bots.map((bot) => (
          <option key={bot.id} value={bot.id}>
            @{bot.username}
          </option>
        ))}
      </Select>
      {error && (
        <p className="error field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

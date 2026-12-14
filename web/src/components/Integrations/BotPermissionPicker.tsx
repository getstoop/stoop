import {
  BOT_PERMISSION_GROUPS,
  BOT_PERMISSION_OPTIONS,
  type BotPermissionOption,
  toggleBotPermission,
} from "../../core/botPermissions";

// A bot token's permissions as checkboxes in four groups, nothing ticked
// to begin with. Moderation and management sit apart, each saying what
// it lets the bot do in the space picked. Ticking an option ticks what it
// needs; unticking one unticks what needs it.
export function BotPermissionPicker({
  spaceName,
  selected,
  onChange,
}: {
  spaceName: string;
  selected: string[];
  onChange: (keys: string[]) => void;
}) {
  const row = (option: BotPermissionOption) => (
    <label
      key={option.key}
      className={`toggle-row ${option.needs && option.group === "posting" ? "bot-permission-needs" : ""}`}
    >
      <input
        type="checkbox"
        name={`bot-permission-${option.key}`}
        checked={selected.includes(option.key)}
        onChange={(e) =>
          onChange(toggleBotPermission(selected, option.key, e.target.checked))
        }
      />
      <span>
        {option.label}
        {(option.consequence || option.hint) && (
          <span className="hint">
            {option.consequence ? option.consequence(spaceName) : option.hint}
          </span>
        )}
      </span>
    </label>
  );

  return (
    <div className="token-permissions">
      {BOT_PERMISSION_GROUPS.map(({ group, label, note }) => {
        const options = BOT_PERMISSION_OPTIONS.filter((o) => o.group === group);
        if (group !== "manage") {
          return (
            <fieldset key={group}>
              <legend className="eyebrow">{label}</legend>
              {options.map(row)}
            </fieldset>
          );
        }
        return (
          <div key={group} className="bot-permissions-manage">
            <fieldset>
              <legend className="eyebrow">{label}</legend>
              {note && <p className="hint">{note}</p>}
              <div className="bot-permissions-manage-grid">
                {options.map(row)}
              </div>
            </fieldset>
          </div>
        );
      })}
    </div>
  );
}

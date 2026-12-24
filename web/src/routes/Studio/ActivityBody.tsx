import { useState } from "react";
import type { Activity, Part } from "../../api/studio";
import { CreationView } from "../Channel/CreationView";
import { AlbumArt, Mark } from "./Art";

type Act = (id: string, input?: string) => Promise<boolean>;
export function StudioEntry({
  label,
  button,
  send,
  disabled,
}: {
  label: string;
  button: string;
  send: (value: string) => Promise<boolean>;
  disabled: boolean;
}) {
  const [entry, setEntry] = useState("");
  return (
    <form
      className="desk-entry"
      onSubmit={async (e) => {
        e.preventDefault();
        if (entry.trim() && !disabled && (await send(entry.trim())))
          setEntry("");
      }}
    >
      <input
        aria-label={label}
        placeholder={label}
        value={entry}
        maxLength={145}
        readOnly={disabled}
        onChange={(e) => setEntry(e.target.value)}
      />
      <button type="submit" disabled={disabled || !entry.trim()}>
        {button}
      </button>
    </form>
  );
}
function Note({ view, act, busy }: { view: Part[]; act: Act; busy: boolean }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const note = view[0]?.label || "";
  if (editing)
    return (
      <form
        className="desk-write"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await act("write", text)) setEditing(false);
        }}
      >
        <textarea
          aria-label="Club note"
          maxLength={145}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div>
          <button type="button" onClick={() => setEditing(false)}>
            Cancel
          </button>
          <button type="submit" disabled={busy || !text.trim()}>
            Save note
          </button>
        </div>
      </form>
    );
  return (
    <button
      className="desk-note"
      type="button"
      onClick={() => {
        setText(note);
        setEditing(true);
      }}
      title="Edit note"
    >
      {note}
      <small>
        {view[2]?.label || "Click to write"} <Mark name="pen" />
      </small>
    </button>
  );
}
export function ActivityBody({
  item,
  act,
  busy,
}: {
  item: Activity;
  act: Act;
  busy: boolean;
}) {
  const view = item.view;
  if (item.id === "note" && view[1]?.id === "write" && view.length === 3)
    return <Note view={view} act={act} busy={busy} />;
  const stats = view.filter((c) => c.type === "stat");
  const grid = view.find((c) => c.type === "grid");
  const flag = view.find((c) => c.id === "flag");
  const buttons = view.filter((c) => c.type === "button" && c !== flag);
  const records = view.filter((c) => c.type === "sleeve");
  const inputs = view.filter((c) => c.type === "input");
  const lines = view.filter((c) => c.type === "text");
  const field = item.id === "field" && grid;
  if (
    (!records.length && !field && item.id !== "records") ||
    view.some((c) =>
      ["banner", "meter", "card", "goal", "restart", "checkbox"].includes(
        c.type,
      ),
    )
  )
    return (
      <div className="studio-generated">
        <CreationView json={JSON.stringify(view)} busy={busy} act={act} />
      </div>
    );
  return (
    <div className={field ? "mine-body" : "crate-body"}>
      {stats.length > 0 && (
        <div className="desk-stats">
          {stats.map((s) => (
            <span key={s.label}>
              {s.label} <b>{s.value}</b>
            </span>
          ))}
          {flag && (
            <button
              type="button"
              disabled={busy}
              data-active={flag.label === "Flagging"}
              onClick={() => act("flag")}
              title="Toggle dig and flag mode"
            >
              <Mark name={flag.label === "Flagging" ? "flag" : "dig"} />
              {flag.label}
            </button>
          )}
        </div>
      )}
      {grid && (
        <div className="sweep-area">
          <div
            className="sweep-grid"
            style={{ "--size": grid.columns } as React.CSSProperties}
          >
            {grid.cells?.map((cell, n) => (
              <button
                type="button"
                // biome-ignore lint/suspicious/noArrayIndexKey: Tile coordinates are permanent.
                key={n}
                aria-label={`Tile ${n + 1}, ${cell === "" ? "covered" : cell === " " ? "empty" : cell}`}
                data-cell={cell}
                disabled={busy || !!(cell && cell !== "⚑")}
                onClick={() => act(grid.id || "cell", String(n))}
              >
                {cell}
              </button>
            ))}
          </div>
        </div>
      )}
      {lines.map((c) => (
        <div className="desk-line" key={c.label}>
          {c.label}
        </div>
      ))}
      {item.id === "records" && !records.length && (
        <div className="desk-line">The crate is empty. Add an album below.</div>
      )}
      {records.length > 0 && (
        <div className="desk-albums">
          {records.map((c, i) => (
            <button
              type="button"
              className="desk-album"
              key={c.id}
              disabled={busy}
              aria-pressed={!!c.active}
              onClick={() => act(c.id || "")}
            >
              <AlbumArt index={i} />
              <span>
                <b>{c.label}</b>
                <small>{c.value}</small>
              </span>
              <strong>
                <svg
                  width="17"
                  height="17"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    d="M12 21 3 12C-2 4 7 0 12 6 17 0 26 4 21 12Z"
                    stroke="currentColor"
                    strokeWidth="2"
                    fill={c.active ? "currentColor" : "none"}
                  />
                </svg>
                {c.count || 0}
              </strong>
            </button>
          ))}
        </div>
      )}
      {inputs.map((c) => (
        <StudioEntry
          key={c.id}
          label={c.label || "Enter text"}
          button={c.value || "Add"}
          disabled={busy}
          send={(v) => act(c.id || "", v)}
        />
      ))}
      {buttons.map((c) => (
        <button
          key={c.id}
          type="button"
          className="desk-action"
          disabled={busy}
          onClick={() => act(c.id || "")}
        >
          {c.id === "reset" && <Mark name="undo" />}
          {c.label}
        </button>
      ))}
    </div>
  );
}

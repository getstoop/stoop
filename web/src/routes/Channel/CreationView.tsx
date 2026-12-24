import { type CSSProperties, useState } from "react";
import { Checkbox } from "../../components/Checkbox";
import { CreationScenery } from "./CreationScenery";

// Only the server can produce this small set of controls. All generated
// content, including every grid label, is rendered as plain text.
type Control =
  | { type: "checkbox"; id: string; label: string; active?: boolean }
  | {
      type: "banner";
      theme?: string;
      icon?: string;
      label: string;
      value?: string;
    }
  | {
      type: "meter" | "goal";
      label: string;
      count?: number;
      max: number;
      value?: string;
    }
  | {
      type: "card" | "sleeve";
      id: string;
      icon?: string;
      label: string;
      value?: string;
    }
  | { type: "text"; label: string }
  | { type: "stat"; label: string; value?: string }
  | {
      type: "button" | "input" | "restart";
      id: string;
      label: string;
      value?: string;
    }
  | {
      type: "grid";
      id: string;
      columns: number;
      cells: string[];
      tones?: string[];
    };

type Interaction = {
  busy: boolean;
  act: (id: string, value?: string) => Promise<boolean>;
};

function Entry({
  id,
  label,
  submit,
  busy,
  act,
}: Interaction & {
  id: string;
  label: string;
  submit?: string;
}) {
  const [entry, setEntry] = useState("");
  return (
    <form
      className="creation-entry"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!busy && entry.trim() && (await act(id, entry.trim())))
          setEntry("");
      }}
    >
      <input
        aria-label={label}
        placeholder={label}
        value={entry}
        maxLength={150}
        readOnly={busy}
        onChange={(e) => setEntry(e.target.value)}
      />
      <button
        className="primary"
        disabled={busy || !entry.trim()}
        type="submit"
      >
        {submit || "Add"}
      </button>
    </form>
  );
}

export function CreationView({
  json,
  busy,
  act,
}: Interaction & { json: string }) {
  const controls: Control[] = JSON.parse(json);
  const theme = controls.find((c) => c.type === "banner")?.theme;
  const finished = controls.some(
    (c) => c.type === "goal" && (c.count || 0) >= c.max,
  );
  return (
    <div
      className="creation-view"
      aria-busy={busy}
      data-theme-name={theme || "ocean"}
    >
      {controls.map((c, i) => {
        switch (c.type) {
          case "checkbox":
            return (
              <label className="creation-check" key={c.id}>
                <Checkbox
                  checked={!!c.active}
                  disabled={busy || finished}
                  onChange={() => void act(c.id)}
                />
                <span>{c.label}</span>
              </label>
            );
          case "banner":
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: Stateless headers are in display order.
              <div className="creation-banner" key={i}>
                <span aria-hidden="true">{c.icon}</span>
                <div>
                  <strong>{c.label}</strong>
                  {c.value && <div>{c.value}</div>}
                </div>
                <CreationScenery theme={theme} />
              </div>
            );
          case "goal":
          case "meter":
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: Read-only meters may share a label.
              <div className="creation-meter" key={i}>
                <span role="status">
                  {c.type === "goal" && (c.count || 0) >= c.max
                    ? c.value
                    : c.label}
                </span>
                <b>
                  {c.count || 0} / {c.max}
                </b>
                <progress
                  aria-label={c.label}
                  max={c.max}
                  value={c.count || 0}
                />
              </div>
            );
          case "sleeve":
          case "card":
            return (
              <button
                key={c.id}
                type="button"
                className="creation-choice"
                disabled={busy || finished}
                onClick={() => act(c.id)}
              >
                <span aria-hidden="true">{c.icon || "✦"}</span>
                <strong>{c.label}</strong>
                {c.value && <small>{c.value}</small>}
              </button>
            );
          case "text":
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: Static text may appear more than once.
              <div className="creation-text" key={`line-${c.label}-${i}`}>
                {c.label}
              </div>
            );
          case "stat":
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: Stats can share a label and have no local state.
              <div className="creation-stat" key={`stat-${c.label}-${i}`}>
                <span>{c.label}</span>
                <strong>{c.value}</strong>
              </div>
            );
          case "restart":
          case "button":
            if (finished && c.type !== "restart") return null;
            return (
              <button
                type="button"
                className="creation-button"
                key={c.id}
                disabled={busy}
                onClick={() => act(c.id)}
              >
                {c.label}
              </button>
            );
          case "input":
            return (
              <Entry
                key={c.id}
                id={c.id}
                label={c.label}
                submit={c.value}
                busy={busy || finished}
                act={act}
              />
            );
          case "grid":
            return (
              <div className="creation-board" key={c.id}>
                <div
                  className="creation-grid"
                  style={
                    {
                      "--columns": c.columns,
                    } as CSSProperties
                  }
                >
                  {c.cells.map((cell, index) => (
                    <button
                      type="button"
                      className="creation-cell"
                      title={cell.trim() || undefined}
                      data-word={Array.from(cell.trim()).length > 2}
                      data-tone={
                        c.tones?.[index] || (cell.trim() ? "filled" : "")
                      }
                      // biome-ignore lint/suspicious/noArrayIndexKey: A square's address is its stable identity.
                      key={index}
                      aria-label={`Row ${1 + Math.floor(index / c.columns)}, column ${1 + (index % c.columns)}, ${cell.trim() || "empty"}`}
                      disabled={busy || finished}
                      onClick={() => act(c.id, String(index))}
                    >
                      {cell}
                    </button>
                  ))}
                </div>
              </div>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}

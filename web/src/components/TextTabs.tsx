import type { KeyboardEvent } from "react";

// A dot on a tab: "unread" while something in it is new, "alert" when it
// is for the reader.
export type TabMark = "alert" | "unread" | null;

export interface TextTab<T extends string> {
  id: T;
  label: string;
  mark?: TabMark;
}

// Words in a row that pick what the panel under them shows (the kit's
// .text-tabs). The open tab is the one in the tab order and arrows move
// between them; the panel takes `panelId` and is labelled by
// textTabId(idPrefix, selected).
export function TextTabs<T extends string>({
  tabs,
  selected,
  onSelect,
  label,
  idPrefix,
  panelId,
  className = "",
}: {
  tabs: TextTab<T>[];
  selected: T;
  onSelect: (id: T) => void;
  label: string;
  idPrefix: string;
  panelId: string;
  className?: string;
}) {
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = tabs.findIndex((t) => t.id === selected);
    const next = tabs[(at + step + tabs.length) % tabs.length].id;
    onSelect(next);
    document.getElementById(textTabId(idPrefix, next))?.focus();
  };
  return (
    <div
      className={`text-tabs ${className}`.trim()}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={textTabId(idPrefix, tab.id)}
          className="text-tab"
          aria-selected={tab.id === selected}
          aria-controls={panelId}
          tabIndex={tab.id === selected ? 0 : -1}
          onClick={() => onSelect(tab.id)}
        >
          {tab.label}
          {tab.mark && (
            <span
              className={`text-tab-dot ${tab.mark === "alert" ? "alert" : ""}`}
              title="Unread messages"
            >
              <span className="visually-hidden">Unread messages</span>
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export const textTabId = (prefix: string, id: string) => `${prefix}-${id}`;

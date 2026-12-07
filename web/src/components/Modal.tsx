import { type ReactNode, useEffect, useId, useRef, useState } from "react";

// Open modals, in the order they opened.
const openModals: symbol[] = [];

// The modal frame: a scrim, a panel, a titled header with a close button,
// and an optional footer of actions. Escape and a click on the scrim
// close it; focus moves inside on open and back to where it was on
// close. Content decides its own layout (a form, a list, a paragraph).
// With dismissable false there is no close button and Escape and the
// scrim do nothing: the dialog goes only when one of its own actions
// ends it, for content too costly to lose to a stray key.
export function Modal({
  title,
  icon,
  onClose,
  children,
  footer,
  small,
  kind,
  dismissable = true,
}: {
  title: string;
  // A decorative mark before the title.
  icon?: ReactNode;
  // Not called while dismissable is false.
  onClose: () => void;
  dismissable?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  // A narrower panel for a question with one answer.
  small?: boolean;
  // Stamped as data-dialog, so specs can tell a confirm from a prompt.
  kind?: "confirm" | "prompt" | "notice";
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);

  // Escape closes the topmost modal only: a notice over a dialog that
  // shows a secret once must not take that dialog with it.
  const close = useRef(onClose);
  close.current = dismissable ? onClose : () => {};
  useEffect(() => {
    const id = Symbol();
    openModals.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && openModals.at(-1) === id) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      openModals.splice(openModals.indexOf(id), 1);
    };
  }, []);

  // Focus moves inside on open — to whatever the content marked
  // autoFocus or data-first-focus, else the first field or button — and
  // back to the opener on close, so a keyboard user is not stranded.
  // The opener is read in the first render, not in the effect: autoFocus
  // takes the focus when React commits, which is before any effect runs,
  // and the effect would remember the dialog's own field. A modal is
  // mounted to open it, so the first render is the moment it opens. An
  // opener that has left the page by the close is skipped by focus().
  // A modal that takes another's place first renders with the focus
  // inside the one it replaces (or on the body, if that one's button went
  // disabled), which is no opener to go back to. The outgoing modal's
  // cleanup runs before this effect and has handed the focus to its own
  // opener by then, so that is where this one goes back to as well.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  // What had the focus in here. StrictMode runs the effect twice with
  // its cleanup between, which hands the focus back to the opener; the
  // second run returns it to where the first left it.
  const held = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    const back =
      opener?.isConnected && opener !== document.body
        ? opener
        : panel.current?.contains(active)
          ? null
          : active;
    if (!panel.current?.contains(active)) {
      const first =
        held.current ??
        panel.current?.querySelector<HTMLElement>("[data-first-focus]") ??
        panel.current?.querySelector<HTMLElement>(
          "input, select, textarea, button:not([aria-label='Close'])",
        );
      (first ?? panel.current)?.focus();
    }
    held.current = document.activeElement as HTMLElement | null;
    return () => back?.focus();
  }, [opener]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: scrim click-to-close; Escape handled above
    // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users close with Escape (handled above)
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) close.current();
      }}
    >
      <div
        ref={panel}
        className={`modal ${small ? "small" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-dialog={kind}
        tabIndex={-1}
      >
        <header className="modal-header">
          <h2 id={titleId}>
            {icon}
            {title}
          </h2>
          {dismissable && (
            <button
              type="button"
              className="icon-button"
              onClick={onClose}
              aria-label="Close"
            >
              ✕
            </button>
          )}
        </header>
        {children}
        {footer && <footer className="modal-actions">{footer}</footer>}
      </div>
    </div>
  );
}

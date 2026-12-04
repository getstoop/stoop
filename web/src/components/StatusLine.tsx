import type { ReactNode } from "react";

// What a dot's colour says: off, on its way or waiting, fine, broken.
export type StatusTone = "muted" | "warn" | "ok" | "danger";

// A service's reading on one line: a coloured dot and a few words. The
// dot only repeats what the words say, so it is hidden from screen
// readers. Notes about the reading (a link to follow, an error's text)
// go under it, outside the line.
export function StatusLine({
  tone,
  className,
  children,
}: {
  tone: StatusTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <p
      className={className ? `status-line ${className}` : "status-line"}
      data-tone={tone}
    >
      <span className="status-dot" aria-hidden="true" />
      <span className="status-text">{children}</span>
    </p>
  );
}

import type { ReactNode } from "react";

// What is new in a pill: "4 new", or "@ · 4 new" when it is at the reader
// (at), red when it is for them (alert). An Activity card's chip and the
// line under a thread's root.
export function NewChip({
  at = false,
  alert = false,
  className,
  children,
}: {
  at?: boolean;
  alert?: boolean;
  // The feature's own class beside the kit's.
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={["new-chip", alert && "alert", className]
        .filter(Boolean)
        .join(" ")}
    >
      {at && (
        <>
          @<span className="new-chip-dot">·</span>
        </>
      )}
      {children}
    </span>
  );
}

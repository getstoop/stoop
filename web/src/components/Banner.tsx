import type { ReactNode } from "react";

// A line across the top of what it is about: something there is stopped
// until it is dealt with (danger, the alert badge's colour), or wants
// care (warn). The icon, if it has one, takes the tone's colour and leads
// the line.
export function Banner({
  tone = "danger",
  icon,
  children,
}: {
  tone?: "warn" | "danger";
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={`banner ${tone}`}>
      {icon && <span className="banner-icon">{icon}</span>}
      <p>{children}</p>
    </div>
  );
}

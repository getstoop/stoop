import type { ReactNode } from "react";
import { Nameplate } from "./Nameplate";

export { Nameplate };

// The frame of the pages a visitor sees before signing in: whose server
// this is on the canvas at the left, the task on a panel at the right.
// Below 768px the two stack. `aside` replaces the left pane's content,
// which is the nameplate unless a page passes its own. A page that waits
// for the instance status shows its loading state inside the frame, so
// nothing here mounts afresh once the status has failed (see
// useLoadedInstanceStatus).
export function FrontDoor({
  aside,
  children,
}: {
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="front-door">
      <div className="front-door-split">
        <header className="front-door-plate">
          <div className="front-door-plate-body">{aside ?? <Nameplate />}</div>
          <p className="front-door-foot">{location.host}</p>
        </header>
        <main className="front-door-panel">{children}</main>
      </div>
    </div>
  );
}

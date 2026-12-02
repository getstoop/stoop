import { useEffect, useRef, useState } from "react";

// The reminders that have rung since the page loaded. Held here, not in
// the row: a row unmounts when it leaves the window, and one coming back
// must not ring again.
const rung = new Set<string>();

// A delivered reminder's bell (ReminderRow), the system row's bell glyph
// at the size of an avatar's mark. One that is new to the reader rings
// when it is first on screen: the bell swings, its clapper trailing, and
// noise lines come off each side, three times, and then it is still
// (styles/reminders.css, which leaves it still for reduced motion). The
// observer waits for the row to be in view, as rows mount beyond it, and
// for a hidden tab to be shown.
export function ReminderBell({
  messageId,
  fresh,
}: {
  messageId: string;
  // Unread when the channel was opened, or arrived since.
  fresh: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [ringing, setRinging] = useState(false);
  useEffect(() => {
    const mark = ref.current;
    if (!mark || !fresh || rung.has(messageId)) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      rung.add(messageId);
      // Under reduced motion it has had its turn: the class left on would
      // ring it whenever the setting is turned off.
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        setRinging(true);
    });
    observer.observe(mark);
    return () => observer.disconnect();
  }, [messageId, fresh]);
  return (
    <span ref={ref} className={`reminder-mark${ringing ? " ringing" : ""}`}>
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path
          className="reminder-bell-body"
          d="M6 17v-6a6 6 0 0 1 12 0v6l2 2H4l2-2"
        />
        <path className="reminder-bell-clapper" d="M10 21h4" />
        <path
          className="reminder-bell-noise"
          d="M4.6 1.2 2.4-1.5M1.6 5.1-1.6 3.7M.5 10H-3"
        />
        {/* The last part to finish, so its end is the ringing's. */}
        <path
          className="reminder-bell-noise right"
          d="M19.4 1.2 21.6-1.5M22.4 5.1 25.6 3.7M23.5 10H27"
          onAnimationEnd={() => setRinging(false)}
        />
      </svg>
    </span>
  );
}

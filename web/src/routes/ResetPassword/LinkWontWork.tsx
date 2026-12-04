import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

// A link that cannot set a password: none in the address, or one that was
// used up or expired. Either way the way on is a new one.
export function LinkWontWork({ children }: { children: ReactNode }) {
  return (
    <div className="front-door-form">
      <h2 className="front-door-heading">This link won't work.</h2>
      {children}
      <Link className="link front-door-aside-link" to="/forgot-password">
        Send a new link
      </Link>
    </div>
  );
}

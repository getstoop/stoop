import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

// A link to someone's profile page. Inside a space the page keeps that
// space's channel list beside it; anywhere else it sits beside the
// conversation list. The reader's own profile is their account page.
export function ProfileLink({
  spaceId,
  userId,
  self,
  className,
  onClick,
  children,
}: {
  // The space the person is being looked at in; "" outside one.
  spaceId: string;
  userId: string;
  self: boolean;
  className?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  if (self) {
    return (
      <Link to="/profile" className={className} onClick={onClick}>
        {children}
      </Link>
    );
  }
  if (spaceId) {
    return (
      <Link
        to="/s/$spaceId/u/$userId"
        params={{ spaceId, userId }}
        className={className}
        onClick={onClick}
      >
        {children}
      </Link>
    );
  }
  return (
    <Link
      to="/dm/u/$userId"
      params={{ userId }}
      className={className}
      onClick={onClick}
    >
      {children}
    </Link>
  );
}

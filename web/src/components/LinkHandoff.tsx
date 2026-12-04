import { useEffect, useRef } from "react";
import { openLinkForPath, underAutomation } from "../api/desktopLinks";
import type { SharedLinkKind } from "../api/shareLinks";
import { FrontDoor } from "./FrontDoor";

// What a shared link says it is. Never the name of the space, channel or
// person it leads to: nothing about the link has been looked up at this
// point, and a DM link names a conversation only its participants may see.
const SUBTITLE: Record<Exclude<SharedLinkKind, "">, string> = {
  invite: "You've been invited to a space on someone's stoop.",
  message: "Someone shared a message with you on a stoop.",
  channel: "Someone shared a conversation with you on a stoop.",
  space: "Someone shared a space with you on a stoop.",
};

// What a shared link lands on in a browser: the app, or here. It does
// nothing with the link — the path is a string on its way somewhere else
// — so it never redeems an invite or marks a channel read, and a dead
// link still fails where it always did, on the page that handles it. For
// the frame's nameplate it asks the server only for its public identity
// (the instance status and, if it has one, its icon): whose server this
// is, never anything about the link.
// docs/architecture/desktop.md → Deep links.
export function LinkHandoff({
  path,
  kind,
  onContinue,
}: {
  path: string;
  kind: Exclude<SharedLinkKind, "">;
  onContinue: () => void;
}) {
  const link = openLinkForPath(path);
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current || underAutomation()) return;
    fired.current = true;
    location.href = link;
  }, [link]);

  // .open-in-app marks the gate for the browser specs (e2e-pw/lib.ts →
  // pastGate); it carries no style of its own.
  return (
    <FrontDoor>
      <div className="front-door-form open-in-app">
        <h2 className="front-door-heading">Opening Stoop…</h2>
        <p className="login-subtitle">{SUBTITLE[kind]}</p>
        <a className="primary" href={link}>
          Open in the Stoop app
        </a>
        <button
          type="button"
          className="link front-door-aside-link"
          onClick={onContinue}
        >
          Continue in this browser
        </button>
      </div>
    </FrontDoor>
  );
}

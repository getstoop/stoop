import { hasAttention } from "./notifications";

// A timeline on screen, for its reader: the message to tell the server it
// is read up to, "" for none, how to, and where it is shown read to.
interface ToRead {
  target: string;
  send: (target: string) => Promise<void>;
  marker: string;
}

// Sends the reads of one timeline on screen (hooks/useSendRead.ts). Each
// target goes once, as soon as the window has attention. It goes again
// only when `run` is called after a failure (focus came back), or when
// `marker` moves back: the timeline was shown read before the server had
// it, and the server's word says it does not.
export function readSender() {
  let now: ToRead | undefined;
  let attempt = { done: false };

  const run = () => {
    if (!now?.target || attempt.done || !hasAttention()) return;
    const tried = attempt;
    tried.done = true;
    now.send(now.target).catch(() => {
      tried.done = false;
    });
  };

  const show = (next: ToRead) => {
    const fresh =
      next.target !== now?.target ||
      next.send !== now.send ||
      next.marker < now.marker;
    now = next;
    if (!fresh) return;
    attempt = { done: false };
    run();
  };

  return { show, run };
}

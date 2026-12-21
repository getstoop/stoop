import { useCallback, useEffect, useRef, useState } from "react";
import { VoiceActions } from "../VoiceActions";
import { ChatIcon, FullscreenIcon } from "../VoiceIcons";
import { ChatMark } from "./ChatMark";
import { chatButtonLabel } from "./chatButton";
import { useChatMark } from "./useChatMark";

// The controls over the stage. In the room: the same set the sidebar
// carries (VoiceActions, here in its row layout, where carets pick the
// devices), plus the two that belong to the stage itself: chat and full
// screen. It is not a convenience — the sidebar goes away in full
// screen, and with it went every way to mute or leave. Not in it: Join
// voice and the stage's own two, nothing else, and the bar sits in the
// middle of the stage (VoiceStage), where Join can't be missed.
//
// In the room it sits on the video, so it fades once you stop moving and
// comes back on the next pointer move or when something in it takes
// focus. Faded it is click-through, but still tabbable: the focus that
// lands on it is what brings it back, so the keyboard never chases an
// invisible button. Before joining there is no video to clear and the
// bar holds the only way to the chat, so it stays.
const IDLE_MS = 2500;

export function StageBar({
  spaceId,
  channelId,
  stageRef,
  joined,
  connecting,
  onJoin,
  chatHidden,
  onToggleChat,
  onFullscreen,
}: {
  spaceId: string;
  channelId: string;
  stageRef: React.RefObject<HTMLElement | null>;
  joined: boolean;
  // Join pressed and the call not up yet: Join says so in its place.
  connecting: boolean;
  onJoin: () => void;
  chatHidden: boolean;
  onToggleChat: () => void;
  onFullscreen: () => void;
}) {
  const [visible, setVisible] = useState(true);
  const barRef = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const held = useRef(false);
  // Show it and restart the countdown; while focus is inside there is no
  // countdown to restart.
  const wake = useCallback(() => {
    setVisible(true);
    clearTimeout(timer.current);
    if (held.current) return;
    timer.current = window.setTimeout(() => setVisible(false), IDLE_MS);
  }, []);
  useEffect(() => {
    const stage = stageRef.current;
    const bar = barRef.current;
    if (!joined || !stage || !bar) return;
    const hold = () => {
      held.current = true;
      wake();
    };
    const release = () => {
      held.current = false;
      wake();
    };
    // Pointer moves are watched on the whole stage rather than the bar:
    // the bar is what we are trying to bring back, so it can't be the
    // thing you have to find first.
    stage.addEventListener("pointermove", wake);
    bar.addEventListener("focusin", hold);
    bar.addEventListener("focusout", release);
    wake();
    return () => {
      stage.removeEventListener("pointermove", wake);
      bar.removeEventListener("focusin", hold);
      bar.removeEventListener("focusout", release);
      clearTimeout(timer.current);
      // The bar outlives the call; a button removed with focus in it
      // need not have said focusout.
      held.current = false;
    };
  }, [stageRef, wake, joined]);

  // Named by what pressing it does, so it carries no pressed state.
  const mark = useChatMark(spaceId, channelId);
  const chatLabel = chatButtonLabel(chatHidden, mark);
  const extras = (
    <>
      <button
        type="button"
        className="icon-button"
        onClick={onToggleChat}
        aria-label={chatLabel}
        title={chatLabel}
      >
        <ChatIcon off={chatHidden} />
        {chatHidden && <ChatMark mark={mark} />}
      </button>
      <button
        type="button"
        className="icon-button"
        onClick={onFullscreen}
        aria-label="Full screen"
        title="Full screen"
      >
        <FullscreenIcon />
      </button>
    </>
  );

  return (
    <div
      ref={barRef}
      className={`stage-bar ${joined ? (visible ? "" : "idle") : "centred"}`}
    >
      {joined ? (
        <VoiceActions layout="row" extras={extras} />
      ) : (
        <div className="voice-actions row">
          {/* aria-disabled, not disabled: a disabled button drops the
              focus the press left on it. */}
          <button
            type="button"
            className="primary stage-join"
            aria-disabled={connecting}
            onClick={connecting ? undefined : onJoin}
          >
            {connecting ? "Connecting…" : "Join voice"}
          </button>
          {extras}
        </div>
      )}
    </div>
  );
}

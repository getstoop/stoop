import { useEffect, useRef, useState } from "react";
import { useNarrowScreen } from "../../hooks/useNarrowScreen";
import {
  type OpenPanel,
  openSidePanel,
  useSidePanelStore,
} from "../../stores/sidePanel";

// Where a voice room's chat goes on its page, joined or not. On a wide
// screen it is the side panel (VoiceChatPanel) and the stage has the
// pane; on a phone, where the panel is a screen of its own, it stays
// under the stage. Hiding it is kept per browser and decides whether it
// shows when we arrive; a link to a message in the chat (`reveal`, which
// counts them) shows it for this visit without changing that choice.
// docs/architecture/voice.md → The client's track registry.

export const VOICE_CHAT_PANEL = "voiceChat";
const CHAT_HIDDEN_KEY = "stoop.voiceChatHidden";

function loadChatHidden(): boolean {
  try {
    return localStorage.getItem(CHAT_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

function saveChatHidden(hidden: boolean): boolean {
  try {
    localStorage.setItem(CHAT_HIDDEN_KEY, hidden ? "1" : "0");
  } catch {
    // fine
  }
  return hidden;
}

export const isChatOf = (panel: OpenPanel | null, channelId: string) =>
  panel?.kind === VOICE_CHAT_PANEL && panel.params.channelId === channelId;

export function useVoiceChat(
  stage: boolean,
  spaceId: string,
  channelId: string,
  reveal: number,
): { inPanel: boolean; chatHidden: boolean; toggleChat: () => void } {
  const narrow = useNarrowScreen();
  const wide = stage && !narrow;
  // The chat last stood under the stage. A window widened past the
  // breakpoint keeps it there until the panel has it (the effect below),
  // so a chat on screen never leaves it on the way.
  const [under, setUnder] = useState(stage && narrow);
  if (under !== narrow && (narrow ? stage : !stage)) setUnder(narrow);
  const panelEmpty = useSidePanelStore((state) => !state.open);
  // Per room visit: the stored choice, until a link reveals the chat.
  // Links are counted for the page's life, so only a new one reveals.
  const [chat, setChat] = useState(() => ({
    channelId,
    hidden: loadChatHidden() && !reveal,
    revealed: reveal,
  }));
  const fresh = reveal > chat.revealed;
  if (chat.channelId !== channelId || fresh) {
    setChat({
      channelId,
      hidden: fresh ? false : loadChatHidden(),
      revealed: Math.max(reveal, chat.revealed),
    });
  }
  const hidden = chat.hidden;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const panelShown = useSidePanelStore((s) => isChatOf(s.open, channelId));
  const inPanel = wide && !(under && panelEmpty && !hidden);

  // On the stage an empty panel is the chat's: it opens on arrival unless
  // something else is showing there, comes back when whatever replaced
  // it (a thread opened from it) closes, and goes when we leave the page.
  useEffect(() => {
    if (!wide) return;
    const show = () => openSidePanel(VOICE_CHAT_PANEL, { spaceId, channelId });
    if (!hiddenRef.current && !useSidePanelStore.getState().open) show();
    setUnder(false);
    const unsubscribe = useSidePanelStore.subscribe((state, prev) => {
      if (
        !state.open &&
        prev.open &&
        !isChatOf(prev.open, channelId) &&
        !hiddenRef.current
      )
        show();
    });
    return () => {
      unsubscribe();
      const store = useSidePanelStore.getState();
      if (isChatOf(store.open, channelId)) store.close();
    };
  }, [wide, spaceId, channelId]);

  // A link to a message in the chat shows it, over whatever the panel
  // held.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per link followed
  useEffect(() => {
    if (inPanel && chat.revealed)
      openSidePanel(VOICE_CHAT_PANEL, { spaceId, channelId });
  }, [chat.revealed]);

  const toggleChat = () => {
    const next = inPanel ? panelShown : !hidden;
    setChat({ ...chat, hidden: saveChatHidden(next) });
    if (!inPanel) return;
    if (panelShown) useSidePanelStore.getState().close();
    else openSidePanel(VOICE_CHAT_PANEL, { spaceId, channelId });
  };

  return {
    inPanel,
    chatHidden: inPanel ? !panelShown : hidden,
    toggleChat,
  };
}

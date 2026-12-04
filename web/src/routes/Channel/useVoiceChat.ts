import { useEffect, useRef, useState } from "react";
import { useNarrowScreen } from "../../hooks/useNarrowScreen";
import {
  type OpenPanel,
  openSidePanel,
  useSidePanelStore,
} from "../../stores/sidePanel";

// Where a voice room's chat goes while we are on its stage. On a wide
// screen it is the side panel (VoiceChatPanel) and the stage has the
// pane; on a phone, where the panel is a screen of its own, it stays
// under the stage. Hiding it is kept per browser and decides whether it
// shows when we arrive. docs/architecture/voice.md →
// The client's track registry.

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

const isChatOf = (panel: OpenPanel | null, channelId: string) =>
  panel?.kind === VOICE_CHAT_PANEL && panel.params.channelId === channelId;

export function useVoiceChat(
  stage: boolean,
  spaceId: string,
  channelId: string,
): { inPanel: boolean; chatHidden: boolean; toggleChat: () => void } {
  const narrow = useNarrowScreen();
  const inPanel = stage && !narrow;
  const [hidden, setHidden] = useState(loadChatHidden);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const panelShown = useSidePanelStore((s) => isChatOf(s.open, channelId));

  // On the stage an empty panel is the chat's: it opens on arrival unless
  // something else is showing there, comes back when whatever replaced
  // it (a thread opened from it) closes, and goes when we leave the stage
  // or the page.
  useEffect(() => {
    if (!inPanel) return;
    const show = () => openSidePanel(VOICE_CHAT_PANEL, { spaceId, channelId });
    if (!hiddenRef.current && !useSidePanelStore.getState().open) show();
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
  }, [inPanel, spaceId, channelId]);

  const toggleChat = () => {
    if (!inPanel) {
      setHidden(saveChatHidden(!hidden));
      return;
    }
    setHidden(saveChatHidden(panelShown));
    if (panelShown) useSidePanelStore.getState().close();
    else openSidePanel(VOICE_CHAT_PANEL, { spaceId, channelId });
  };

  return {
    inPanel,
    chatHidden: inPanel ? !panelShown : hidden,
    toggleChat,
  };
}

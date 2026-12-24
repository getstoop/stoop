import type { ComponentType } from "react";
import { threadFromLink } from "../../api/shareLinks";
import { ThreadView } from "../../routes/Channel/ThreadView";
import { VOICE_CHAT_PANEL } from "../../routes/Channel/useVoiceChat";
import { VoiceChatPanel } from "../../routes/Channel/VoiceChatPanel";
import { AppChatPanel, SpaceChangesPanel } from "../../routes/Studio/AppChat";
import { ChannelPeople } from "../ChannelPeople";
import { MutedChannels } from "../MutedChannels";

// What the side panel can show. A kind of content is one entry: its
// component, which draws itself inside SidePanelFrame, and optionally the
// search parameter a link uses to open it on arrival.
export interface PanelDefinition {
  component: ComponentType<{ params: Record<string, string> }>;
  link?: {
    // The parameter that names this kind ("t" for a thread).
    param: string;
    // Other parameters the link reads, removed with it ("m", the reply).
    also?: string[];
    // The panel's params from the arriving link's search and path, or null
    // when the link doesn't make sense.
    params: (
      search: URLSearchParams,
      pathname: string,
    ) => Record<string, string> | null;
  };
}

export type PanelRegistry = Record<string, PanelDefinition>;

// Content lives with its feature; the registry only names it.
export const panels: PanelRegistry = {
  thread: {
    component: ThreadView,
    link: { param: "t", also: ["m"], params: threadFromLink },
  },
  muted: { component: MutedChannels },
  people: { component: ChannelPeople },
  [VOICE_CHAT_PANEL]: { component: VoiceChatPanel },
  appChat: { component: AppChatPanel },
  spaceChanges: { component: SpaceChangesPanel },
};

import type { Attachment } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ReactNode } from "react";
import { type LinkPreviewActions, LinkPreviewsContext } from "./LinkPreviews/context";
import { type ChannelLinks, ChannelLinksContext } from "./MessageBody/channelLinks";
import { MessageLinksContext } from "./MessageBody/messageLinks";
import { AudioContext, type AudioPlayback } from "./Attachments/audio";
import { RowCellContext, type RowCellWatch } from "./rowCells";
import { ViewerContext } from "./Viewer/useViewer";

// What a screen of messages hands every row it draws: the channels a
// channel link opens (MessageBody), what its link cards need
// (LinkPreviews) and its links to messages (MessageBody), in a timeline
// how a picture opens the viewer (Attachments, useViewer) and what plays
// its audio (useAudioPlayback), and what its list's cells tell of the
// rows they lay out (RowCell).
export default function MessageContexts({
  links,
  previews,
  view = null,
  audio = null,
  cells = null,
  children,
}: {
  links: ChannelLinks | null;
  previews: LinkPreviewActions;
  view?: ((attachment: Attachment) => void) | null;
  audio?: AudioPlayback | null;
  cells?: RowCellWatch | null;
  children: ReactNode;
}) {
  return (
    <ChannelLinksContext.Provider value={links}>
      <LinkPreviewsContext.Provider value={previews}>
        <MessageLinksContext.Provider value={previews}>
          <ViewerContext.Provider value={view}>
            <AudioContext.Provider value={audio}>
              <RowCellContext.Provider value={cells}>{children}</RowCellContext.Provider>
            </AudioContext.Provider>
          </ViewerContext.Provider>
        </MessageLinksContext.Provider>
      </LinkPreviewsContext.Provider>
    </ChannelLinksContext.Provider>
  );
}

import { reportAudience, reportSentAudience } from "@stoop/core/reports";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { forwardRef } from "react";
import type { SharedValue } from "react-native-reanimated";
import { useActivity } from "../../activity/ActivityProvider";
import { useAlerts } from "../../alerts/AlertsProvider";
import { authorName } from "../../api/authors";
import { blockPerson, conversationsChanged } from "../../api/conversations";
import { reportMessage } from "../../api/reports";
import { useBlocks } from "../../blocks/BlocksProvider";
import { reportRefusal } from "./reportRefusal";
import ReportSheet, { type ReportSheetHandle } from "./ReportSheet";

// Report message: the report sheet (ReportSheet) with a message's words,
// ReportMessage as what it sends, and, for the block it offers of the
// message's author, what a block from the profile tells (useProfileActions):
// the held block list, the Messages tab, the badges and the activity feed.
export default forwardRef<
  ReportSheetHandle,
  {
    shown: SharedValue<number>;
    message: Message;
    // The server the message is on, for its held block list.
    serverId: string;
    spaceName: string;
    origin: string;
    token: string;
    onSent: () => void;
    onLateFailure: (text: string) => void;
    onClose: () => void;
  }
>(function MessageReportSheet({ message, serverId, spaceName, origin, token, ...rest }, ref) {
  const blocks = useBlocks();
  const { refresh: refreshAlerts } = useAlerts();
  const { reload: reloadActivity } = useActivity();
  const author = message.author ? authorName(message.author) : "The author";
  return (
    <ReportSheet
      ref={ref}
      {...rest}
      title="Report message"
      prompt="What is wrong with it?"
      audience={reportAudience(spaceName, author)}
      sentAudience={reportSentAudience(spaceName, author)}
      testPrefix="report"
      serverId={serverId}
      person={message.author}
      personName={author}
      send={(reason, note) => reportMessage(origin, token, message.id, reason, note)}
      refusal={reportRefusal}
      block={async (person) => {
        await blockPerson(origin, token, person.id);
        // Whether or not the sheet is still here.
        if (message.author) blocks.noteBlocked(serverId, message.author);
        conversationsChanged({ serverId, blockedId: person.id });
        void refreshAlerts();
        void reloadActivity();
      }}
    />
  );
});

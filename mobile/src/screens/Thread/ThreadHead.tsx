import type { BlockedIds, BlockView } from "@stoop/core/blocks";
import { replyCountLabel } from "@stoop/core/threadReplies";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";
import BlockedMessage from "../Channel/BlockedMessage";
import MessageRow from "../Channel/MessageRow";

// The top of a thread, once nothing older is left to load: its root,
// ruled off, and how many replies it has, unless the "New" line right
// under it says so (`counted` false, countLine.ts). A root by someone the reader
// blocked (`view`, core/blocks blockView) is its placeholder here as in
// the channel (BlockedMessage), until the reader opens it (`onShow`);
// the count under it is the same either way.
export default function ThreadHead({
  root,
  myUserId,
  origin,
  token,
  onLongPress,
  onReact,
  target,
  view,
  blocked,
  onShow,
  counted,
}: {
  root: Message;
  myUserId: string;
  origin: string;
  token: string;
  onLongPress: (message: Message) => void;
  // None where nothing can be written (MessageRow).
  onReact?: (message: Message, emoji: string) => void;
  target?: "reply" | "edit";
  view: BlockView | undefined;
  blocked: BlockedIds;
  onShow: (messageId: string) => void;
  counted: boolean;
}) {
  const styles = makeStyles(useTheme());
  return (
    <View>
      <View style={styles.root}>
        {view === "hidden" ? (
          <BlockedMessage message={root} origin={origin} token={token} blocked={blocked} onShow={onShow} />
        ) : (
          <MessageRow
            message={root}
            continued={false}
            myUserId={myUserId}
            origin={origin}
            token={token}
            onLongPress={onLongPress}
            onReact={onReact}
            target={target}
            opened={view === "opened"}
            withDay
          />
        )}
      </View>
      <View style={styles.rule} />
      {counted && <Text style={styles.count}>{replyCountLabel(root.thread?.replyCount ?? 0)}</Text>}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    root: {
      paddingBottom: 12,
    },
    rule: {
      marginHorizontal: 16,
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.border,
    },
    count: {
      marginHorizontal: 16,
      marginTop: 12,
      marginBottom: 4,
      color: theme.textMuted,
      fontSize: tokens.textSm,
      fontWeight: "600",
    },
  });
}

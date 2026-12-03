import { dmIsGroup, dmIsNotes, dmOther } from "@stoop/core/dms";
import type { DirectMessage } from "@stoop/gen/stoop/chat/v1/chat_pb";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { StyleSheet, Text, View } from "react-native";
import { BellIcon, BlockIcon, CloseIcon, LinkIcon, MutedIcon, PeopleIcon, PersonIcon } from "../../components/Icons";
import { usePresence } from "../../realtime/RealtimeProvider";
import { type Theme, useTheme } from "../../theme";
import { blockLabel, blockName, conversationAbout, conversationMenuRows, peopleLabel } from "./conversationMenuRules";
import type { HeaderMute } from "./headerActions";
import TitleMenuAction from "./TitleMenuAction";
import TitleMenuRow from "./TitleMenuRow";
import { muteWords } from "./titleMenuRules";

// What a conversation's title menu holds under its title (TitleMenu),
// as the channel's does (ChannelTitleMenu). One muted line: the other
// person's presence in words and their pronouns, or everyone a group
// holds. Two equal buttons: Mute, the header's bell, waiting as it is,
// and Copy link, the conversation's link as its row's menu on the
// Messages tab copies it, which closes the menu and says so
// (onCopyFailed) when the clipboard refuses. Then rows, by who it is
// with (conversationMenuRules): View profile, or a group's People with
// their count; Close conversation; and for one other person, Block.
// Closing and blocking are the screen's (useConversationMenu): while
// the server is asked (`waiting`), that row turns a spinner and no row
// takes a press. The
// reader's own notes have the buttons and Close conversation alone.
// No Search and no pins: a conversation has no space.
export default function ConversationTitleMenu({
  dm,
  myUserId,
  serverId,
  pronouns,
  mute,
  link,
  onCopyFailed,
  onViewProfile,
  onPeople,
  onCloseConversation,
  onBlock,
  waiting,
  close,
}: {
  dm: DirectMessage;
  myUserId: string;
  serverId: string;
  // The other person's, empty when they have none or it isn't known.
  pronouns: string;
  mute: HeaderMute;
  // The conversation's link.
  link: string;
  onCopyFailed: () => void;
  // Where View profile and People go; a row without is drawn and does nothing.
  onViewProfile?: () => void;
  onPeople?: () => void;
  onCloseConversation: () => void;
  onBlock: () => void;
  // The row whose answer the screen is waiting for; "other" for one
  // pressed in a conversation shown before this one.
  waiting: "close" | "block" | "other" | null;
  close: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const other = dmIsGroup(dm) || dmIsNotes(dm) ? undefined : dmOther(dm, myUserId);
  const presence = usePresence(serverId, other?.id);
  const about = conversationAbout(dm, myUserId, presence, pronouns);
  const rows = conversationMenuRows(dm, myUserId);
  const copyLink = () => {
    close();
    Clipboard.setStringAsync(link).then(
      () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}),
      onCopyFailed,
    );
  };

  return (
    <View style={styles.more}>
      {about !== "" && (
        <Text style={styles.about} numberOfLines={1} testID="title-menu-about">
          {about}
        </Text>
      )}
      <View style={styles.buttons}>
        <TitleMenuAction
          words={muteWords(mute)}
          label={mute.label}
          icon={mute.muted ? <MutedIcon color={theme.text} size={18} /> : <BellIcon color={theme.text} size={18} />}
          selected={mute.muted}
          disabled={mute.pending || mute.held}
          busy={mute.pending}
          onPress={mute.onPress}
        />
        <TitleMenuAction words="Copy link" icon={<LinkIcon color={theme.text} size={18} />} onPress={copyLink} />
      </View>
      <View>
        {rows.map((row) =>
          row === "profile" ? (
            <TitleMenuRow
              key={row}
              words="View profile"
              icon={<PersonIcon color={theme.textMuted} size={22} />}
              chevron
              disabled={waiting !== null}
              onPress={onViewProfile}
            />
          ) : row === "people" ? (
            <TitleMenuRow
              key={row}
              words="People"
              label={peopleLabel(dm.participants.length)}
              icon={<PeopleIcon color={theme.textMuted} size={22} />}
              count={dm.participants.length}
              chevron
              disabled={waiting !== null}
              onPress={onPeople}
            />
          ) : row === "close" ? (
            <TitleMenuRow
              key={row}
              words="Close conversation"
              icon={<CloseIcon color={theme.textMuted} size={22} />}
              chevron={false}
              busy={waiting === "close"}
              disabled={waiting !== null}
              onPress={onCloseConversation}
              testID="title-menu-close-conversation"
            />
          ) : (
            <TitleMenuRow
              key={row}
              words={blockLabel(blockName(dm, myUserId))}
              icon={<BlockIcon color={theme.danger} size={22} />}
              danger
              chevron={false}
              busy={waiting === "block"}
              disabled={waiting !== null}
              onPress={onBlock}
              testID="title-menu-block"
            />
          ),
        )}
      </View>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // The channel's (ChannelTitleMenu), less at the foot, where a row's
    // own height ends the card.
    more: {
      gap: 12,
      paddingTop: 8,
      paddingHorizontal: 12,
      paddingBottom: 4,
    },
    about: {
      paddingHorizontal: 4,
      color: theme.textMuted,
      fontSize: 14,
    },
    buttons: {
      flexDirection: "row",
      gap: 8,
    },
  });
}

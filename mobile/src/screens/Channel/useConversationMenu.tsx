import { dmIsGroup, dmIsNotes, dmOther } from "@stoop/core/dms";
import type { DirectMessage } from "@stoop/gen/stoop/chat/v1/chat_pb";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { useActivity } from "../../activity/ActivityProvider";
import { useAlerts } from "../../alerts/AlertsProvider";
import { blockPerson, closeConversation, conversationGone } from "../../api/conversations";
import { errorText } from "../../api/errors";
import { conversationLink } from "../../api/shareLinks";
import type { SavedServer } from "../../servers";
import ConversationTitleMenu from "./ConversationTitleMenu";
import { blockConfirm, blockName, leavesScreen } from "./conversationMenuRules";
import type { HeaderMenu, HeaderMute } from "./headerActions";
import { usePronouns } from "./usePronouns";

// The menu a conversation's title opens into (ScreenHeader's `menu`;
// ConversationTitleMenu is what it holds), and what its rows do. None
// for a channel, or while the screen has no bell.
//
// Close conversation is the Messages tab's (its row's menu), and Block
// is BlockUser after a confirm; neither shows before the server has
// answered. Once it has, the Messages tab under this screen is told
// (api/conversations conversationGone: no event says either), the
// badges are asked for again, and after a block the activity feed too,
// whose items from that person the server has dropped; then the screen
// goes back, if it is still in front and on that conversation
// (conversationMenuRules leavesScreen). A refusal is said in the
// screen's notice (`notify`), unless the screen has gone or shows
// another conversation by then.
export function useConversationMenu({
  server,
  channelId,
  token,
  dm,
  myUserId,
  mute,
  focused,
  notify,
  onCopyFailed,
}: {
  server: SavedServer;
  channelId: string;
  token: string;
  // The conversation shown; none for a channel, or until it is known.
  dm: DirectMessage | undefined;
  myUserId: string | undefined;
  // The header's bell.
  mute: HeaderMute | undefined;
  // Whether the screen is the one in front.
  focused: boolean;
  notify: (title: string, body?: string) => void;
  onCopyFailed: () => void;
}): HeaderMenu | undefined {
  const router = useRouter();
  const { refresh: refreshAlerts } = useAlerts();
  const { refresh: refreshActivity } = useActivity();
  const other = dm && !dmIsGroup(dm) && !dmIsNotes(dm) ? dmOther(dm, myUserId) : undefined;
  const pronouns = usePronouns(server.origin, token, other?.id);

  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const shown = useRef(channelId);
  shown.current = channelId;
  // The conversation the server has taken off the reader's list, by its
  // channel's ID, until the screen has left it.
  const [goneId, setGoneId] = useState("");
  useEffect(() => {
    if (goneId === "") return;
    // On another conversation by now, the screen stays, and forgets.
    if (goneId !== channelId) setGoneId("");
    if (!leavesScreen({ goneId, shownId: channelId, focused })) return;
    setGoneId("");
    router.back();
  }, [goneId, channelId, focused, router]);

  // One at a time: a second press before the server has answered asks
  // nothing.
  const asking = useRef(false);
  const takeOff = useCallback(
    (ask: () => Promise<void>, refusal: string, blocked: boolean) => {
      if (asking.current) return;
      asking.current = true;
      const asked = channelId;
      ask()
        .then(
          () => {
            conversationGone(server.id, asked);
            void refreshAlerts();
            if (blocked) void refreshActivity();
            if (alive.current) setGoneId(asked);
          },
          (err) => {
            if (alive.current && shown.current === asked) notify(refusal, errorText(err));
          },
        )
        .finally(() => {
          asking.current = false;
        });
    },
    [channelId, server.id, refreshAlerts, refreshActivity, notify],
  );

  if (!dm || myUserId === undefined || !mute) return undefined;
  const name = blockName(dm, myUserId);
  const confirm = blockConfirm(name);
  return {
    name: "conversation menu",
    of: channelId,
    // A profile screen will take View profile's press (onViewProfile),
    // and a members list People's (onPeople): neither is given yet.
    contents: (close) => (
      <ConversationTitleMenu
        dm={dm}
        myUserId={myUserId}
        serverId={server.id}
        pronouns={pronouns}
        mute={mute}
        link={conversationLink(server.origin, channelId)}
        onCopyFailed={onCopyFailed}
        onCloseConversation={() => {
          close();
          takeOff(() => closeConversation(server.origin, token, channelId), "Couldn't close the conversation", false);
        }}
        onBlock={() => {
          if (!other) return;
          Alert.alert(confirm.title, confirm.body, [
            { text: "Cancel", style: "cancel" },
            {
              text: confirm.action,
              style: "destructive",
              onPress: () => {
                close();
                takeOff(() => blockPerson(server.origin, token, other.id), `Couldn't block ${name}`, true);
              },
            },
          ]);
        }}
        close={close}
      />
    ),
  };
}

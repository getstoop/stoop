import { dmIsGroup, dmIsNotes, dmOther } from "@stoop/core/dms";
import type { DirectMessage } from "@stoop/gen/stoop/chat/v1/chat_pb";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { useActivity } from "../../activity/ActivityProvider";
import { useAlerts } from "../../alerts/AlertsProvider";
import { blockPerson, closeConversation, conversationsChanged, onConversationsChanged } from "../../api/conversations";
import { errorText } from "../../api/errors";
import { conversationLink } from "../../api/shareLinks";
import { useBlocks } from "../../blocks/BlocksProvider";
import { usePushOnce } from "../../hooks/usePushOnce";
import { dismissNotifications } from "../../notifications/dismiss";
import type { SavedServer } from "../../servers";
import ConversationTitleMenu from "./ConversationTitleMenu";
import { answerDue, blockConfirm, blockName } from "./conversationMenuRules";
import type { HeaderMenu, HeaderMute } from "./headerActions";
import { peopleRoute, profileRoute } from "./routes";
import { usePronouns } from "./usePronouns";

// The menu a conversation's title opens into (ScreenHeader's `menu`;
// ConversationTitleMenu is what it holds), and what its rows do. None
// for a channel, or while the screen has no bell.
//
// Close conversation is the Messages tab's (its row's menu), and Block
// is BlockUser after a confirm; neither shows before the server has
// answered. The menu stays open meanwhile, the row pressed turning a
// spinner and no row taking a press. Once the server has done it, a
// block is noted in the server's held block list (src/blocks), the
// Messages tab under this screen is told (api/conversations
// conversationsChanged: no event says either), the badges are asked for
// again, the conversation's notifications leave the system's list (its
// threads' too: notifications/clear), and
// after a block the activity feed is loaded afresh, older pages and
// all, since the server has dropped that person's items. Then the menu
// closes and the screen goes back; a refusal closes the menu and is
// said in the screen's notice (`notify`), nothing changed. Either only
// while the screen still shows that conversation and is in front
// (conversationMenuRules answerDue): under another screen the answer
// waits for the reader to be back, and on another conversation, or with
// the screen gone, it is dropped.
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
  const pushOnce = usePushOnce();
  const { refresh: refreshAlerts } = useAlerts();
  const { refresh: refreshActivity } = useActivity();
  const blocks = useBlocks();
  const other = dm && !dmIsGroup(dm) && !dmIsNotes(dm) ? dmOther(dm, myUserId) : undefined;
  const pronouns = usePronouns(server.origin, token, other?.id);

  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  // The row whose answer is awaited, and the conversation it was
  // pressed in. One at a time: nothing more is asked meanwhile.
  const [asked, setAsked] = useState<{ id: string; row: Row } | null>(null);
  const asking = useRef(false);
  // The server's answer, until the screen has acted on it: the
  // conversation gone from the reader's list, or the refusal to say.
  const [answer, setAnswer] = useState<{ id: string; refusal?: [title: string, body: string] } | null>(null);
  // The open menu's way to close it.
  const closeMenu = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!answer) return;
    const due = answerDue({ forId: answer.id, shownId: channelId, focused });
    if (due === "wait") return;
    setAnswer(null);
    if (due === "drop") return;
    closeMenu.current?.();
    if (answer.refusal) notify(...answer.refusal);
    else router.back();
  }, [answer, channelId, focused, notify, router]);

  // Gone, or someone in it blocked, on another screen: it leaves once it
  // is in front, as if its menu had been asked, unless they are unblocked
  // first.
  const people = dm?.participants;
  useEffect(
    () =>
      onConversationsChanged(({ serverId, goneId, blockedId, unblockedId }) => {
        if (serverId !== server.id || asking.current) return;
        const holds = (id: string | undefined) => !!id && !!people?.some((person) => person.id === id);
        if (goneId === channelId || holds(blockedId)) setAnswer({ id: channelId });
        else if (holds(unblockedId)) setAnswer((held) => (held?.refusal ? held : null));
      }),
    [server.id, channelId, people],
  );

  const takeOff = useCallback(
    (row: Row, ask: () => Promise<void>, refusal: string) => {
      if (asking.current) return;
      asking.current = true;
      const id = channelId;
      setAsked({ id, row });
      ask()
        .then(
          () => {
            if (row === "block" && other) blocks.noteBlocked(server.id, other);
            conversationsChanged({ serverId: server.id, goneId: id, blockedId: row === "block" ? other?.id : undefined });
            void refreshAlerts();
            void dismissNotifications({ serverId: server.id, goneChannelId: id });
            if (row === "block") void refreshActivity();
            if (alive.current) setAnswer({ id });
          },
          (err) => {
            if (alive.current) setAnswer({ id, refusal: [refusal, errorText(err)] });
          },
        )
        .finally(() => {
          asking.current = false;
          if (alive.current) setAsked(null);
        });
    },
    [channelId, server.id, other, blocks, refreshAlerts, refreshActivity],
  );

  if (!dm || myUserId === undefined || !mute) return undefined;
  const name = blockName(dm, myUserId);
  const confirm = blockConfirm(name);
  // A request still out for a conversation shown before this one holds
  // this one's rows too, with no spinner.
  const waiting = !asked ? null : asked.id === channelId ? asked.row : "other";
  return {
    name: "conversation menu",
    of: channelId,
    contents: (close) => {
      closeMenu.current = close;
      return (
        <ConversationTitleMenu
          dm={dm}
          myUserId={myUserId}
          serverId={server.id}
          pronouns={pronouns}
          mute={mute}
          link={conversationLink(server.origin, channelId)}
          onCopyFailed={onCopyFailed}
          onViewProfile={
            other?.id
              ? () => {
                  close();
                  pushOnce(() => router.push(profileRoute(server.id, other.id, channelId)));
                }
              : undefined
          }
          onPeople={() => {
            close();
            pushOnce(() => router.push(peopleRoute(server.id, channelId)));
          }}
          onCloseConversation={() =>
            takeOff("close", () => closeConversation(server.origin, token, channelId), "Couldn't close the conversation")
          }
          onBlock={() => {
            if (!other) return;
            Alert.alert(confirm.title, confirm.body, [
              { text: "Cancel", style: "cancel" },
              {
                text: confirm.action,
                style: "destructive",
                onPress: () =>
                  takeOff("block", () => blockPerson(server.origin, token, other.id), `Couldn't block ${name}`),
              },
            ]);
          }}
          waiting={waiting}
          close={close}
        />
      );
    },
  };
}

type Row = "close" | "block";

import { mentionToken } from "@stoop/core/mentions";
import type { PublicProfile } from "@stoop/gen/stoop/auth/v1/auth_pb";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { useActivity } from "../../activity/ActivityProvider";
import { useAlerts } from "../../alerts/AlertsProvider";
import { blockPerson, conversationsChanged, openConversation, unblockPerson } from "../../api/conversations";
import { errorText } from "../../api/errors";
import { useBlocks } from "../../blocks/BlocksProvider";
import { blockedRow } from "../../blocks/blockedRow";
import { usePushOnce } from "../../hooks/usePushOnce";
import { dismissNotifications } from "../../notifications/dismiss";
import type { SavedServer } from "../../servers";
import { blockConfirm } from "../Channel/conversationMenuRules";
import { channelRoute } from "../Channel/routes";

// How long a profile opened from a conversation stays after a block
// from the report sheet, for its notice to be read.
const LINGER_MS = 1800;

// What the reader can do from a profile, as web's useUserActions. `busy`
// while the server is asked for a conversation or a block; nothing more
// is asked meanwhile. An answer that lands once the screen has gone, or
// is under another, moves nothing.
export function useProfileActions({
  server,
  token,
  profile,
  self,
  dmId,
  overPeople,
  focused,
}: {
  server: SavedServer;
  token: string;
  profile: PublicProfile | undefined;
  self: boolean;
  // The conversation this was opened from, right under this screen, or
  // under its people list (overPeople).
  dmId: string | undefined;
  overPeople: boolean;
  focused: boolean;
}) {
  const router = useRouter();
  const pushOnce = usePushOnce();
  const { refresh: refreshAlerts } = useAlerts();
  const { refresh: refreshActivity } = useActivity();
  const blocks = useBlocks();
  const [busy, setBusy] = useState(false);
  // After a block from the report sheet, until the screens leave.
  const [lingering, setLingering] = useState(false);
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asking = useRef(false);
  const inFront = useRef(focused);
  inFront.current = focused;
  useEffect(
    () => () => {
      inFront.current = false;
      if (leaving.current) clearTimeout(leaving.current);
    },
    [],
  );
  const name = profile?.displayName || profile?.username || "this person";

  const ask = async (what: () => Promise<void>, refusal: string) => {
    if (asking.current) return;
    asking.current = true;
    setBusy(true);
    try {
      await what();
    } catch (err) {
      if (inFront.current) Alert.alert(refusal, errorText(err));
    } finally {
      asking.current = false;
      setBusy(false);
    }
  };

  // The reader's own notes are the conversation with nobody else in it.
  const message = () =>
    ask(async () => {
      const id = await openConversation(server.origin, token, self || !profile ? [] : [profile.id]);
      if (!inFront.current) return;
      if (id === dmId) router.back();
      else pushOnce(() => router.push(channelRoute(server.id, "", id)));
    }, "Couldn't start a conversation");

  const edit = () => pushOnce(() => router.push({ pathname: "/s/[id]/edit-profile", params: { id: server.id } }));

  const copyMention = () => {
    if (!profile) return;
    const mention = mentionToken({ kind: "person", id: profile.id, handle: profile.username.toLowerCase() });
    Clipboard.setStringAsync(mention).then(
      () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}),
      () => Alert.alert("Couldn't copy the mention"),
    );
  };

  // A block hides every conversation the person is in, and no event says
  // so: the server's held block list (src/blocks), the Messages tab, the
  // badges and the activity feed are told here, and the conversation
  // under this screen goes with it. Throws what the server refuses; the
  // report sheet's "Also block" box asks it too, with `linger`: the
  // screens leave after LINGER_MS rather than at once, so the notice the
  // sheet then says ("Report sent. <name> is blocked.", on this screen)
  // is seen first, the profile's actions held busy meanwhile; an unblock
  // (unblockNow) or leaving the screen cancels the exit.
  const blockNow = async ({ linger = false }: { linger?: boolean } = {}) => {
    if (!profile) throw new Error("This profile isn't loaded.");
    await blockPerson(server.origin, token, profile.id);
    blocks.noteBlocked(server.id, blockedRow(profile));
    conversationsChanged({ serverId: server.id, goneId: dmId, blockedId: profile.id });
    void refreshAlerts();
    void refreshActivity();
    if (dmId) {
      void dismissNotifications({ serverId: server.id, goneChannelId: dmId });
      // Otherwise the conversation leaves by itself (useConversationMenu).
      const leave = () => {
        leaving.current = null;
        setLingering(false);
        if (inFront.current) router.dismiss(overPeople ? 3 : 2);
      };
      if (linger) {
        setLingering(true);
        leaving.current = setTimeout(leave, LINGER_MS);
      } else leave();
    }
  };

  const unblockNow = async () => {
    if (!profile) return;
    await unblockPerson(server.origin, token, profile.id);
    // An unblock inside the linger keeps the screens.
    if (leaving.current) clearTimeout(leaving.current);
    leaving.current = null;
    setLingering(false);
    blocks.noteUnblocked(server.id, profile.id);
    conversationsChanged({ serverId: server.id, unblockedId: profile.id });
    void refreshAlerts();
    void refreshActivity();
  };

  const setBlocked = (blocked: boolean) =>
    ask(blocked ? blockNow : unblockNow, blocked ? `Couldn't block ${name}` : `Couldn't unblock ${name}`);

  const block = () => {
    const { title, body, action } = blockConfirm(name);
    Alert.alert(title, body, [
      { text: "Cancel", style: "cancel" },
      { text: action, style: "destructive", onPress: () => void setBlocked(true) },
    ]);
  };

  return {
    busy: busy || lingering,
    name,
    message,
    edit,
    copyMention,
    block,
    blockNow,
    unblock: () => void setBlocked(false),
  };
}

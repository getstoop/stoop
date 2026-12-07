import type { InstanceAdmin } from "@stoop/gen/stoop/instance/v1/user_pb";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { openConversation } from "../../api/conversations";
import { errorText } from "../../api/errors";
import { acceptTap } from "../../notifications/pendingTap";

// Message on a Server info row: the conversation with that admin is
// asked of the server shown, with its own session, and then opened as a
// shared link to a conversation is (links/OpenSharedLink.tsx): left for
// the server's layout, which closes this screen and pushes it, swapping
// to that server first when the app is on another
// (notifications/OpenTappedNotification.tsx). A refusal (a block either
// way) is said in the server's words. `busy` while the server is asked;
// nothing more is asked meanwhile. An answer that lands once the screen
// has gone, or is under another, moves nothing.
export function useMessageAdmin(serverId: string, origin: string) {
  const focused = useIsFocused();
  const inFront = useRef(focused);
  inFront.current = focused;
  useEffect(
    () => () => {
      inFront.current = false;
    },
    [],
  );
  const [busy, setBusy] = useState(false);
  const asking = useRef(false);

  const message = async (token: string, admin: InstanceAdmin) => {
    if (asking.current) return;
    asking.current = true;
    setBusy(true);
    try {
      const channelId = await openConversation(origin, token, [admin.userId]);
      if (!inFront.current) return;
      acceptTap(null, { serverId, spaceId: "", channelId, threadRootId: "", messageId: "" });
    } catch (err) {
      if (inFront.current) Alert.alert("Couldn't start a conversation", errorText(err));
    } finally {
      asking.current = false;
      setBusy(false);
    }
  };

  return { busy, message };
}

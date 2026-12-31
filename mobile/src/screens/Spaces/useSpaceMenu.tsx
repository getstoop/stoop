import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { useActivity } from "../../activity/ActivityProvider";
import { errorText } from "../../api/errors";
import { sessionToken } from "../../api/servers";
import { leaveSpace } from "../../api/spaces";
import { LeaveIcon } from "../../components/Icons";
import MenuSheet from "../../components/MenuSheet";
import { dismissNotifications } from "../../notifications/dismiss";
import { useLocalEvent } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { useTheme } from "../../theme";
import {
  LEAVE_CONFIRM,
  LEAVE_REFUSED,
  leaveConfirm,
  leaveKey,
  optionsLabel,
  type SpaceMenuAction,
  spaceLeftEvent,
  spaceMenuItems,
} from "./spaceMenuRules";

// The leaves out to a server (leaveKey), whichever pane of the space
// asked: a second would only be refused.
const out = new Set<string>();

// A space's menu, behind the three dots in the pane's header
// (PaneHeader): a sheet (MenuSheet) of what ./spaceMenuRules.ts offers,
// and no button (`options` undefined) when that is nothing.
//
// Leave space asks first, in a system alert once the sheet has gone,
// and is not optimistic: the button is `busy` from the confirm until
// the server answers, and nothing changes before then. Left, the rail's
// list is reloaded, which takes the space and this pane away, and the
// leave is told to this device as the server tells it (MemberRemoved,
// which the rail, the pane, the badges and, once it knows the reader,
// Activity reload on, twice
// without harm when the server's own comes too), and the space's
// notifications are taken out of the system's list; neither once the
// server has been signed in to again meanwhile. Refused, or the server
// not reached, the pane says so with the server's reason (`say`) if it
// is still there, and nothing has changed.
export function useSpaceMenu({
  server,
  space,
  name,
  say,
  opened,
  closed,
  onReloadSpaces,
}: {
  server: SavedServer;
  // The space as the rail's list has it.
  space: Space;
  // Its name as the pane's header shows it.
  name: string;
  // The pane's sheet notice (useSheetNotice).
  say: (title: string, body?: string) => void;
  opened: () => void;
  closed: () => void;
  onReloadSpaces: () => Promise<void>;
}): { options: { busy: boolean; onPress: () => void } | undefined; sheet: ReactNode } {
  const theme = useTheme();
  const tell = useLocalEvent();
  const { feed } = useActivity();
  const spaceId = space.id;
  const key = leaveKey(server.id, spaceId);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // What the answer is passed to and told with, as on the latest draw.
  const now = useRef({ say, onReloadSpaces, readerId: "" });
  now.current = { say, onReloadSpaces, readerId: feed.state === "ready" ? feed.reader.id : "" };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const leave = useCallback(async () => {
    if (out.has(key)) return;
    out.add(key);
    setBusy(true);
    try {
      const token = await sessionToken(server.id);
      if (!token) throw new Error("Not signed in");
      await leaveSpace(server.origin, token, spaceId);
    } catch (err) {
      out.delete(key);
      if (!mounted.current) return;
      setBusy(false);
      now.current.say(LEAVE_REFUSED, errorText(err));
      return;
    }
    // Still busy: the pane goes with the space.
    out.delete(key);
    // Neither for a session replaced meanwhile: the server's ID would
    // be another account's by now.
    if (!tell(server, spaceLeftEvent(spaceId, now.current.readerId))) return;
    void dismissNotifications({ serverId: server.id, goneSpaceId: spaceId });
    void now.current.onReloadSpaces();
  }, [server, spaceId, key, tell]);

  // What was picked in the menu, done once its sheet has gone: on iOS
  // an alert over a modal goes with it.
  const picked = useRef<SpaceMenuAction | null>(null);
  const close = useCallback(() => {
    setOpen(false);
    closed();
    if (picked.current !== "leave") return;
    picked.current = null;
    const { title, body } = leaveConfirm(name);
    Alert.alert(title, body, [
      { text: "Cancel", style: "cancel" },
      { text: LEAVE_CONFIRM, style: "destructive", onPress: () => void leave() },
    ]);
  }, [closed, name, leave]);

  const items = spaceMenuItems(space);
  const icons: Record<SpaceMenuAction, ReactNode> = {
    leave: <LeaveIcon color={theme.danger} size={22} />,
  };
  return {
    options:
      items.length > 0
        ? {
            busy,
            onPress: () => {
              picked.current = null;
              opened();
              setOpen(true);
            },
          }
        : undefined,
    sheet: open && (
      <MenuSheet
        key="space-menu"
        label={optionsLabel(name)}
        closeTestID="space-menu-close"
        afterDismissed
        items={items.map((item) => ({
          label: item.label,
          icon: icons[item.action],
          danger: item.danger,
          testID: `space-menu-${item.action}`,
          onPress: () => {
            picked.current = item.action;
          },
        }))}
        onClose={close}
      />
    ),
  };
}

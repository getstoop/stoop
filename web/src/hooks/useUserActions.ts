import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { setBlocked, useBlocked } from "../api/blocks";
import { openDirectMessage } from "../api/dms";
import { errorText } from "../api/errors";
import { useMe, useSpaces } from "../api/queries";
import type { MenuItem } from "../components/DotsMenu";
import { isBot } from "../core/identity";
import { mentionToken } from "../core/mentions";
import { canManageMembers } from "../core/permissions";
import { canReportUser } from "../core/userReports";
import { InstanceRole, type PublicProfile } from "../gen/stoop/auth/v1/auth_pb";
import { confirm, notice } from "../stores/dialogs";
import { useUserReportStore } from "../stores/userReport";

// What the reader can do about one person, wherever that person is
// shown in full: their card and their profile page. Message opens the
// conversation with them (the reader's own notes, for themselves); the
// rest are the ⋮ menu's items (Report opens a dialog kept at the root,
// components/UserReportHost.tsx). `beforeLeaving` runs just before an
// action navigates away, which is how the card closes itself.
export function useUserActions({
  spaceId,
  userId,
  profile,
  beforeLeaving,
}: {
  // The space the person is being looked at in; "" outside one.
  spaceId: string;
  userId: string;
  profile: PublicProfile | null | undefined;
  beforeLeaving?: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const { data: spaces } = useSpaces();
  const { data: blocked } = useBlocked();
  const space = spaces?.find((s) => s.id === spaceId);
  const isSelf = me?.id === userId;
  const isBlocked = !!blocked?.some((u) => u.id === userId);
  const name = profile?.displayName || profile?.username || "them";
  // A bot can't be messaged, and has no presence; its face and bio are
  // an instance admin's to set, under Integrations.
  const bot = isBot(profile?.kind);
  const instanceAdmin = me?.role === InstanceRole.ADMIN;
  // Roles, kicks and bans are not offered here: they live in the space's
  // settings, where each one is spelled out. Managers get a link there.
  const canManage = !!space && !isSelf && canManageMembers(space);

  const message = async () => {
    try {
      // Nobody else named is the reader's own notes.
      const id = await openDirectMessage(queryClient, isSelf ? [] : [userId]);
      beforeLeaving?.();
      navigate({ to: "/dm/$channelId", params: { channelId: id } });
    } catch (err) {
      notice({ title: "Couldn't start a conversation", body: errorText(err) });
    }
  };
  const toggleBlock = async () => {
    if (
      !isBlocked &&
      !(await confirm({
        title: `Block ${name}?`,
        body: "Their messages in channels are hidden from you, there are no direct messages either way, and no alerts from them. You can undo this from your profile.",
        action: "Block",
        danger: true,
      }))
    )
      return;
    try {
      await setBlocked(queryClient, userId, !isBlocked);
    } catch (err) {
      notice({ title: "Couldn't block", body: errorText(err) });
    }
  };
  // On the clipboard, or a notice; false keeps the menu from saying
  // "Copied!" over a failure.
  const copyMention = async () => {
    if (!profile) return false;
    try {
      await navigator.clipboard.writeText(
        mentionToken({
          kind: "person",
          id: userId,
          handle: profile.username.toLowerCase(),
        }),
      );
      return true;
    } catch {
      notice({ title: "Couldn't copy to the clipboard" });
      return false;
    }
  };

  const items: MenuItem[] = [
    { label: "Copy mention", onSelect: copyMention, done: "Copied!" },
  ];
  if (bot && instanceAdmin)
    items.push({
      label: "Manage this bot in Server admin",
      onSelect: () => {
        beforeLeaving?.();
        navigate({ to: "/admin", search: { tab: "integrations" } });
      },
    });
  if (canManage)
    items.push({
      label: "Manage members in space settings",
      onSelect: () => {
        beforeLeaving?.();
        navigate({
          to: "/s/$spaceId/settings",
          params: { spaceId },
          search: { tab: "members" },
        });
      },
    });
  // Neutral, and above Block: the lighter step comes first.
  if (canReportUser(profile, me))
    items.push({
      label: "Report",
      onSelect: () => {
        beforeLeaving?.();
        useUserReportStore.getState().open(userId);
      },
    });
  if (!isSelf)
    items.push({
      label: isBlocked ? "Unblock" : "Block",
      onSelect: toggleBlock,
      danger: !isBlocked,
    });

  return { isSelf, bot, name, message, items };
}

import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { instanceClient } from "../../api/clients";
import { errorText } from "../../api/errors";
import { botsQuery, useBots, userProfileKey } from "../../api/queries";
import { useRecentSignIn } from "../../api/recentSignIn";
import { confirmFirst } from "../../components/confirmFirst";
import type { MenuItem } from "../../components/DotsMenu";
import { isBot } from "../../core/identity";
import { InstanceRole } from "../../gen/stoop/auth/v1/auth_pb";
import type { InstanceUser } from "../../gen/stoop/instance/v1/user_pb";
import { confirm, prompt } from "../../stores/dialogs";
import { confirmDeactivateBot } from "./botConfirms";
import { deletedUsername } from "./deletedUsername";

// What a server admin can do to an account from its row in Accounts, and
// the state those actions leave behind: the row that failed, a temporary
// password to pass on, the account being added to a space.
export function useAccountActions(
  users: InstanceUser[] | undefined,
  meId: string,
) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // A role, the ownership and a password reset need a recent sign-in:
  // while this one is too old they wait, greyed, for the tab's banner.
  const waits = confirmFirst(useRecentSignIn());
  const [failed, setFailed] = useState<{ userId: string; text: string } | null>(
    null,
  );
  const act = async (u: InstanceUser, fn: () => Promise<unknown>) => {
    setFailed(null);
    try {
      await fn();
      await queryClient.invalidateQueries({ queryKey: ["instance-users"] });
      // A demotion or deactivation changes the state of the bots they made.
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
    } catch (err) {
      setFailed({ userId: u.id, text: errorText(err) });
    }
  };
  const iOwn = users?.some((u) => u.id === meId && u.owner) ?? false;
  // The bots someone made, which go or stop with them; listed before an
  // admin confirms. The confirm is built only from a read that worked: it
  // waits for the list (fetched now if it isn't in), and a failed read
  // goes on the row instead of a confirm that could leave the bots out.
  useBots(true);
  const botsOf = async (u: InstanceUser) => {
    try {
      // Fresh, whatever the cache holds: a bot made a moment ago counts.
      const bots = await queryClient.fetchQuery({ ...botsQuery, staleTime: 0 });
      return bots
        .filter((b) => b.creator?.id === u.id && !b.deactivatedAt)
        .map((b) => ({
          label: b.displayName || b.username,
          detail: `@${b.username}`,
        }));
    } catch (err) {
      setFailed({ userId: u.id, text: errorText(err) });
      return null;
    }
  };
  // Who may rename or clear whom: the owner over admins, admins over
  // members. The server holds the same rule.
  const rank = (u: InstanceUser) =>
    u.owner ? 2 : u.role === InstanceRole.ADMIN ? 1 : 0;
  const myRank = iOwn ? 2 : 1;
  const makeOwner = async (u: InstanceUser) => {
    const ok = await confirm({
      title: `Make @${u.username} the server owner?`,
      body: "Nobody can remove the owner as an admin. You'll be an ordinary admin, and only they can hand it back.",
      action: "Make owner",
      danger: true,
    });
    if (!ok) return;
    act(u, () => instanceClient.transferOwnership({ userId: u.id }));
  };
  const toggleRole = async (u: InstanceUser) => {
    const demoting = u.role === InstanceRole.ADMIN;
    if (demoting) {
      setFailed(null);
      const theirs = await botsOf(u);
      if (!theirs) return;
      const ok = await confirm({
        title: `Remove @${u.username} as an admin?`,
        ...(theirs.length > 0 && {
          list: {
            lead: `They keep their account, but these bots they created will be deactivated for good. Making ${u.displayName || u.username} an admin again won't bring them back.`,
            items: theirs,
          },
        }),
        action: "Remove admin",
        danger: true,
      });
      if (!ok) return;
    }
    act(u, () =>
      instanceClient.setUserRole({
        userId: u.id,
        role: demoting ? InstanceRole.MEMBER : InstanceRole.ADMIN,
      }),
    );
  };
  const [tempPassword, setTempPassword] = useState<{
    username: string;
    password: string;
  } | null>(null);
  const resetPassword = async (u: InstanceUser) => {
    const ok = await confirm({
      title: `Reset @${u.username}'s password?`,
      body: "They'll be logged out everywhere, their personal tokens stop working, and you'll get a temporary password to pass on to them.",
      action: "Reset password",
      danger: true,
    });
    if (!ok) return;
    act(u, async () => {
      const res = await instanceClient.resetUserPassword({ userId: u.id });
      setTempPassword({
        username: u.username,
        password: res.temporaryPassword,
      });
    });
  };
  const renameHandle = async (u: InstanceUser) => {
    await prompt({
      title: `Change @${u.username}'s username`,
      body: "3-32 of a-z, 0-9, _. Mentions of the old handle keep working by id, but people know them by this.",
      label: "Username",
      initial: u.username,
      action: "Rename",
      submit: async (username) => {
        if (username === u.username) return;
        await instanceClient.renameUser({ userId: u.id, username });
        await queryClient.invalidateQueries({ queryKey: ["instance-users"] });
      },
    });
  };
  // A deleted account keeps its username until an admin frees it; the
  // prompt starts on a name nobody would pick, so freeing is one click.
  const renameDeleted = async (u: InstanceUser) => {
    await prompt({
      title: `Change @${u.username}'s username`,
      body: `This account was deleted. Renaming it frees @${u.username} for someone else. Its messages show the new name, still marked deleted.`,
      label: "Username",
      initial: deletedUsername(u.id),
      action: "Rename",
      submit: async (username) => {
        if (username === u.username) return;
        await instanceClient.renameUser({ userId: u.id, username });
        await queryClient.invalidateQueries({ queryKey: ["instance-users"] });
        // No event reaches anyone for a deleted account (it has no spaces
        // or sessions), so this session asks again for the name its
        // messages and conversations show; others see it on their next
        // load.
        queryClient.invalidateQueries({ queryKey: userProfileKey(u.id) });
        queryClient.invalidateQueries({ queryKey: ["dms"] });
      },
    });
  };
  // A deactivated person may come back, so only the username changes:
  // their display name stays theirs. They still have their spaces, so the
  // server's rename announcement reaches everyone as for any rename.
  const renameDeactivated = async (u: InstanceUser) => {
    await prompt({
      title: `Change @${u.username}'s username`,
      body: `This account is deactivated. Renaming it frees @${u.username} for someone else. If it's reactivated, they sign in with the new username.`,
      label: "Username",
      initial: u.username,
      action: "Rename",
      submit: async (username) => {
        if (username === u.username) return;
        await instanceClient.renameUser({ userId: u.id, username });
        await queryClient.invalidateQueries({ queryKey: ["instance-users"] });
      },
    });
  };
  const renameDisplay = async (u: InstanceUser) => {
    await prompt({
      title: `Change ${u.displayName || u.username}'s display name`,
      label: "Display name",
      initial: u.displayName,
      action: "Save",
      submit: async (displayName) => {
        if (displayName === u.displayName) return;
        await instanceClient.renameUser({ userId: u.id, displayName });
        await queryClient.invalidateQueries({ queryKey: ["instance-users"] });
      },
    });
  };
  // Clearing only: an admin takes down a slur, and nobody needs an admin
  // authoring someone's self-description. The confirm quotes the text
  // because this page deliberately doesn't list bios — an operational
  // list is not the place to read everyone's — so this is where an admin
  // sees what they are removing. No undo and no record (STOOP-121).
  const clearProfile = async (
    u: InstanceUser,
    field: "pronouns" | "bio",
    value: string,
  ) => {
    const ok = await confirm({
      title: `Clear ${u.displayName || `@${u.username}`}'s ${field}?`,
      body: `“${value}” will be removed. They can set it again from their profile page.`,
      action: "Clear",
      danger: true,
    });
    if (!ok) return;
    act(u, () =>
      instanceClient.clearUserProfile({
        userId: u.id,
        pronouns: field === "pronouns",
        bio: field === "bio",
      }),
    );
  };
  const [addingTo, setAddingTo] = useState<InstanceUser | null>(null);
  const toggleFrozen = (u: InstanceUser) =>
    act(u, () =>
      instanceClient.setUsernameFrozen({
        userId: u.id,
        frozen: !u.usernameFrozen,
      }),
    );
  const toggleActive = async (u: InstanceUser) => {
    const deactivating = !u.deactivatedAt;
    if (deactivating) {
      setFailed(null);
      // A bot made no bots: nothing to wait for.
      const theirs = isBot(u.kind) ? [] : await botsOf(u);
      if (!theirs) return;
      const ok = isBot(u.kind)
        ? await confirmDeactivateBot(u.displayName || u.username)
        : await confirm({
            title: `Deactivate @${u.username}?`,
            body: "They'll be signed out everywhere and can't log in until reactivated.",
            ...(theirs.length > 0 && {
              list: {
                lead: "These bots they created stop until then:",
                items: theirs,
              },
            }),
            action: "Deactivate",
            danger: true,
          });
      if (!ok) return;
    }
    act(u, () =>
      instanceClient.setUserActive({ userId: u.id, active: !deactivating }),
    );
  };

  // A deleted account never comes back; all an admin can do is free its
  // username. A deactivated person can be reactivated, or renamed to free
  // their username; everything else waits until they are back. A
  // deactivated bot never comes back, so it offers nothing. A bot has no password to reset, no username to freeze and is
  // never a server admin, and its spaces, tokens and webhooks are managed
  // under Integrations; the server refuses those actions for a bot too.
  const actionsFor = (u: InstanceUser): MenuItem[] => {
    const outranked =
      rank(u) >= myRank
        ? {
            disabled: true,
            title: u.owner
              ? "Only the server owner changes their own profile"
              : "Only the server owner can change another admin's profile",
          }
        : {};
    if (u.deletedAt) {
      return [
        {
          label: "Change username",
          onSelect: () => renameDeleted(u),
          title: "Change their @username",
          ...outranked,
        },
      ];
    }
    if (u.deactivatedAt) {
      return isBot(u.kind)
        ? []
        : [
            { label: "Reactivate", onSelect: () => toggleActive(u) },
            {
              label: "Change username",
              onSelect: () => renameDeactivated(u),
              title: "Change their @username",
              ...outranked,
            },
          ];
    }
    const admin = u.role === InstanceRole.ADMIN;
    const bot = isBot(u.kind);
    const items: MenuItem[] = [];
    // The owner can't be removed as an admin, reset or deactivated by
    // anyone; the items stay, greyed, to say why.
    const ownerOnly = u.owner
      ? { disabled: true, title: "The server owner; only they can hand it on" }
      : {};
    // Confirming wouldn't help with the owner, so they don't say to.
    const ownerOrConfirm = u.owner ? ownerOnly : waits;
    if (bot) {
      items.push({
        label: "Manage integrations",
        onSelect: () =>
          navigate({
            to: "/admin",
            search: { tab: "integrations", bot: u.id },
          }),
        title: "Its tokens, webhooks and spaces",
      });
    } else {
      items.push({
        label: "Add to space",
        onSelect: () => setAddingTo(u),
        title: "Put them in one of your spaces, no invite needed",
      });
    }
    if (!bot) {
      items.push({
        label: admin ? "Remove admin" : "Make admin",
        onSelect: () => toggleRole(u),
        ...ownerOrConfirm,
      });
    }
    if (iOwn && admin && !bot) {
      items.push({
        label: "Make owner",
        onSelect: () => makeOwner(u),
        title: "Hand them the server; you stay an admin",
        ...waits,
      });
    }
    items.push(
      {
        label: "Change username",
        onSelect: () => renameHandle(u),
        title: "Change their @username",
        ...outranked,
      },
      {
        label: "Change display name",
        onSelect: () => renameDisplay(u),
        ...outranked,
      },
    );
    if (u.pronouns) {
      items.push({
        label: "Clear pronouns",
        onSelect: () => clearProfile(u, "pronouns", u.pronouns),
        title: "Remove their pronouns",
        ...outranked,
      });
    }
    if (u.bio) {
      items.push({
        label: "Clear bio",
        onSelect: () => clearProfile(u, "bio", u.bio),
        title: "Remove their bio",
        ...outranked,
      });
    }
    if (!admin && !bot) {
      items.push({
        label: u.usernameFrozen ? "Unfreeze username" : "Freeze username",
        onSelect: () => toggleFrozen(u),
        title: "Lock or unlock their @username against renames",
      });
    }
    if (!bot) {
      items.push({
        label: "Reset password",
        onSelect: () => resetPassword(u),
        title: "Set a temporary password and sign them out everywhere",
        ...ownerOrConfirm,
      });
    }
    items.push({
      label: "Deactivate",
      onSelect: () => toggleActive(u),
      danger: true,
      ...ownerOnly,
    });
    return items;
  };

  return {
    actionsFor,
    failed,
    tempPassword,
    clearTempPassword: () => setTempPassword(null),
    addingTo,
    doneAdding: () => setAddingTo(null),
  };
}

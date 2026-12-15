import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useMemo, useRef } from "react";
import { useInstanceUsers } from "../../api/queries";
import { AddToSpaceModal } from "../../components/AddToSpaceModal";
import { BotMark } from "../../components/BotMark";
import { DataTable, type TableColumn } from "../../components/DataTable";
import { DotsMenu } from "../../components/DotsMenu";
import { isBot } from "../../core/identity";
import { lastActivePhrase } from "../../core/lastActive";
import { InstanceRole } from "../../gen/stoop/auth/v1/auth_pb";
import type { InstanceUser } from "../../gen/stoop/instance/v1/user_pb";
import { useConnectionStore } from "../../stores/connection";
import { notice } from "../../stores/dialogs";
import { TempPasswordModal } from "./TempPasswordModal";
import { UserTokens } from "./UserTokens";
import { useAccountActions } from "./useAccountActions";

// Owner, admins, members: sorted by rank, not by the word.
const rank = (u: InstanceUser) =>
  u.owner ? 2 : u.role === InstanceRole.ADMIN ? 1 : 0;

const isDeleted = (u: InstanceUser) => !!u.deletedAt;

// Bots and deleted accounts have no last use to show.
const noLastActive = (user: InstanceUser) =>
  isBot(user.kind) || isDeleted(user);

export function UsersSection({ meId }: { meId: string }) {
  const { data: users } = useInstanceUsers(true);
  const actions = useAccountActions(users, meId);
  // The hook rebuilds actionsFor every render; the columns reach it
  // through a ref so they can stay stable.
  const actionsFor = useRef(actions.actionsFor);
  actionsFor.current = actions.actionsFor;

  const columns = useMemo<TableColumn<InstanceUser>[]>(
    () => [
      {
        id: "account",
        header: "Account",
        accessorFn: (u) => u.displayName || u.username,
        cell: ({ row: { original: u } }) => (
          <AccountCell user={u} self={u.id === meId} />
        ),
      },
      {
        id: "email",
        header: "Email",
        accessorFn: (u) => u.email,
        meta: { width: "20%" },
        cell: ({ row: { original: u } }) => u.email,
      },
      {
        id: "role",
        header: "Role",
        accessorFn: (u) => -rank(u),
        meta: { width: "12%" },
        cell: ({ row: { original: u } }) =>
          u.owner ? (
            <span className="badge" title="Owns this server">
              owner
            </span>
          ) : u.role === InstanceRole.ADMIN ? (
            <span className="badge">admin</span>
          ) : (
            "Member"
          ),
      },
      {
        id: "tokens",
        header: "Tokens",
        accessorFn: (u) => u.personalTokenCount,
        meta: { width: "12%" },
        cell: ({ row: { original: u } }) =>
          isBot(u.kind) ? (
            <span title="Under Integrations">—</span>
          ) : u.personalTokenCount > 0 ? (
            `${u.personalTokenCount} token${u.personalTokenCount === 1 ? "" : "s"}`
          ) : (
            "None"
          ),
      },
      {
        id: "lastActive",
        header: "Last active",
        // Negated, as Role is, so the first click puts the most recent at
        // the top and never-active at the bottom. By the stamp alone:
        // someone online now was stamped within the minute.
        accessorFn: (user) =>
          !noLastActive(user) && user.lastActiveAt
            ? -timestampDate(user.lastActiveAt).getTime()
            : 0,
        meta: { width: "14%" },
        cell: ({ row: { original: user } }) => <LastActiveCell user={user} />,
      },
      {
        id: "joined",
        header: "Joined",
        accessorFn: (u) =>
          u.createdAt ? timestampDate(u.createdAt).getTime() : 0,
        meta: { width: "14%" },
        cell: ({ row: { original: u } }) =>
          u.createdAt && timestampDate(u.createdAt).toLocaleDateString(),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { width: 64, actions: true },
        cell: ({ row: { original: u } }) => {
          // A deactivated bot has nothing left to do to it.
          const items = u.id === meId ? [] : actionsFor.current(u);
          return (
            items.length > 0 && (
              <DotsMenu label={`Actions for @${u.username}`} items={items} />
            )
          );
        },
      },
    ],
    [meId],
  );

  return (
    <section className="card accounts-section">
      <h3>Accounts</h3>
      <DataTable
        rows={users}
        columns={columns}
        rowId={(u) => u.id}
        search={{
          placeholder: "Filter by name or @username",
          label: "Filter accounts",
          text: (u) => `${u.displayName} @${u.username} ${u.email}`,
        }}
        noun={["account", "accounts"]}
        empty="No accounts yet."
        rowInactive={(u) => !!u.deactivatedAt}
        hidden={{ label: "Show deleted", when: isDeleted }}
        rowError={(u) =>
          actions.failed && actions.failed.userId === u.id
            ? actions.failed.text
            : null
        }
        rowProps={(u) => ({ "data-kind": isBot(u.kind) ? "bot" : "person" })}
        detail={{
          canExpand: (u) => !isBot(u.kind) && u.personalTokenCount > 0,
          label: (u) => `Tokens of @${u.username}`,
          render: (u) => <UserTokens user={u} />,
        }}
      />
      {actions.tempPassword && (
        <TempPasswordModal
          username={actions.tempPassword.username}
          password={actions.tempPassword.password}
          onClose={actions.clearTempPassword}
        />
      )}
      {actions.addingTo && (
        <AddToSpaceModal
          user={actions.addingTo}
          onClose={actions.doneAdding}
          onAdded={(spaceName) => {
            const who =
              actions.addingTo?.displayName || `@${actions.addingTo?.username}`;
            actions.doneAdding();
            notice({ title: `Added ${who} to ${spaceName}.` });
          }}
        />
      )}
    </section>
  );
}

function AccountCell({ user: u, self }: { user: InstanceUser; self: boolean }) {
  return (
    <>
      <strong>
        {u.displayName || u.username}
        <BotMark kind={u.kind} />
        {self && <span className="badge">you</span>}
        {u.deletedAt ? (
          <span className="badge">deleted</span>
        ) : (
          u.deactivatedAt && <span className="badge">deactivated</span>
        )}
        {u.usernameFrozen && <span className="badge">name frozen</span>}
      </strong>
      <span className="dt-subline muted small">
        @{u.username}
        {isBot(u.kind) && <> · bot</>}
        {u.pronouns && <> · {u.pronouns}</>}
      </span>
    </>
  );
}

// "Online" as far as the admin's own socket knows (the people they share
// a space with); otherwise the stamp.
function LastActiveCell({ user }: { user: InstanceUser }) {
  const online = useConnectionStore((state) => state.online.has(user.id));
  if (noLastActive(user)) return "—";
  if (online) return "Online";
  if (!user.lastActiveAt) return <span className="muted">Never</span>;
  const phrase = lastActivePhrase(timestampDate(user.lastActiveAt));
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

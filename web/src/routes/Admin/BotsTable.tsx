import { useNavigate } from "@tanstack/react-router";
import { useMemo, useRef } from "react";
import { botState } from "../../api/integrations";
import {
  DataTable,
  PersonCell,
  type TableColumn,
} from "../../components/DataTable";
import { DotsMenu } from "../../components/DotsMenu";
import { IdentityKind } from "../../gen/stoop/access/v1/access_pb";
import type { Bot } from "../../gen/stoop/integrations/v1/bot_pb";
import { BotStateCell } from "./BotStateCell";

const isDeactivated = (b: Bot) => !!b.deactivatedAt;

// Every bot on the server: who created it, where it is and whether it
// runs. A row opens the bot's own page, where its tokens and webhooks
// are; deactivated bots wait behind the toolbar's switch.
export function BotsTable({
  bots,
  spaceName,
  failed,
  onEdit,
  onDeactivate,
}: {
  bots: Bot[] | undefined;
  spaceName: (id: string) => string | undefined;
  failed: { id: string; text: string } | null;
  onEdit: (bot: Bot) => void;
  onDeactivate: (bot: Bot) => void;
}) {
  const navigate = useNavigate();
  const open = (b: Bot) =>
    navigate({ to: "/admin", search: { tab: "integrations", bot: b.id } });
  const view = { spaceName, onEdit, onDeactivate, open };
  const latest = useRef(view);
  latest.current = view;

  const columns = useMemo<TableColumn<Bot>[]>(
    () => [
      {
        id: "bot",
        header: "Bot",
        accessorFn: (b) => b.displayName || b.username,
        cell: ({ row: { original: b } }) => (
          <PersonCell
            name={b.displayName}
            username={b.username}
            avatarFileId={b.avatarFileId}
            kind={IdentityKind.BOT}
          />
        ),
      },
      {
        id: "creator",
        header: "Created by",
        enableSorting: false,
        meta: { width: "15%" },
        cell: ({ row: { original: b } }) =>
          b.creator ? (
            <>
              {b.creator.displayName || b.creator.username}
              <span className="dt-subline small">@{b.creator.username}</span>
            </>
          ) : (
            "Unknown"
          ),
      },
      {
        id: "spaces",
        header: "Spaces",
        enableSorting: false,
        meta: { width: "15%" },
        cell: ({ row: { original: b } }) =>
          b.spaceIds.length === 0
            ? "None yet"
            : b.spaceIds
                .map((id) => latest.current.spaceName(id) ?? "a space")
                .join(", "),
      },
      {
        id: "state",
        header: "State",
        enableSorting: false,
        meta: { width: "25%" },
        cell: ({ row: { original: b } }) => <BotStateCell bot={b} />,
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { width: 120, actions: true },
        cell: ({ row: { original: b } }) => {
          if (botState(b) === "deactivated") return null;
          const v = latest.current;
          return (
            <>
              <button type="button" className="chip" onClick={() => v.open(b)}>
                Open
              </button>
              <DotsMenu
                label={`Actions for @${b.username}`}
                items={[
                  { label: "Edit", onSelect: () => v.onEdit(b) },
                  {
                    label: "Deactivate",
                    danger: true,
                    onSelect: () => v.onDeactivate(b),
                  },
                ]}
              />
            </>
          );
        },
      },
    ],
    [],
  );

  return (
    <DataTable
      rows={bots}
      columns={columns}
      rowId={(b) => b.id}
      search={{
        placeholder: "Filter by name or @username",
        label: "Filter bots",
        text: (b) => `${b.displayName} @${b.username}`,
      }}
      noun={["bot", "bots"]}
      empty="No bots yet."
      hidden={{ label: "Show deactivated", when: isDeactivated }}
      rowInactive={isDeactivated}
      rowError={(b) => (failed && failed.id === b.id ? failed.text : null)}
      rowProps={(b) => ({ "data-bot": b.username })}
    />
  );
}

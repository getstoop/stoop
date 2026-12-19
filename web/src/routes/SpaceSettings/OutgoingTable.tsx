import type { ReactNode } from "react";
import { useMemo, useRef } from "react";
import { hostOf, sendsText } from "../../api/integrations";
import { useRecentSignIn } from "../../api/recentSignIn";
import { confirmFirst } from "../../components/confirmFirst";
import {
  DataTable,
  StateCell,
  type TableColumn,
} from "../../components/DataTable";
import { DotsMenu } from "../../components/DotsMenu";
import { DeliveryLog } from "../../components/Integrations/DeliveryLog";
import type { Secret } from "../../components/Integrations/SecretModal";
import { useOutgoingActions } from "../../components/Integrations/useOutgoingActions";
import type { Member } from "../../gen/stoop/chat/v1/member_pb";
import type { OutgoingWebhook } from "../../gen/stoop/integrations/v1/webhook_pb";

// Where this space's events go, and who set each up. An instance admin
// gets the controls and, under each row, its delivery log. Changing a
// webhook or its secret needs a recent sign-in: while the section's
// banner asks for one, those controls wait for it.
export function OutgoingTable({
  hooks,
  members,
  channelLabel,
  manage,
  onEdit,
  onSecret,
}: {
  hooks: OutgoingWebhook[] | undefined;
  // The space's members, for the handle of a mention trigger's bot.
  members: Member[] | undefined;
  channelLabel: (id: string) => ReactNode;
  manage: boolean;
  onEdit: (hook: OutgoingWebhook) => void;
  onSecret: (secret: Secret) => void;
}) {
  const actions = useOutgoingActions(onSecret);
  const recent = useRecentSignIn();
  const view = { members, channelLabel, actions, onEdit };
  const latest = useRef(view);
  latest.current = view;

  const columns = useMemo<TableColumn<OutgoingWebhook>[]>(() => {
    const cols: TableColumn<OutgoingWebhook>[] = [
      {
        id: "webhook",
        header: "Webhook",
        accessorFn: (h) => h.name,
        meta: { width: "28%" },
        cell: ({ row: { original: h } }) => (
          <>
            <strong>{h.name}</strong>
            <span className="dt-truncate muted small" title={h.url}>
              {manage ? h.url : hostOf(h.url)}
            </span>
          </>
        ),
      },
      {
        id: "sends",
        header: "Sends",
        enableSorting: false,
        cell: ({ row: { original: h } }) => (
          <>
            {sendsText(
              h,
              (userId) =>
                latest.current.members?.find((m) => m.userId === userId)
                  ?.username,
            )}
            <span className="dt-subline small">
              from{" "}
              {h.channelId
                ? latest.current.channelLabel(h.channelId)
                : "every channel"}
            </span>
          </>
        ),
      },
      {
        id: "creator",
        header: "Created by",
        enableSorting: false,
        meta: { width: "14%" },
        cell: ({ row: { original: h } }) =>
          h.creator ? h.creator.displayName || h.creator.username : "Unknown",
      },
      {
        id: "state",
        header: "State",
        accessorFn: (h) => (h.enabled ? 0 : 1),
        meta: { width: "16%" },
        cell: ({ row: { original: h } }) => (
          <StateCell
            on={h.enabled}
            note={`${h.sequence.toString()} sent`}
            reason={h.disabledReason}
          />
        ),
      },
    ];
    if (manage) {
      cols.push({
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { width: 190, actions: true },
        cell: ({ row: { original: hook } }) => {
          const { actions: act, onEdit: edit } = latest.current;
          const waits = confirmFirst(recent);
          return (
            <>
              <button
                type="button"
                className="chip"
                onClick={() => act.test(hook)}
              >
                Test
              </button>
              <button
                type="button"
                className="chip"
                disabled={waits.disabled}
                onClick={() => act.toggle(hook)}
              >
                {hook.enabled ? "Turn off" : "Turn on"}
              </button>
              <DotsMenu
                label={`Actions for ${hook.name}`}
                items={[
                  { label: "Edit", onSelect: () => edit(hook), ...waits },
                  {
                    label: "Rotate secret",
                    onSelect: () => act.rotate(hook),
                    ...waits,
                  },
                  {
                    label: "Delete",
                    danger: true,
                    onSelect: () => act.remove(hook),
                  },
                ]}
              />
            </>
          );
        },
      });
    }
    return cols;
  }, [manage, recent]);

  return (
    <DataTable
      rows={hooks}
      columns={columns}
      rowId={(h) => h.id}
      noun={["webhook", "webhooks"]}
      empty="Nothing is sent out of this space."
      rowInactive={(h) => !h.enabled}
      rowError={(h) =>
        actions.failed && actions.failed.id === h.id
          ? actions.failed.text
          : null
      }
      rowProps={(h) => ({ "data-outgoing": h.name })}
      detail={
        manage
          ? {
              canExpand: () => true,
              label: (h) => `Delivery log for ${h.name}`,
              render: (h) => <DeliveryLog webhookId={h.id} />,
              expanded: actions.openLogs,
              onExpandedChange: actions.setOpenLogs,
            }
          : undefined
      }
    />
  );
}

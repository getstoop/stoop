import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { ReactNode } from "react";
import { useMemo, useRef } from "react";
import {
  canNotifyEntireChannel,
  canPostAnnouncements,
  hookCanText,
  hookNotPosting,
} from "../../api/integrations";
import { lastUsedText } from "../../api/tokenOptions";
import { Avatar } from "../../components/Avatar";
import {
  DataTable,
  StateCell,
  type TableColumn,
} from "../../components/DataTable";
import { DotsMenu } from "../../components/DotsMenu";
import type { Secret } from "../../components/Integrations/SecretModal";
import { useIncomingActions } from "../../components/Integrations/useIncomingActions";
import { Switch } from "../../components/Switch";
import { IdentityKind } from "../../gen/stoop/access/v1/access_pb";
import {
  type Channel,
  ChannelPostPolicy,
} from "../../gen/stoop/chat/v1/channel_pb";
import type { Member } from "../../gen/stoop/chat/v1/member_pb";
import type { IncomingWebhook } from "../../gen/stoop/integrations/v1/webhook_pb";

const isAnnouncement = (channel: Channel | undefined) =>
  channel?.postPolicy === ChannelPostPolicy.ADMINS;

// What posts into this space: a row per webhook, with the bot it posts
// as under its name and who made it. A webhook into an announcement
// channel gets a second switch, for posting there, and reads as not
// posting while that is off.
export function IncomingTable({
  hooks,
  members,
  channelOf,
  channelName,
  channelLabel,
  manage,
  onSecret,
}: {
  hooks: IncomingWebhook[] | undefined;
  members: Member[] | undefined;
  channelOf: (id: string) => Channel | undefined;
  channelName: (id: string) => string;
  channelLabel: (id: string) => ReactNode;
  manage: boolean;
  onSecret: (secret: Secret) => void;
}) {
  const actions = useIncomingActions(onSecret);
  const view = { members, channelOf, channelName, channelLabel, actions };
  const latest = useRef(view);
  latest.current = view;
  // The announcement switch has a column only where a hook needs one.
  const announcing =
    manage && !!hooks?.some((h) => isAnnouncement(channelOf(h.channelId)));

  const columns = useMemo<TableColumn<IncomingWebhook>[]>(() => {
    const cols: TableColumn<IncomingWebhook>[] = [
      {
        id: "webhook",
        header: "Webhook",
        accessorFn: (h) => h.name,
        cell: ({ row: { original: h } }) => (
          <HookCell
            hook={h}
            bot={latest.current.members?.find((m) => m.userId === h.botUserId)}
          />
        ),
      },
      {
        id: "channel",
        header: "Channel",
        accessorFn: (h) => latest.current.channelName(h.channelId),
        meta: { width: "15%" },
        cell: ({ row: { original: h } }) =>
          latest.current.channelLabel(h.channelId),
      },
      {
        id: "notify",
        header: "Notify all",
        enableSorting: false,
        meta: manage ? { width: 96, align: "center" } : { width: "18%" },
        cell: ({ row: { original: h } }) =>
          manage ? (
            <Switch
              name={`notify-${h.id}`}
              checked={canNotifyEntireChannel(h)}
              disabled={!h.enabled}
              onChange={(e) =>
                latest.current.actions.setNotify(h, e.target.checked)
              }
              aria-label={`${h.name} may use @channel and @here`}
            />
          ) : (
            hookCanText(h)
          ),
      },
    ];
    if (announcing) {
      cols.push({
        id: "announce",
        header: "Announcements",
        enableSorting: false,
        meta: { width: 120, align: "center" },
        cell: ({ row: { original: h } }) => {
          const channel = latest.current.channelOf(h.channelId);
          if (!isAnnouncement(channel)) return null;
          return (
            <Switch
              name={`announce-${h.id}`}
              checked={canPostAnnouncements(h)}
              disabled={!h.enabled}
              onChange={(e) =>
                latest.current.actions.setAnnounce(h, e.target.checked)
              }
              aria-label={`${h.name} may post in #${channel?.name ?? "this channel"}`}
            />
          );
        },
      });
    }
    cols.push(
      {
        id: "state",
        header: "State",
        accessorFn: (h) => (h.enabled ? 0 : 1),
        meta: { width: "12%" },
        cell: ({ row: { original: h } }) =>
          hookNotPosting(h, latest.current.channelOf(h.channelId)) ? (
            <>
              <span className="dt-state off">Not posting</span>
              <span className="dt-subline dt-state-reason">
                It may not post in an announcement channel
              </span>
            </>
          ) : (
            <StateCell on={h.enabled} reason={h.disabledReason} />
          ),
      },
      {
        id: "creator",
        header: "Created by",
        enableSorting: false,
        meta: { width: "10%" },
        cell: ({ row: { original: h } }) =>
          h.creator ? h.creator.displayName || h.creator.username : "Unknown",
      },
      {
        id: "used",
        header: "Last used",
        accessorFn: (h) =>
          h.lastUsedAt ? timestampDate(h.lastUsedAt).getTime() : 0,
        meta: { width: "9%" },
        cell: ({ row: { original: h } }) =>
          lastUsedText(h.lastUsedAt && timestampDate(h.lastUsedAt)),
      },
    );
    if (manage) {
      cols.push({
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { width: 130, actions: true },
        cell: ({ row: { original: h } }) => {
          const a = latest.current.actions;
          return (
            <>
              <button
                type="button"
                className="chip"
                onClick={() => a.toggle(h)}
              >
                {h.enabled ? "Turn off" : "Turn on"}
              </button>
              <DotsMenu
                label={`Actions for ${h.name}`}
                items={[
                  { label: "Rename", onSelect: () => a.rename(h) },
                  { label: "Rotate URL", onSelect: () => a.rotate(h) },
                  {
                    label: "Delete",
                    danger: true,
                    onSelect: () => a.remove(h),
                  },
                ]}
              />
            </>
          );
        },
      });
    }
    return cols;
  }, [manage, announcing]);

  return (
    <DataTable
      rows={hooks}
      columns={columns}
      rowId={(h) => h.id}
      noun={["webhook", "webhooks"]}
      empty="Nothing posts into this space yet."
      rowInactive={(h) => !h.enabled}
      rowError={(h) =>
        actions.failed && actions.failed.id === h.id
          ? actions.failed.text
          : null
      }
      rowProps={(h) => ({ "data-hook": h.name })}
    />
  );
}

function HookCell({ hook, bot }: { hook: IncomingWebhook; bot?: Member }) {
  const standing = bot ? null : "not in this space";
  return (
    <div className="dt-person">
      <Avatar
        name={bot?.displayName || bot?.username || hook.name}
        fileId={bot?.avatarFileId}
        kind={IdentityKind.BOT}
        size="small"
      />
      <div>
        <strong>{hook.name}</strong>
        <span className="muted small">
          as @{bot?.username ?? "bot"}
          {standing && <> · {standing}</>}
          {hook.hint && <> · …{hook.hint}</>}
        </span>
      </div>
    </div>
  );
}

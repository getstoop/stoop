import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Link } from "@tanstack/react-router";
import { botState } from "../../../api/integrations";
import { Avatar } from "../../../components/Avatar";
import { DotsMenu } from "../../../components/DotsMenu";
import { StatusLine } from "../../../components/StatusLine";
import { IdentityKind } from "../../../gen/stoop/access/v1/access_pb";
import type { Bot } from "../../../gen/stoop/integrations/v1/bot_pb";

// The top of a bot's page: who it is, who made it and when, whether it
// runs, and what can be done to it as a whole. A deactivated bot offers
// nothing: it can't come back.
export function BotHeader({
  bot,
  onEdit,
  onAddToSpace,
  onDeactivate,
}: {
  bot: Bot;
  onEdit: () => void;
  onAddToSpace: () => void;
  onDeactivate: () => void;
}) {
  const state = botState(bot);
  const name = bot.displayName || bot.username;
  const creator = bot.creator?.displayName || bot.creator?.username;
  const created = bot.createdAt
    ? timestampDate(bot.createdAt).toLocaleDateString(undefined, {
        dateStyle: "long",
      })
    : "";
  return (
    <header className="settings-head bot-page-head">
      <Link to="/admin" search={{ tab: "integrations" }} className="chip">
        Back to Integrations
      </Link>
      <div className="bot-page-identity">
        <Avatar
          name={name}
          fileId={bot.avatarFileId}
          kind={IdentityKind.BOT}
          size="medium"
        />
        <div className="bot-page-names">
          <h1 className="settings-title">{name}</h1>
          <span className="muted small">
            @{bot.username}
            {creator && (
              <>
                {" "}
                · Created by {creator}
                {created && <> on {created}</>}
              </>
            )}
          </span>
        </div>
        {state === "active" && <StatusLine tone="ok">Active</StatusLine>}
        {state === "stopped" && (
          <StatusLine tone="warn">
            Stopped
            <span className="muted"> · This bot's owner is deactivated</span>
          </StatusLine>
        )}
        {state === "deactivated" && (
          <StatusLine tone="muted">Deactivated</StatusLine>
        )}
        {state !== "deactivated" && (
          <>
            <button type="button" className="chip" onClick={onEdit}>
              Edit
            </button>
            <button type="button" className="chip" onClick={onAddToSpace}>
              Add to another space
            </button>
            <DotsMenu
              label={`Actions for @${bot.username}`}
              items={[
                { label: "Deactivate", danger: true, onSelect: onDeactivate },
              ]}
            />
          </>
        )}
      </div>
    </header>
  );
}

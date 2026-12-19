import { timestampDate } from "@bufbuild/protobuf/wkt";
import { MENTION_EVENT, sendsText } from "../../../api/integrations";
import { useWaitingToConfirm } from "../../../api/recentSignIn";
import { lastUsedText } from "../../../api/tokenOptions";
import { StateCell } from "../../../components/DataTable";
import { DotsMenu } from "../../../components/DotsMenu";
import { SpaceIcon } from "../../../components/SpaceIcon";
import { botMayText } from "../../../core/botPermissions";
import type { MessageAuthor } from "../../../gen/stoop/chat/v1/message_pb";
import type { Space } from "../../../gen/stoop/chat/v1/space_pb";
import type { Bot, BotToken } from "../../../gen/stoop/integrations/v1/bot_pb";
import type { OutgoingWebhook } from "../../../gen/stoop/integrations/v1/webhook_pb";

const madeBy = (person: MessageAuthor | undefined) =>
  person ? person.displayName || person.username : "Unknown";

// One space a bot is in, on its page: the tokens that work there and the
// outgoing webhooks its mention sets off there. Tokens are revoked here;
// webhooks change from the space's own settings. A new token needs a
// recent sign-in: while the page's banner asks for one, it waits.
export function SpaceBlock({
  bot,
  space,
  tokens,
  outgoing,
  live,
  onNewToken,
  onRevoke,
  onRemove,
}: {
  bot: Bot;
  space: Pick<Space, "id" | "name" | "iconFileId">;
  tokens: BotToken[];
  outgoing: OutgoingWebhook[];
  // False for a deactivated bot: nothing here can change.
  live: boolean;
  onNewToken: () => void;
  onRevoke: (token: BotToken) => void;
  onRemove: () => void;
}) {
  const waiting = useWaitingToConfirm();
  const mentions = outgoing.filter(
    (h) => h.eventTypes.includes(MENTION_EVENT) && h.mentionUserId === bot.id,
  );
  const botName = bot.displayName || bot.username;
  const empty = tokens.length === 0 && mentions.length === 0;

  return (
    <section className="card bot-page-block" data-section={`space-${space.id}`}>
      <div className="integrations-head">
        <h3 className="bot-page-space">
          <span className="user-profile-space-icon" aria-hidden="true">
            <SpaceIcon name={space.name} fileId={space.iconFileId} />
          </span>
          {space.name}
        </h3>
        {live && (
          <div className="bot-page-space-actions">
            <button
              type="button"
              className="chip"
              disabled={waiting}
              onClick={onNewToken}
            >
              New token
            </button>
            <DotsMenu
              label={`Actions for ${space.name}`}
              items={[
                {
                  label: `Remove from ${space.name}`,
                  danger: true,
                  onSelect: onRemove,
                },
              ]}
            />
          </div>
        )}
      </div>
      {empty && (
        <p className="muted">
          No tokens or webhooks for {space.name} yet. {botName} can't do
          anything here until it has a token.
        </p>
      )}
      {tokens.length > 0 && (
        <>
          <h4 className="eyebrow">Tokens</h4>
          <div className="dt-wrap">
            <div className="dt-box">
              <table className="dt">
                <colgroup>
                  <col style={{ width: "24%" }} />
                  <col />
                  <col style={{ width: "14%" }} />
                  <col style={{ width: "14%" }} />
                  <col style={{ width: 100 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">It may</th>
                    <th scope="col">Made by</th>
                    <th scope="col">Last used</th>
                    <th scope="col" className="dt-actions">
                      <span className="dt-sr">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {tokens.map((t) => (
                    <tr key={t.id} className="dt-row" data-token={t.name}>
                      <td className="dt-primary">
                        <strong>{t.name}</strong>
                        <span className="dt-subline small">…{t.hint}</span>
                      </td>
                      <td data-label="It may">{botMayText(t.permissions)}</td>
                      <td data-label="Made by">{madeBy(t.creator)}</td>
                      <td data-label="Last used">
                        {lastUsedText(
                          t.lastUsedAt && timestampDate(t.lastUsedAt),
                        )}
                      </td>
                      <td className="dt-actions">
                        {live && (
                          <button
                            type="button"
                            className="chip danger"
                            onClick={() => onRevoke(t)}
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
      {mentions.length > 0 && (
        <>
          <h4 className="eyebrow">When it is mentioned</h4>
          <div className="dt-wrap">
            <div className="dt-box">
              <table className="dt">
                <colgroup>
                  <col style={{ width: "24%" }} />
                  <col />
                  <col style={{ width: "14%" }} />
                  <col style={{ width: "14%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Outgoing webhook</th>
                    <th scope="col">Sends</th>
                    <th scope="col">Made by</th>
                    <th scope="col">State</th>
                  </tr>
                </thead>
                <tbody>
                  {mentions.map((h) => (
                    <tr key={h.id} className="dt-row" data-outgoing={h.name}>
                      <td className="dt-primary">
                        <strong>{h.name}</strong>
                        <span className="dt-truncate muted small" title={h.url}>
                          {h.url}
                        </span>
                      </td>
                      <td data-label="Sends">
                        {sendsText(h, (id) =>
                          id === bot.id ? bot.username : undefined,
                        )}
                      </td>
                      <td data-label="Made by">{madeBy(h.creator)}</td>
                      <td data-label="State">
                        <StateCell on={h.enabled} reason={h.disabledReason} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

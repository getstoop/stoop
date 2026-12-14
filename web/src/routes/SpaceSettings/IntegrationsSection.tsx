import { useState } from "react";
import { channelNameText, isAnnouncement } from "../../api/channels";
import { webhookBotChoices } from "../../api/integrations";
import {
  useBots,
  useChannels,
  useInstanceStatus,
  useMembers,
  useMyPermissions,
  useWebhooks,
} from "../../api/queries";
import { ChannelGlyph } from "../../components/ChannelGlyph";
import { ChannelName } from "../../components/ChannelName";
import { NewIncomingModal } from "../../components/Integrations/NewIncomingModal";
import { OutgoingHookModal } from "../../components/Integrations/OutgoingHookModal";
import {
  type Secret,
  SecretModal,
} from "../../components/Integrations/SecretModal";
import { Permission } from "../../gen/stoop/access/v1/access_pb";
import type { Space } from "../../gen/stoop/chat/v1/space_pb";
import type { OutgoingWebhook } from "../../gen/stoop/integrations/v1/webhook_pb";
import { IncomingTable } from "./IncomingTable";
import { OutgoingTable } from "./OutgoingTable";

// Space settings → Integrations: what posts into this space, a row per
// webhook, and where the space's events go. Every member
// reads it; instance admins change it (docs/architecture/integrations.md).
export function IntegrationsSection({ space }: { space: Space }) {
  const { data: hooks } = useWebhooks(space.id);
  const { data: members } = useMembers(space.id);
  const { data: channels } = useChannels(space.id);
  const { data: status } = useInstanceStatus();
  const { data: mine } = useMyPermissions();
  const manage = !!mine?.includes(Permission.INSTANCE_INTEGRATIONS_MANAGE);
  // Whether each bot runs, for the bots a new webhook may post as.
  const { data: bots } = useBots(manage);
  const [newIncoming, setNewIncoming] = useState(false);
  const [outgoing, setOutgoing] = useState<{
    existing?: OutgoingWebhook;
  } | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);

  const channelOf = (id: string) => channels?.find((c) => c.id === id);
  const channelName = (id: string) => {
    const channel = channels?.find((c) => c.id === id);
    return channel ? channelNameText(channel) : "a channel";
  };
  const channelLabel = (id: string) => {
    const channel = channels?.find((c) => c.id === id);
    if (!channel) return "a channel";
    // An announcement channel says so: its webhooks need the option.
    if (isAnnouncement(channel)) {
      return (
        <span className="channel-name-text hook-channel">
          <ChannelGlyph channel={channel} />
          {channel.name}
        </span>
      );
    }
    return <ChannelName channel={channel} />;
  };
  const available = status?.webhooksAvailable ?? true;

  return (
    <>
      <section className="card" data-section="incoming">
        <div className="integrations-head">
          <h3>Post into this space</h3>
          {manage && available && status?.webhooksIncoming && (
            <button
              type="button"
              className="chip"
              onClick={() => setNewIncoming(true)}
            >
              New incoming webhook
            </button>
          )}
        </div>
        <p className="hint">
          Tools with a webhook URL field, and anything that can curl, post here
          as a bot. Each URL posts into one channel and can do nothing else.
          {!manage &&
            " Only server admins can change these; a space admin can remove a bot from the space."}
        </p>
        {!available && (
          <p className="hint">Webhooks are turned off on this server.</p>
        )}
        {available && status && !status.webhooksIncoming && (
          <p className="hint">
            Incoming webhooks are turned off on this server.
          </p>
        )}
        <IncomingTable
          hooks={hooks?.incoming}
          members={members}
          channelOf={channelOf}
          channelName={channelName}
          channelLabel={channelLabel}
          manage={manage}
          onSecret={setSecret}
        />
      </section>

      <section className="card" data-section="outgoing">
        <div className="integrations-head">
          <h3>Send events out</h3>
          {manage && available && status?.webhooksOutgoing && (
            <button
              type="button"
              className="chip"
              onClick={() => setOutgoing({})}
            >
              New outgoing webhook
            </button>
          )}
        </div>
        <p className="hint">
          Stoop POSTs a signed event to a URL you choose when something happens
          here. Direct messages never leave.
        </p>
        {available && status && !status.webhooksOutgoing && (
          <p className="hint">
            Outgoing webhooks are turned off on this server.
          </p>
        )}
        <OutgoingTable
          hooks={hooks?.outgoing}
          members={members}
          channelLabel={channelLabel}
          manage={manage}
          onEdit={(existing) => setOutgoing({ existing })}
          onSecret={setSecret}
        />
      </section>

      {newIncoming && (
        <NewIncomingModal
          space={space}
          bots={webhookBotChoices(members, bots)}
          onClose={() => setNewIncoming(false)}
          onCreated={(s) => {
            setNewIncoming(false);
            setSecret(s);
          }}
        />
      )}
      {outgoing && (
        <OutgoingHookModal
          space={space}
          existing={outgoing.existing}
          onClose={() => setOutgoing(null)}
          onCreated={(s) => {
            setOutgoing(null);
            setSecret(s);
          }}
        />
      )}
      {secret && (
        <SecretModal secret={secret} onClose={() => setSecret(null)} />
      )}
    </>
  );
}

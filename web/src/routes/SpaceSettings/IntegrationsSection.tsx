import { useState } from "react";
import {
  useChannels,
  useInstanceStatus,
  useMembers,
  useMyPermissions,
  useWebhooks,
} from "../../api/queries";
import { ChannelName } from "../../components/ChannelName";
import { OutgoingHookModal } from "../../components/Integrations/OutgoingHookModal";
import {
  type Secret,
  SecretModal,
} from "../../components/Integrations/SecretModal";
import { Permission } from "../../gen/stoop/access/v1/access_pb";
import type { Space } from "../../gen/stoop/chat/v1/space_pb";
import type { OutgoingWebhook } from "../../gen/stoop/integrations/v1/webhook_pb";
import { OutgoingTable } from "./OutgoingTable";

// Space settings → Integrations: where the space's events go. Every
// member reads it; instance admins change it
// (docs/architecture/integrations.md).
export function IntegrationsSection({ space }: { space: Space }) {
  const { data: hooks } = useWebhooks(space.id);
  const { data: members } = useMembers(space.id);
  const { data: channels } = useChannels(space.id);
  const { data: status } = useInstanceStatus();
  const { data: mine } = useMyPermissions();
  const manage = !!mine?.includes(Permission.INSTANCE_INTEGRATIONS_MANAGE);
  const [outgoing, setOutgoing] = useState<{
    existing?: OutgoingWebhook;
  } | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);

  const channelLabel = (id: string) => {
    const channel = channels?.find((c) => c.id === id);
    return channel ? <ChannelName channel={channel} /> : "a channel";
  };
  const available = status?.webhooksAvailable ?? true;

  return (
    <>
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
        {!available && (
          <p className="hint">Webhooks are turned off on this server.</p>
        )}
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

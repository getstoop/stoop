import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { instanceClient, integrationsClient } from "../../api/clients";
import { errorText } from "../../api/errors";
import {
  useAllSpaces,
  useBots,
  useInstanceStatus,
  useWebhooks,
} from "../../api/queries";
import { EditBotModal } from "../../components/Integrations/EditBotModal";
import { NewBot } from "../../components/Integrations/NewBot";
import { SettingRow } from "../../components/SettingRow";
import { Switch } from "../../components/Switch";
import type { Bot } from "../../gen/stoop/integrations/v1/bot_pb";
import { BotsTable } from "./BotsTable";
import { confirmDeactivateBot } from "./botConfirms";
import { SpaceWebhooksTable } from "./SpaceWebhooksTable";

// Server admin → Integrations: the three switches, every bot with who
// made it and whether it runs, and every webhook on the server grouped by
// space — the one place that answers "what is my server talking to?". A
// bot's tokens and webhooks are on its own page (BotPage).
export function IntegrationsSection() {
  const queryClient = useQueryClient();
  const { data: status } = useInstanceStatus();
  const { data: bots } = useBots(true);
  const { data: hooks } = useWebhooks("", true);
  const { data: spaces } = useAllSpaces(true);
  const [newBot, setNewBot] = useState(false);
  const [editing, setEditing] = useState<Bot | null>(null);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["bots"] });
    await queryClient.invalidateQueries({ queryKey: ["webhooks"] });
    await queryClient.invalidateQueries({ queryKey: ["instance-status"] });
  };
  type Switch =
    | "webhooksIncoming"
    | "webhooksOutgoing"
    | "webhooksAllowPrivateTargets";
  // A refused switch says so on its own row.
  const [refused, setRefused] = useState<{ key: Switch; text: string } | null>(
    null,
  );
  const flip = async (key: Switch, value: boolean) => {
    setRefused(null);
    try {
      await instanceClient.updateSettings({ [key]: value });
      await refresh();
    } catch (err) {
      setRefused({ key, text: errorText(err) });
    }
  };
  const refusal = (key: Switch) =>
    refused?.key === key ? refused.text : undefined;

  const [failed, setFailed] = useState<{ id: string; text: string } | null>(
    null,
  );
  const actOn = async (b: Bot, fn: () => Promise<unknown>) => {
    setFailed(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setFailed({ id: b.id, text: errorText(err) });
    }
  };
  const deactivate = async (b: Bot) => {
    if (await confirmDeactivateBot(b.displayName || b.username))
      actOn(b, () => integrationsClient.deactivateBot({ id: b.id }));
  };
  const nameOf = (id: string) => spaces?.find((s) => s.id === id)?.name;

  return (
    <>
      <section className="card integration-switches">
        {status && !status.webhooksAvailable && (
          <p className="hint">
            Webhooks are turned off in this server's environment
            (STOOP_WEBHOOKS=false); these switches have no effect until it's
            turned back on.
          </p>
        )}
        <SettingRow
          id="webhooks-incoming"
          error={refusal("webhooksIncoming")}
          title="Incoming webhooks"
          description="URLs that post into a channel. Off stops every one of them without deleting anything."
        >
          <Switch
            id="webhooks-incoming"
            checked={status?.webhooksIncoming ?? true}
            disabled={!status}
            onChange={(e) => flip("webhooksIncoming", e.target.checked)}
          />
        </SettingRow>
        <SettingRow
          id="webhooks-outgoing"
          error={refusal("webhooksOutgoing")}
          title="Outgoing webhooks"
          description="Signed events sent to URLs admins choose. Off stops every delivery."
        >
          <Switch
            id="webhooks-outgoing"
            checked={status?.webhooksOutgoing ?? true}
            disabled={!status}
            onChange={(e) => flip("webhooksOutgoing", e.target.checked)}
          />
        </SettingRow>
        <SettingRow
          id="webhooks-private"
          error={refusal("webhooksAllowPrivateTargets")}
          title="Allow private targets"
          description="Let outgoing webhooks reach addresses on your LAN, loopback and Tailscale ranges. The cloud metadata address and link-local are never reachable."
        >
          <Switch
            id="webhooks-private"
            checked={status?.webhooksAllowPrivateTargets ?? false}
            disabled={!status}
            onChange={(e) =>
              flip("webhooksAllowPrivateTargets", e.target.checked)
            }
          />
        </SettingRow>
      </section>

      <section className="card" data-section="bots">
        <div className="integrations-head">
          <h3>Bots</h3>
          <button
            type="button"
            className="chip"
            onClick={() => setNewBot(true)}
          >
            New bot
          </button>
        </div>
        <p className="hint">
          A bot acts only through the tokens and webhooks it's given, each for
          one space.
        </p>
        <BotsTable
          bots={bots}
          spaceName={nameOf}
          failed={failed}
          onEdit={setEditing}
          onDeactivate={deactivate}
        />
      </section>

      <section className="card" data-section="all-webhooks">
        <h3>What this server talks to</h3>
        <p className="hint">
          Every webhook, by space. Change them from the space's own settings.
        </p>
        <SpaceWebhooksTable
          incoming={hooks?.incoming}
          outgoing={hooks?.outgoing}
          bots={bots}
        />
      </section>

      {newBot && <NewBot onClose={() => setNewBot(false)} />}
      {editing && (
        <EditBotModal bot={editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

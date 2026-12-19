import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { integrationsClient } from "../../../api/clients";
import { errorText } from "../../../api/errors";
import { botState } from "../../../api/integrations";
import { useAllSpaces, useBots, useWebhooks } from "../../../api/queries";
import { ConfirmBanner } from "../../../components/ConfirmBanner";
import { EditBotModal } from "../../../components/Integrations/EditBotModal";
import { NewBotTokenModal } from "../../../components/Integrations/NewBotTokenModal";
import {
  type Secret,
  SecretModal,
} from "../../../components/Integrations/SecretModal";
import type { BotToken } from "../../../gen/stoop/integrations/v1/bot_pb";
import { confirm, notice } from "../../../stores/dialogs";
import { confirmDeactivateBot, confirmRevokeToken } from "../botConfirms";
import { AddToSpaceModal } from "./AddToSpaceModal";
import { BotHeader } from "./BotHeader";
import { SpaceBlock } from "./SpaceBlock";

// Server admin → Integrations → one bot: who made it and whether it runs,
// then a block per space it is in with everything that lets it act
// there. Opened from its row in the bot list (?tab=integrations&bot=id).
export function BotPage({ botId }: { botId: string }) {
  const queryClient = useQueryClient();
  const { data: bots, isLoading } = useBots(true);
  const { data: hooks } = useWebhooks("", true);
  const { data: spaces } = useAllSpaces(true);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [tokenIn, setTokenIn] = useState<string | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);
  const bot = bots?.find((b) => b.id === botId);

  if (isLoading) return <p className="muted">Loading…</p>;
  if (!bot) return <p className="muted">There is no bot here.</p>;

  const name = bot.displayName || bot.username;
  const live = botState(bot) !== "deactivated";
  const spaceOf = (id: string) => spaces?.find((s) => s.id === id);
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["bots"] });
    await queryClient.invalidateQueries({ queryKey: ["webhooks"] });
    await queryClient.invalidateQueries({ queryKey: ["members"] });
  };
  // A failed action says so in a notice: the page has no row to hold it.
  const act = async (title: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      notice({ title, body: errorText(err) });
    }
    await refresh();
  };
  const deactivate = async () => {
    if (await confirmDeactivateBot(name))
      act("Couldn't deactivate the bot", () =>
        integrationsClient.deactivateBot({ id: bot.id }),
      );
  };
  const revoke = async (token: BotToken) => {
    if (await confirmRevokeToken(token.name))
      act("Couldn't revoke the token", () =>
        integrationsClient.revokeBotToken({ tokenId: token.id }),
      );
  };
  const remove = async (spaceId: string) => {
    const spaceName = spaceOf(spaceId)?.name ?? "this space";
    const ok = await confirm({
      title: `Remove ${name} from ${spaceName}?`,
      body: `Its tokens for ${spaceName} are revoked and its webhooks there stop posting.`,
      action: "Remove",
      danger: true,
    });
    if (ok)
      act("Couldn't remove the bot", () =>
        integrationsClient.removeBotFromSpace({ botUserId: bot.id, spaceId }),
      );
  };

  return (
    <>
      <BotHeader
        bot={bot}
        onEdit={() => setEditing(true)}
        onAddToSpace={() => setAdding(true)}
        onDeactivate={deactivate}
      />
      {/* A deactivated bot offers nothing to confirm for. */}
      {live && (
        <ConfirmBanner
          title="Confirm it's you to add bots, tokens or webhooks."
          body="You'll be asked to log in again first. Everything else here works as usual."
          next={`/admin?tab=integrations&bot=${bot.id}`}
        />
      )}
      {bot.spaceIds.length === 0 && (
        <p className="muted">
          {name} isn't in any space yet. Add it to one to give it a token.
        </p>
      )}
      {bot.spaceIds.map((spaceId) => (
        <SpaceBlock
          key={spaceId}
          bot={bot}
          space={
            spaceOf(spaceId) ?? { id: spaceId, name: "A space", iconFileId: "" }
          }
          tokens={bot.tokens.filter((t) => t.spaceId === spaceId)}
          outgoing={(hooks?.outgoing ?? []).filter(
            (h) => h.spaceId === spaceId,
          )}
          live={live}
          onNewToken={() => setTokenIn(spaceId)}
          onRevoke={revoke}
          onRemove={() => remove(spaceId)}
        />
      ))}

      {editing && <EditBotModal bot={bot} onClose={() => setEditing(false)} />}
      {adding && (
        <AddToSpaceModal
          bot={bot}
          spaces={(spaces ?? []).map((s) => ({ id: s.id, name: s.name }))}
          onClose={() => setAdding(false)}
          onAdded={refresh}
        />
      )}
      {tokenIn !== null && (
        <NewBotTokenModal
          bot={bot}
          spaceId={tokenIn}
          spaceName={(id) => spaceOf(id)?.name}
          onClose={() => setTokenIn(null)}
          onCreated={(s) => {
            setTokenIn(null);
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

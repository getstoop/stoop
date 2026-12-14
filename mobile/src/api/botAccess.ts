import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { ManagedChannel } from "@stoop/gen/stoop/chat/v1/chat_pb";
import type { BotAccess } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import { chatClient, integrationsClient } from "./clients";

// What a bot may do in each space where the reader is an admin or the
// owner (GetBotAccess), for its profile; an ordinary member gets an
// empty answer. With it, the names of the channels its webhooks post
// into, asked of the spaces that have any as web does (ListAllChannels,
// private channels the reader is not in included). A space that doesn't
// answer, for want of the permission or the network, leaves its hooks
// naming "a channel".

const TIMEOUT_MS = 10000;

// By channel ID.
export type ChannelNames = Record<string, Pick<Channel, "name" | "private">>;

export type BotAccessLoaded = { access: BotAccess | undefined; channels: ChannelNames };

type AllChannels = (
  request: { spaceId: string },
  options: { timeoutMs: number },
) => Promise<{ channels: Pick<ManagedChannel, "channel">[] }>;

// The names of the channels in the spaces where `access` has webhooks.
export async function loadChannelNames(
  listAllChannels: AllChannels,
  access: Pick<BotAccess, "spaces"> | undefined,
): Promise<ChannelNames> {
  const names: ChannelNames = {};
  await Promise.all(
    (access?.spaces ?? [])
      .filter((entry) => entry.webhooks.length > 0)
      .map(async (entry) => {
        try {
          const { channels } = await listAllChannels({ spaceId: entry.spaceId }, { timeoutMs: TIMEOUT_MS });
          for (const { channel } of channels) if (channel) names[channel.id] = channel;
        } catch {
          // Its hooks say "a channel".
        }
      }),
  );
  return names;
}

export async function loadBotAccess(origin: string, token: string, botId: string): Promise<BotAccessLoaded> {
  const { access } = await integrationsClient(origin, token).getBotAccess(
    { botUserId: botId },
    { timeoutMs: TIMEOUT_MS },
  );
  const chat = chatClient(origin, token);
  return { access, channels: await loadChannelNames((req, options) => chat.listAllChannels(req, options), access) };
}

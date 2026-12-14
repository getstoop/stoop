import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { BotAccess } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import { chatClient, integrationsClient } from "./clients";

// What a bot may do in each space where the reader is an admin or the
// owner (GetBotAccess), for its profile; an ordinary member gets an
// empty answer. With it, the names of the channels its webhooks post
// into, asked of the spaces that have any. A space whose channels
// don't answer leaves its hooks naming "a channel".

const TIMEOUT_MS = 10000;

// By channel ID.
export type ChannelNames = Record<string, Pick<Channel, "name" | "private">>;

export type BotAccessLoaded = { access: BotAccess | undefined; channels: ChannelNames };

export async function loadBotAccess(origin: string, token: string, botId: string): Promise<BotAccessLoaded> {
  const options = { timeoutMs: TIMEOUT_MS };
  const { access } = await integrationsClient(origin, token).getBotAccess({ botUserId: botId }, options);
  const channels: ChannelNames = {};
  const chat = chatClient(origin, token);
  await Promise.all(
    (access?.spaces ?? [])
      .filter((entry) => entry.webhooks.length > 0)
      .map(async (entry) => {
        try {
          const { channels: found } = await chat.listChannels({ spaceId: entry.spaceId }, options);
          for (const channel of found) channels[channel.id] = channel;
        } catch {
          // Its hooks say "a channel".
        }
      }),
  );
  return { access, channels };
}

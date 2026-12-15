import type { BotAccess } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import { integrationsClient } from "./clients";

// What a bot may do in each space where the reader is an admin or the
// owner (GetBotAccess), for its profile; an ordinary member gets an
// empty answer.

const TIMEOUT_MS = 10000;

export async function loadBotAccess(origin: string, token: string, botId: string): Promise<BotAccess | undefined> {
  const { access } = await integrationsClient(origin, token).getBotAccess(
    { botUserId: botId },
    { timeoutMs: TIMEOUT_MS },
  );
  return access;
}

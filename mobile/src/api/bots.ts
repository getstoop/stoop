import type { Bot } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import { integrationsClient } from "./clients";

// The server's bots (ListBots, server admins only), for the Delete
// account screen's list of the bots that stop with the account.

const TIMEOUT_MS = 10000;

export async function loadBots(origin: string, token: string): Promise<Bot[]> {
  const { bots } = await integrationsClient(origin, token).listBots({}, { timeoutMs: TIMEOUT_MS });
  return bots;
}

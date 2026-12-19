import type { Bot } from "../gen/stoop/integrations/v1/bot_pb";
import { botMayText } from "./botPermissions";

// The words of a bot's profile, shared by the web page and the mobile
// app so the two cannot drift: what it may do in a space, who added it,
// and the notice for a bot that is not running.
// Dates are formatted by each app in the reader's locale and passed in.

export type BotState = "active" | "stopped" | "deactivated";

export function botState(
  bot: Pick<Bot, "deactivatedAt" | "stopped">,
): BotState {
  if (bot.deactivatedAt) return "deactivated";
  return bot.stopped ? "stopped" : "active";
}

export const BOT_MAY_LABEL = "It may";

// What a bot's tokens let it do in one space, or that it has none there.
export function botMayValue(
  permissions: Parameters<typeof botMayText>[0],
  spaceName: string,
): string {
  return (
    botMayText(permissions) || `Nothing yet. It has no token for ${spaceName}.`
  );
}

// The notice over a bot that is not running; "" for one that is.
export function botStateNotice(state: BotState, name: string): string {
  if (state === "stopped") return `${name} is deactivated.`;
  if (state === "deactivated")
    return `${name} is deactivated. It can't act again; its messages stay.`;
  return "";
}

// Under "On this server": when someone joined, or a bot was added and by
// whom (for those who may know).
export function sinceLine(bot: boolean, date: string, by?: string): string {
  return `${bot ? "Added" : "Member since"} ${date}${by ? ` by ${by}` : ""}`;
}

// The bots an account made that still run, which deactivate when the
// account is deleted, listed before the delete.
export function botsGoing(bots: Bot[], meId: string): Bot[] {
  return bots.filter((b) => b.creator?.id === meId && !b.deactivatedAt);
}

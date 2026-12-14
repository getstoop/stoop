import type { Bot, BotHookAccess } from "../gen/stoop/integrations/v1/bot_pb";
import { botMayText } from "./botPermissions";
import { channelNameText } from "./channelName";

// The words of a bot's profile, shared by the web page and the mobile
// app so the two cannot drift: what it may do in a space, where it
// posts, who added it, and the notice for a bot that is not running.
// Dates are formatted by each app in the reader's locale and passed in.

export type BotState = "active" | "stopped" | "deactivated";

export function botState(
  bot: Pick<Bot, "deactivatedAt" | "stopped">,
): BotState {
  if (bot.deactivatedAt) return "deactivated";
  return bot.stopped ? "stopped" : "active";
}

export const BOT_MAY_LABEL = "It may";
export const BOT_POSTS_INTO_LABEL = "Posts into";

// What a bot's tokens let it do in one space, or that it has none there.
export function botMayValue(
  permissions: Parameters<typeof botMayText>[0],
  spaceName: string,
): string {
  return (
    botMayText(permissions) || `Nothing yet. It has no token for ${spaceName}.`
  );
}

// Where its webhooks post into one space: "#general, through the webhook
// “Build status”", one per hook; "" when it has none. `channelName` says
// what a channel is called, undefined while that is not known.
export function botPostsIntoValue(
  webhooks: readonly Pick<BotHookAccess, "channelId" | "name">[],
  channelName: (
    channelId: string,
  ) => { name: string; private: boolean } | undefined,
): string {
  return webhooks
    .map((hook) => {
      const channel = channelName(hook.channelId);
      const where = channel ? channelNameText(channel) : "a channel";
      return `${where}, through the webhook “${hook.name}”`;
    })
    .join("; ");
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

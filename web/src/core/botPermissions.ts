import { Permission } from "../gen/stoop/access/v1/access_pb";

// What a bot's token may carry, as the New token dialog offers it and a
// bot's page and profile name it: grouped, in a bot's words, each option
// one or two of the server's permissions. Exactly what the server lets a
// bot token carry (authctx GrantableTo): never invites, the owner's
// actions, or anything on the server or an account. Shared with the
// mobile app, which shows the same "It may" line on a bot's profile.

export type BotPermissionGroup = "reading" | "posting" | "reporting" | "manage";

export type BotPermissionOption = {
  key: string;
  label: string;
  group: BotPermissionGroup;
  permissions: Permission[];
  // A short note under the label (under the consequence, when both).
  hint?: string;
  // What it lets the bot do to others, naming the space: the moderation
  // and management options carry one in place of a hint.
  consequence?: (space: string) => string;
  // Another option this one is useless without: ticking this ticks it,
  // unticking it unticks this.
  needs?: string;
};

export const BOT_PERMISSION_GROUPS: {
  group: BotPermissionGroup;
  label: string;
  note?: string;
}[] = [
  { group: "reading", label: "Reading" },
  { group: "posting", label: "Posting" },
  { group: "reporting", label: "Reporting" },
  {
    group: "manage",
    label: "Moderation and management",
    note: "These act on other people and on the space itself.",
  },
];

export const BOT_PERMISSION_OPTIONS: BotPermissionOption[] = [
  {
    key: "read",
    label: "Read messages",
    hint: "and see channels and members",
    group: "reading",
    permissions: [Permission.SPACE_READ, Permission.MESSAGES_READ],
  },
  {
    key: "post",
    label: "Post messages",
    hint: "and edit, react to and delete its own",
    group: "posting",
    permissions: [Permission.MESSAGES_POST],
  },
  {
    key: "announcements",
    label: "Post in announcement channels",
    hint: "needs Post messages",
    group: "posting",
    permissions: [Permission.MESSAGES_POST_ANNOUNCEMENTS],
    needs: "post",
  },
  {
    key: "entire-channel",
    label: "Mention @channel and @here",
    group: "posting",
    permissions: [Permission.MESSAGES_NOTIFY_ENTIRE_CHANNEL],
  },
  {
    key: "voice",
    label: "Join voice",
    group: "posting",
    permissions: [Permission.VOICE_JOIN],
  },
  {
    key: "report",
    label: "Report messages",
    hint: "that it can read; needs Read messages",
    group: "reporting",
    permissions: [Permission.MESSAGES_REPORT],
    needs: "read",
  },
  {
    key: "moderate",
    label: "Delete other people's messages",
    // The server asks a bot to post as well when it deletes, closes or
    // cancels someone else's message (internal/app/procedures.go).
    hint: "needs Post messages",
    group: "manage",
    permissions: [Permission.MESSAGES_MODERATE],
    needs: "post",
    consequence: (space) =>
      `Can delete anyone's messages and threads in ${space}, close their polls, and see and resolve reports.`,
  },
  {
    key: "members",
    label: "Remove and ban members",
    group: "manage",
    permissions: [Permission.MEMBERS_MANAGE],
    consequence: (space) =>
      `Can remove and ban members of ${space}, and manage its mention groups.`,
  },
  {
    key: "channels",
    label: "Manage channels",
    group: "manage",
    permissions: [Permission.CHANNELS_MANAGE],
    consequence: (space) =>
      `Can create, rename and delete channels in ${space}, and pin messages.`,
  },
  {
    key: "space",
    label: "Change space settings",
    group: "manage",
    permissions: [Permission.SPACE_MANAGE],
    consequence: (space) =>
      `Can change ${space}'s name, icon, description and settings.`,
  },
];

const byKey = new Map(BOT_PERMISSION_OPTIONS.map((o) => [o.key, o]));

// The ticks after one is changed: ticking an option ticks what it needs,
// unticking one unticks what needs it. Order follows the list.
export function toggleBotPermission(
  keys: readonly string[],
  key: string,
  on: boolean,
): string[] {
  const next = new Set(keys);
  if (on) {
    for (
      let at = byKey.get(key);
      at;
      at = at.needs ? byKey.get(at.needs) : undefined
    ) {
      next.add(at.key);
    }
  } else {
    next.delete(key);
    let dropped = true;
    while (dropped) {
      dropped = false;
      for (const option of BOT_PERMISSION_OPTIONS) {
        if (option.needs && next.has(option.key) && !next.has(option.needs)) {
          next.delete(option.key);
          dropped = true;
        }
      }
    }
  }
  return BOT_PERMISSION_OPTIONS.filter((o) => next.has(o.key)).map(
    (o) => o.key,
  );
}

// The permissions behind the ticked options, deduplicated.
export function botPermissionsFor(keys: Iterable<string>): Permission[] {
  const out = new Set<Permission>();
  for (const key of keys) {
    for (const p of byKey.get(key)?.permissions ?? []) out.add(p);
  }
  return [...out];
}

// What a set of permissions lets a bot do, in the options' words and
// order: "Read messages, Post messages". A permission no option covers is
// still named, so nothing a token carries goes unsaid.
export function botPermissionLabels(
  permissions: Iterable<Permission>,
): string[] {
  const have = new Set(permissions);
  have.delete(Permission.UNSPECIFIED);
  const matched = BOT_PERMISSION_OPTIONS.filter((o) =>
    o.permissions.every((p) => have.has(p)),
  );
  const covered = new Set(matched.flatMap((o) => o.permissions));
  const rest = [...have]
    .filter((p) => !covered.has(p))
    .map((p) => (Permission[p] ?? "unknown").toLowerCase().replace(/_/g, " "));
  return [...matched.map((o) => o.label), ...rest];
}

// The "It may" line: the labels joined, or "" when there are none.
export function botMayText(permissions: Iterable<Permission>): string {
  return botPermissionLabels(permissions).join(", ");
}

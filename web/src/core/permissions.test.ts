import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { Permission } from "../gen/stoop/access/v1/access_pb";
import {
  type Channel,
  ChannelPostPolicy,
} from "../gen/stoop/chat/v1/channel_pb";
import {
  type Message,
  MessageAuthorSchema,
  MessageSchema,
  PollClosedSchema,
  PollSchema,
  ReminderSchema,
  ScheduledEventSchema,
  SystemEventSchema,
  TopicChangedSchema,
} from "../gen/stoop/chat/v1/message_pb";
import { type Space, SpaceRole } from "../gen/stoop/chat/v1/space_pb";
import { SpaceCreationPolicy } from "../gen/stoop/instance/v1/instance_pb";
import {
  adminOfAnySpace,
  atLeast,
  can,
  canActOn,
  canCreateInvites,
  canCreateSpace,
  canDeleteAnyMessage,
  canDeleteSpace,
  canManageChannels,
  canManageMembers,
  canMentionEntireChannel,
  canPost,
  canReportMessage,
  canStartThreads,
  roleLabel,
  roleListOrder,
} from "./permissions";

const space = (myRole: SpaceRole, myPermissions: Permission[] = []): Space =>
  ({ myRole, myPermissions }) as unknown as Space;

const roles = [
  SpaceRole.UNSPECIFIED,
  SpaceRole.MEMBER,
  SpaceRole.ADMIN,
  SpaceRole.OWNER,
];

// roleLabel is itself under test and calls a non-member a "member", so the
// tables below name the roles independently of it.
const names: Record<SpaceRole, string> = {
  [SpaceRole.UNSPECIFIED]: "unspecified",
  [SpaceRole.MEMBER]: "member",
  [SpaceRole.ADMIN]: "admin",
  [SpaceRole.OWNER]: "owner",
  [SpaceRole.BOT]: "bot",
};

describe("can", () => {
  it("reads the server's list and nothing else", () => {
    const owner = space(SpaceRole.OWNER, [Permission.MESSAGES_READ]);
    expect(can(owner, Permission.MESSAGES_READ)).toBe(true);
    // An owner's role says nothing here: a narrow credential lists less.
    expect(can(owner, Permission.CHANNELS_MANAGE)).toBe(false);
  });

  it("allows nothing without a space", () => {
    expect(can(undefined, Permission.MESSAGES_READ)).toBe(false);
  });

  it("allows nothing with an empty list", () => {
    expect(can(space(SpaceRole.OWNER), Permission.SPACE_DELETE)).toBe(false);
  });
});

describe("named checks", () => {
  const checks: [string, (s: Space) => boolean, Permission][] = [
    ["canCreateInvites", canCreateInvites, Permission.INVITES_CREATE],
    ["canManageChannels", canManageChannels, Permission.CHANNELS_MANAGE],
    ["canManageMembers", canManageMembers, Permission.MEMBERS_MANAGE],
    [
      "canMentionEntireChannel",
      canMentionEntireChannel,
      Permission.MESSAGES_NOTIFY_ENTIRE_CHANNEL,
    ],
    ["canDeleteAnyMessage", canDeleteAnyMessage, Permission.MESSAGES_MODERATE],
    ["canDeleteSpace", canDeleteSpace, Permission.SPACE_DELETE],
  ];

  for (const [name, check, permission] of checks) {
    it(`${name} follows its one permission, not the role`, () => {
      expect(check(space(SpaceRole.MEMBER, [permission]))).toBe(true);
      expect(check(space(SpaceRole.OWNER, []))).toBe(false);
    });
  }
});

describe("atLeast", () => {
  it("admits every role when the minimum is unspecified", () => {
    expect(roles.filter((r) => atLeast(r, SpaceRole.UNSPECIFIED))).toEqual(
      roles,
    );
  });

  it("admits member and up when the minimum is member", () => {
    const ok = roles.filter((r) => atLeast(r, SpaceRole.MEMBER));
    expect(ok.map((r) => names[r])).toEqual(["member", "admin", "owner"]);
  });

  it("counts a bot as holding what an admin holds, never what the owner does", () => {
    expect(atLeast(SpaceRole.BOT, SpaceRole.ADMIN)).toBe(true);
    expect(atLeast(SpaceRole.BOT, SpaceRole.MEMBER)).toBe(true);
    expect(atLeast(SpaceRole.BOT, SpaceRole.OWNER)).toBe(false);
  });

  it("admits only the owner when the minimum is owner", () => {
    const ok = roles.filter((r) => atLeast(r, SpaceRole.OWNER));
    expect(ok.map((r) => names[r])).toEqual(["owner"]);
  });

  it("does not let a role reach the rung above it", () => {
    expect(atLeast(SpaceRole.MEMBER, SpaceRole.ADMIN)).toBe(false);
    expect(atLeast(SpaceRole.ADMIN, SpaceRole.OWNER)).toBe(false);
    expect(atLeast(SpaceRole.UNSPECIFIED, SpaceRole.MEMBER)).toBe(false);
  });
});

describe("roleLabel", () => {
  it("names each role", () => {
    expect(roleLabel(SpaceRole.OWNER)).toBe("owner");
    expect(roleLabel(SpaceRole.ADMIN)).toBe("admin");
    expect(roleLabel(SpaceRole.MEMBER)).toBe("member");
  });

  it("names the Bot role", () => {
    expect(roleLabel(SpaceRole.BOT)).toBe("Bot");
  });

  // Anything unrecognised reads as "member" rather than blank, which is
  // what an unset role in a badge should say.
  it("falls back to member for an unspecified role", () => {
    expect(roleLabel(SpaceRole.UNSPECIFIED)).toBe("member");
  });
});

describe("canActOn", () => {
  const manage = [Permission.MEMBERS_MANAGE];
  const casey = space(SpaceRole.OWNER, manage);
  const ada = space(SpaceRole.ADMIN, manage);
  const bea = space(SpaceRole.MEMBER);

  it("refuses anyone who cannot manage members", () => {
    expect(canActOn(bea, false, SpaceRole.MEMBER)).toBe(false);
    // The role alone doesn't do it: an owner on a narrow credential.
    expect(canActOn(space(SpaceRole.OWNER), false, SpaceRole.MEMBER)).toBe(
      false,
    );
  });

  // The manage-members gate runs first, so the instance-admin flag alone
  // does not rescue a caller who can't manage members.
  it("refuses a plain member even when the instance-admin flag is set", () => {
    expect(canActOn(bea, true, SpaceRole.MEMBER)).toBe(false);
  });

  it("never allows acting on the owner", () => {
    expect(canActOn(casey, false, SpaceRole.OWNER)).toBe(false);
    expect(canActOn(ada, true, SpaceRole.OWNER)).toBe(false);
  });

  it("lets the owner act on every other role", () => {
    expect(canActOn(casey, false, SpaceRole.ADMIN)).toBe(true);
    expect(canActOn(casey, false, SpaceRole.MEMBER)).toBe(true);
  });

  it("lets an admin act only on roles strictly below their own", () => {
    expect(canActOn(ada, false, SpaceRole.MEMBER)).toBe(true);
    expect(canActOn(ada, false, SpaceRole.ADMIN)).toBe(false);
  });

  it("lets an instance admin act on a fellow admin", () => {
    expect(canActOn(ada, true, SpaceRole.ADMIN)).toBe(true);
  });

  it("lets admins and the owner act on a bot as on a member", () => {
    expect(canActOn(ada, false, SpaceRole.BOT)).toBe(true);
    expect(canActOn(casey, false, SpaceRole.BOT)).toBe(true);
    expect(canActOn(ada, true, SpaceRole.BOT)).toBe(true);
  });

  it("lets a bot act on members only", () => {
    const warden = space(SpaceRole.BOT, manage);
    expect(canActOn(warden, false, SpaceRole.MEMBER)).toBe(true);
    expect(canActOn(warden, false, SpaceRole.BOT)).toBe(false);
    expect(canActOn(warden, false, SpaceRole.ADMIN)).toBe(false);
    expect(canActOn(warden, false, SpaceRole.OWNER)).toBe(false);
    expect(canActOn(space(SpaceRole.BOT), false, SpaceRole.MEMBER)).toBe(false);
  });

  it("keeps a bot off a member who is an instance admin, and nobody else", () => {
    const warden = space(SpaceRole.BOT, manage);
    expect(canActOn(warden, false, SpaceRole.MEMBER, true)).toBe(false);
    expect(canActOn(ada, false, SpaceRole.MEMBER, true)).toBe(true);
    expect(canActOn(casey, false, SpaceRole.MEMBER, true)).toBe(true);
  });
});

describe("roleListOrder", () => {
  it("lists the owner, admins, members, then bots", () => {
    const listed = [
      SpaceRole.BOT,
      SpaceRole.MEMBER,
      SpaceRole.OWNER,
      SpaceRole.ADMIN,
    ].sort((one, other) => roleListOrder(one) - roleListOrder(other));
    expect(listed).toEqual([
      SpaceRole.OWNER,
      SpaceRole.ADMIN,
      SpaceRole.MEMBER,
      SpaceRole.BOT,
    ]);
  });
});

describe("canPost", () => {
  const channel = (postPolicy: ChannelPostPolicy): Channel =>
    ({ postPolicy }) as unknown as Channel;
  const member = space(SpaceRole.MEMBER, [Permission.MESSAGES_POST]);
  const admin = space(SpaceRole.ADMIN, [
    Permission.MESSAGES_POST,
    Permission.CHANNELS_MANAGE,
  ]);

  it("lets anyone post where everyone posts", () => {
    expect(canPost(member, channel(ChannelPostPolicy.EVERYONE))).toBe(true);
  });

  it("takes manage_channels in an announcement channel", () => {
    expect(canPost(member, channel(ChannelPostPolicy.ADMINS))).toBe(false);
    expect(canPost(admin, channel(ChannelPostPolicy.ADMINS))).toBe(true);
  });

  it("leaves a direct message and a loading channel alone", () => {
    expect(canPost(undefined, channel(ChannelPostPolicy.EVERYONE))).toBe(true);
    expect(canPost(member, undefined)).toBe(true);
  });
});

describe("canStartThreads", () => {
  const channel = (postPolicy: ChannelPostPolicy): Channel =>
    ({ postPolicy }) as unknown as Channel;
  const member = space(SpaceRole.MEMBER, [Permission.MESSAGES_POST]);
  const admin = space(SpaceRole.ADMIN, [
    Permission.MESSAGES_POST,
    Permission.CHANNELS_MANAGE,
  ]);

  it("starts threads where everyone posts", () => {
    expect(canStartThreads(member, channel(ChannelPostPolicy.EVERYONE))).toBe(
      true,
    );
  });

  it("never in an announcement channel, not even for an admin", () => {
    expect(canStartThreads(member, channel(ChannelPostPolicy.ADMINS))).toBe(
      false,
    );
    expect(canStartThreads(admin, channel(ChannelPostPolicy.ADMINS))).toBe(
      false,
    );
  });

  it("starts them while the channel is still loading, as posting does", () => {
    expect(canStartThreads(member, undefined)).toBe(true);
  });
});

describe("canReportMessage", () => {
  const me = { id: "maya" };
  const inSpace = { spaceId: "elm-street" };
  const dm = { spaceId: "" };
  const from = (
    authorId: string,
    extra: { threadRootId?: string; deleted?: boolean } = {},
  ): Message =>
    create(MessageSchema, {
      id: "m1",
      content: "Concert tickets for sale",
      author: create(MessageAuthorSchema, { id: authorId }),
      ...extra,
    });
  const system = (
    authorId: string,
    kind: NonNullable<Message["event"]>["kind"],
  ): Message => {
    const message = from(authorId);
    message.event = create(SystemEventSchema, { kind });
    return message;
  };

  it("reports someone else's message in a space's channel", () => {
    expect(canReportMessage(from("dev"), me, inSpace)).toBe(true);
  });

  it("reports a thread reply as a message", () => {
    expect(
      canReportMessage(from("dev", { threadRootId: "root" }), me, inSpace),
    ).toBe(true);
  });

  it("never the reader's own message", () => {
    expect(canReportMessage(from("maya"), me, inSpace)).toBe(false);
  });

  it("never in a direct message", () => {
    expect(canReportMessage(from("dev"), me, dm)).toBe(false);
  });

  it("never a deleted message or a placeholder", () => {
    expect(canReportMessage(from("dev", { deleted: true }), me, inSpace)).toBe(
      false,
    );
  });

  it("reports a poll or an event's card, but no other system row", () => {
    const poll = create(PollSchema, { question: "Friday?" });
    expect(
      canReportMessage(
        system("dev", { case: "poll", value: poll }),
        me,
        inSpace,
      ),
    ).toBe(true);
    const event = create(ScheduledEventSchema, { title: "Movie night" });
    expect(
      canReportMessage(
        system("dev", { case: "scheduledEvent", value: event }),
        me,
        inSpace,
      ),
    ).toBe(true);
    for (const kind of [
      { case: "topicChanged", value: create(TopicChangedSchema) },
      { case: "pollClosed", value: create(PollClosedSchema) },
      { case: "reminder", value: create(ReminderSchema) },
    ] as const) {
      expect(canReportMessage(system("dev", kind), me, inSpace)).toBe(false);
    }
  });

  it("not a poll of the reader's own or a deleted one", () => {
    const poll = create(PollSchema, { question: "Friday?" });
    expect(
      canReportMessage(
        system("maya", { case: "poll", value: poll }),
        me,
        inSpace,
      ),
    ).toBe(false);
    const gone = system("dev", { case: "poll", value: poll });
    gone.deleted = true;
    expect(canReportMessage(gone, me, inSpace)).toBe(false);
  });

  it("nothing until the reader and the channel are known", () => {
    expect(canReportMessage(from("dev"), undefined, inSpace)).toBe(false);
    expect(canReportMessage(from("dev"), me, undefined)).toBe(false);
  });
});

describe("canCreateSpace", () => {
  const member = space(SpaceRole.MEMBER);
  const { ADMINS, SPACE_ADMINS } = SpaceCreationPolicy;

  it("an instance admin, whatever the setting", () => {
    expect(canCreateSpace([Permission.SPACES_CREATE], ADMINS, [])).toBe(true);
  });

  it("a space owner or admin only when the server lets space admins", () => {
    for (const role of [SpaceRole.OWNER, SpaceRole.ADMIN]) {
      const spaces = [member, space(role)];
      expect(adminOfAnySpace(spaces)).toBe(true);
      expect(canCreateSpace([], SPACE_ADMINS, spaces)).toBe(true);
      expect(canCreateSpace([], ADMINS, spaces)).toBe(false);
    }
  });

  it("never a member or a bot", () => {
    const spaces = [member, space(SpaceRole.BOT)];
    expect(adminOfAnySpace(spaces)).toBe(false);
    expect(canCreateSpace([], SPACE_ADMINS, spaces)).toBe(false);
  });

  it("nothing until the answers are in", () => {
    expect(canCreateSpace(undefined, undefined, undefined)).toBe(false);
    expect(canCreateSpace([], SPACE_ADMINS, undefined)).toBe(false);
  });
});

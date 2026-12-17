# Permissions

A request is allowed when **the identity holds the action on the resource
and the credential it was made with covers that action**. This page is the
identity half. Actions come from one closed vocabulary in
`internal/authctx/actions.go`; credentials, and why a session covers
everything while a token covers a list, are in
[identity.md](identity.md#personal-tokens).

Identity has two independent axes, each owned by the module that owns its
table:

- **Instance user type** — `users.role`, owned by auth. Who operates the
  server.
- **Space role** — `space_members.role`, owned by chat. What you can do
  inside one community.

**The permission table is fixed in code.** There are no custom roles, no
bitfields, no per-channel overrides. This is a real product decision, not a
missing feature: Stoop is for a group of people who know each other, where
"who can delete a channel" is a question with three plausible answers, not
a matrix somebody has to administer. The fixed table is also a preset we
could build custom roles on top of later without changing what the existing
roles mean.

## Instance user type (`auth`: `users.role`)

`admin` or `member`, checked by a database constraint.

An **instance admin** is the server operator, and two things come with it.

**1. The instance itself.** Registration policy, feature toggles, storage
limits, reachability, login providers, and user administration (list,
deactivate, promote, rename, reset a password, clear a profile).

**2. Inherited `admin` on every space on the instance**, whether or not
they are a member — the full space-admin permission set below, plus
`space.delete`, plus the ability to join any space without an invite.

They do **not** inherit `owner`. Ownership only moves by transfer.

**Reachable by everyone.** An instance admin can open a direct message
with anyone on the server (`dms.reach_anyone`), and anyone on the server
can open one with an active instance admin, whether or not they share a
space: a member with a problem always has somebody to write to. Who that
is comes from `ListInstanceAdmins`, which any signed-in person may ask
(a bot is refused: "a bot can't list the server's admins"):
the active person accounts holding the role, the owner first, each as a
member row and no more (no email, no dates). A block still stands between
the two, either way round ([Blocks](#blocks)).

A bot never holds the role: the schema refuses it, and both promote
paths (the admin page and `stoop admin promote`) say so. A bot's reach is
the spaces an instance admin has put it in, each of its tokens one of
them, and the server actions belong to a person's own token
([integrations.md](integrations.md#bots)).

Inheritance is a *permission check, not a membership row*. An instance
admin who hasn't joined a space is not listed as a member, does not appear
in the roster, and does not receive its realtime events. This distinction
is what stops "the operator can fix things" from becoming "the operator is
silently in every room".

It also means the rail can't show them a space they never joined, so the
way in is **Server admin → Spaces** (`ListAllSpaces`, `instance.read`):
every space on the server, from which they can join one without an invite
(`spaces.join_any`, entering as a plain member) or delete it
(`space.delete`). Listing a space there is not membership and subscribes
them to nothing — the gateway follows the membership rows.

The trust story is that the operator is one of the group — the friend who
runs the box — not a third party. `vision.md`'s concern is platforms, not
hosts. Where that trust has limits, they are stated where they bite: an
instance admin can open a DM with anyone, but **no RPC lets them list or
read a conversation they are not in**, and a DM attachment is served only
to its uploader and the participants, with no admin bypass. That is an
*application* boundary, and it is honest about being one — DMs sit in
Postgres in plaintext like every other message, readable by whoever holds
the database. End-to-end encryption remains deferred, and
`docs/self-hosting/accounts-and-security.md` says so to operators in as many words.

**Bootstrap:** the first registered user becomes `admin`. Under the default
registration policy only that first user can register without an invite, so
this is the natural first step of setup rather than a race. The count and
insert run under a Postgres advisory lock, so two simultaneous first
registrations cannot both see an empty table. The last-admin guard, which
refuses to demote or deactivate the only active admin, runs the same way:
the count and the write share one transaction under a roster lock, so two
admins demoting each other at once leave one. `stoop admin promote
<username>` is the recovery path.

**The owner:** the first user also owns the server (`users.is_owner`). No
admin can demote, deactivate or reset the owner through the API, so two
admins can't lock each other out; only the owner hands ownership to another
active admin (`TransferOwnership`), or the host operator does with `stoop
admin transfer-owner`. A check constraint keeps the owner an active person
admin whatever writes the row, and a unique index allows one. See
[identity.md](identity.md#the-server-owner).

## Instance settings (`instance`: `instance_settings`)

Settings an admin changes at runtime live in the database, edited through
`InstanceService` and the `/admin` page. The environment either seeds a
setting once or acts as its fallback, depending on the setting — see
[runtime.md](runtime.md#configuration-two-tiers).

| Key | Meaning |
| --- | ------- |
| `instance_name` | The server's name: the browser tab and the Server admin page. |
| `instance_description` | A short public line about the server, one line of at most 160 characters with no control characters or direction overrides; empty by default. Published with the name by `GetInstanceStatus`, which needs no session. |
| `instance_icon` | The file id of the server's icon; empty or unset means none. Not part of `UpdateSettings`: the files module sets it once an upload is normalised (`UploadInstanceIcon`) and clears it (`RemoveInstanceIcon`), both needing `instance.settings.manage`. Published by `GetInstanceStatus`, and the file itself is served without a session ([files.md](files.md#serving)). |
| `registration_policy` | `invite` (default), `open`, or `closed`. |
| `space_creation` | Who may create spaces: `admins` (default), server admins only, or `space_admins`, server admins and anyone who owns or administers at least one space right now (a bot never does: its role is `bot`). Migration 00099 moved a stored `everyone`, a choice no longer offered, to `space_admins`. |
| `emoji_creation` | Who may add [custom emoji](messaging.md#custom-emoji): `admins` (server admins, the default) or `space_admins` (as well, the owner or an admin of any space). Removing follows it: anyone but a server admin removes only what they added, and only while they may still add. The credential must carry `emoji.manage`, which a bot token never does. |
| `max_upload_bytes` | Per-file cap. Unset, 500 MB; the operator's number may be lower or higher, with no built-in maximum. |
| `storage_quota_bytes` | Total upload storage; 0 is unlimited. |
| `password_sign_in` | `everyone` / `admins` / `off`. See [identity.md](identity.md). |
| `personal_tokens` | `everyone` (default) / `admins` / `off`. Checked at every use. See [identity.md](identity.md#personal-tokens). |
| `self_deletion` | Whether a person may delete their own account; on by default. See [identity.md](identity.md#deleting-your-account). |
| `require_email` | Whether every person must confirm an email address; off by default, and refused on while email is off or no public URL is set. See [identity.md](identity.md#email-address). |
| `message_retention_days`, `attachment_retention_days` | Delete messages, or attachments' files, older than this many days, 1-3650; 0 keeps forever. Pinned messages and their files are kept. See [messaging.md](messaging.md#message-retention) and [files.md](files.md#retention). |
| `session_lifetime_days` | How long a sign-in lasts, 1-365; unset falls back to `STOOP_SESSION_LIFETIME_DAYS` (30). See [identity.md](identity.md#sessions). |
| `link_previews` | Whether links in messages get previews; unset falls back to `STOOP_LINK_PREVIEWS` (off). See [messaging.md](messaging.md#link-previews). |
| `link_preview_proxy` | The SOCKS5 proxy preview fetches go through; unset falls back to `STOOP_LINK_PREVIEW_PROXY`, saved empty is none. Read with the reachability keys, so only an admin sees it. See [messaging.md](messaging.md#link-previews). |
| `link_preview_html_mb` | How much of a linked page is read for its preview, 1-16 MB; unset falls back to `STOOP_LINK_PREVIEW_HTML_MB` (2). See [messaging.md](messaging.md#link-previews). |
| `webhooks_outgoing` | On (default) or off; `STOOP_WEBHOOKS=false` overrides it. See [integrations.md](integrations.md#switches). |
| `webhooks_allow_private_targets` | Whether outgoing webhooks may reach LAN, loopback and CGNAT addresses (default off). |
| `login_providers` | The OIDC provider list, replaced whole. |
| reachability keys | Public URL, TURN, Cloudflare TURN, Tailscale, Cloudflare Tunnel, trusted proxies. See [runtime.md](runtime.md). |
| `livekit` | The minted API key pair. See [voice.md](voice.md). |

### The registration policy

| Policy | Meaning |
| ------ | ------- |
| `invite` | **Default.** `Register` requires a valid invite code. An invite is therefore both "join this space" and "you may have an account here". |
| `open` | Anyone who can reach the server may register. |
| `closed` | Only an admin can create accounts. |

Auth consults the policy and redeems invites through consumer-owned ports
(`auth.RegistrationPolicy` ← instance, `auth.InviteRedeemer` ← chat), wired
in `internal/app` like every other cross-module need. This is the one
cyclic pair, closed with a setter after both services exist.

Because `Register` is a public procedure that still receives an identity
when a session is present, an admin creating an account under the `closed`
policy is the *same* procedure behaving differently — not a second
code path with its own bugs.

## Space role (`chat`: `space_members.role`)

`owner` > `admin` > `member` for people, and `bot` for every bot
([The Bot role](#the-bot-role)). Exactly one owner per space, enforced by
a partial unique index rather than by application code
([data.md](data.md#chat)).

Ownership is transferable, and the owner cannot leave without transferring
— a space with no owner has no one who can delete it.

| Action | owner | admin | bot | member |
| ------ | :---: | :---: | :---: | :----: |
| `space.read`, `messages.read`, `messages.post`, `voice.join` | ✓ | ✓ | ✓ | ✓ |
| `invites.create` | ✓ | ✓ | held, and every invite call refused | if `spaces.members_can_invite` (default off) |
| `invites.manage` (revoke anyone's) | ✓ | ✓ | held, and every invite call refused | |
| `channels.manage` (create, rename, set topic, delete, reorder, pin; a private channel's people) | ✓ | ✓ | all but a private channel's people | |
| `members.manage` (kick, ban, unban, set role ≤ admin) | ✓ | ✓ | kick and ban members only, and list bans | |
| `space.manage` (name, icon, description, welcome, settings) | ✓ | ✓ | ✓ | |
| `messages.notify_entire_channel` (`@channel`, `@here`) | ✓ | ✓ | ✓ | |
| `messages.moderate` (delete others' messages, and any [system message](messaging.md#system-messages); own always, a [poll](messaging.md#polls) among them; close others' polls; review [reports](#reports)) | ✓ | ✓ | ✓ | |
| `messages.post_announcements` (post in an [announcement channel](messaging.md#announcement-channels); asked of bots alone) | ✓ | ✓ | ✓ | |
| `messages.report` (file a [report](#reports) about a message; asked of bots alone) | ✓ | ✓ | ✓ | ✓ |
| `space.transfer`, `space.delete` | ✓ | | | |

The bot column is what the role holds. A bot does one of these only
when its credential carries the action too, and the credential is what
an admin chose for it ([integrations.md](integrations.md#bots)).

Who may act on whom (kick, ban, change a role) is a second ordering,
kept apart from what a role holds:

| Acting | May act on |
| ------ | ---------- |
| The owner, and a server admin | Anyone but the owner. |
| An admin | Members and bots. |
| A bot | Members only: never an admin, the owner, another bot, or a server admin who joined as a member. |
| A member | Nobody. |

### The Bot role

`bot` is a bot's role in every space it is in, and nobody else's. It
exists so that a bot's role is never what limits it and never what
empowers it: the role holds everything an admin's does, and the bot's
credential decides.

- **It holds what an admin holds**, and never the owner's
  `space.transfer` and `space.delete` (`Role.holding`).
- **It stands where a member stands** (`Role.standing`): a space's
  admins, its owner and server admins kick and ban a bot as they would a
  member.
- **A bot acts on members only** (`canActOn`). With `members.manage` on
  its credential it kicks and bans members; it is refused on
  an admin, the owner and another bot, on a member who is a server
  admin, since they hold admin in the space (`mayActOn` asks the user
  directory, for a bot caller alone), and on someone who is not in the
  space, since nothing shows what they were. It never changes a role
  (`SetMemberRole`), never adds a person (`AddMember`) and never unbans
  one (`UnbanMember`). The rest of what `members.manage` gates is as for
  an admin: listing bans, so it can see who is banned already, and
  creating, changing and deleting [groups](messaging.md#groups).
- **A bot never handles invites.** An invite adds people by another
  route, so no bot credential carries `invites.create` or
  `invites.manage` ([identity.md](identity.md#bots-and-their-credentials)),
  and the request gate refuses its token `CreateInvite`, `ListInvites`,
  `ListInviteUses` and `RevokeInvite`.
- **A bot never changes who is in a private channel.**
  `AddChannelMembers` and `RemoveChannelMember` refuse a bot caller, so
  one with `channels.manage` can neither put itself in nor take anyone
  out, and reads nothing of a channel it was not put in. An admin puts a
  bot in by name and takes it out. A bot does not leave a private channel on its own: `LeaveChannel`
  needs `preferences.manage`, which no bot credential carries. The rest of `channels.manage` is as for an admin, and
  that includes creating a private channel, whose maker is its first
  person.
- The refusals of `SetMemberRole`, `AddMember`, `UnbanMember`,
  `AddChannelMembers` and `RemoveChannelMember` are in the handlers
  (`refuseBot`), not the table: the role still holds the action, a bot
  token may carry it, and `my_permissions` still lists it. `JoinSpace`
  refuses every bot credential as a bounded one (a token can't widen its
  own reach).
  Everything else a bot never does (making a space, leaving one,
  opening a direct message, reporting a person, its own profile and
  avatar, invites) is refused at the request gate, because no bot
  credential carries the action it needs (`GrantableTo`).
- **It is fixed, not assigned.** Adding a bot to a space writes it
  (`AddBotMember`); `SetMemberRole` refuses it as a value and refuses a
  bot as its target; nothing else writes a bot's role. The database
  holds the same rule: a membership row carries its account's kind, and
  the role is `bot` exactly when the kind is ([data.md](data.md#chat)).
- **A bot never owns a space.** `TransferOwnership` refuses one, and the
  hand-over when an owner's account is deleted takes the longest-serving
  admin, which a bot is not.
- **A bot is never a moderator.** Report notices, report activity and
  `ReportsChanged` go to admins, the owner and server admins who joined
  ([Reports](#reports)); a bot whose credential carries
  `messages.moderate` lists and closes cases by asking.

Since the Bot role holds what an admin holds, what a bot may do in a
space is what its credential carries there and nothing more: a token
that reads and posts is refused every admin-level call in its own space.

### Actions asked of bots alone

Two space actions are checked only when the caller is a bot, because a
person already has an answer for each:

- **`messages.post_announcements`**: posting in an announcement channel.
  A person posts there when their role is admin or above
  (`mayPost`); a bot when its credential carries this beside
  `messages.post`. Every path that posts asks (`requirePostPolicy`): a
  message, an edit, a poll, an event made or changed, an upload, and a
  reminder when it is set and again when it is due. So does every other
  path by which a bot puts a row in such a channel, which needs
  `messages.post` there too (`requireBotPostPolicy`): closing a poll,
  cancelling an event, pinning, and renaming the channel or changing its
  topic or policy;
  and an event's start line when it is due, by the token the event
  recorded ([messaging.md](messaging.md#events)). People close, cancel,
  pin and change channels there as before.
- **`messages.report`**: filing a [report](#reports). A person reports
  any message they can read; a bot needs this on its credential as well
  as `messages.read` (`ReportMessage`).

Their rows in the table above say where people already stand (admins
post in announcement channels, and anyone who reads reports), so
nothing about a person changes. A refused bot gets the credential's
sentence: "this token isn't allowed to post in announcement channels",
"this token isn't allowed to report messages". A bot token may carry
both and a personal token neither: it acts as its person, who is never asked for them
(`GrantableTo`). `my_permissions` names them only to a bot.

Reading, posting and joining voice need membership and nothing else.
They are actions only so that a *credential* can withhold them — a
read-only token — and never so that a role can. There are still no
per-channel overrides, which is precisely the complexity being avoided.

One rule belongs to a channel rather than the table: in an
[announcement channel](messaging.md#announcement-channels) only admins,
the owner, and bots whose credential carries
`messages.post_announcements` post. It is a fixed meaning a channel
either has or doesn't, not a per-role or per-person setting.

### Private channels

A private channel has a list of people, and only they see it, read it,
search it, download its files, hear its events or join its voice. To
anyone else in the space it answers as a channel that does not exist.
The rule is one view, `channel_readers` ([data.md](data.md#chat)).

- It is private from creation and stays so; a public channel never
  becomes private. A text or a voice channel can be. The space's default
  channel can't, nor can an announcement channel.
- Its maker is its first person. `channels.manage` adds and removes
  people; anyone in it may leave. It may end up with nobody in it.
- Leaving the space takes someone out of all of its private channels at
  once, however it happens: leaving, a kick, a ban, a bot's removal or
  the account being deleted. Each of those channels records that they
  left, in the same words for every cause, and the row says nothing of
  who removed them ([messaging.md](messaging.md#system-messages)).
- **Managing is not reading.** Someone with `channels.manage` who is not
  in it sees that it exists, its name and who is in it, and may rename,
  reorder or delete it, or add themself. They read nothing in it until
  they do, and joining is visible to its people. A bot cannot add
  itself ([The Bot role](#the-bot-role)).
- Who joins and goes is on its record: adding people writes a row in
  its timeline naming them ("joined" when an admin adds themself), and
  leaving or being removed writes "left" by the person who went. A
  removal reads exactly as a leave; nothing records who removed them
  ([messaging.md](messaging.md#system-messages)).
- Pinning, deleting someone else's message and deleting a thread need
  the role and being in the channel. The one exception is a message
  someone in the channel reported ([Reports](#reports)).
- An instance admin has no bypass, as with a direct message: no RPC
  reads it for them, and its files are served only to its people. It is
  the same *application* boundary; the rows are plaintext in Postgres.

### Reports

Reporting a message adds no permission for a person. Anyone who can
read a channel may report a message in it (`messages.read`); a bot needs
`messages.report` on its credential as well
([Actions asked of bots alone](#actions-asked-of-bots-alone)). The people who review
reports are the holders of `messages.moderate`: the space's owner and
admins, and a server admin acting on the space
([messaging.md](messaging.md#reports)).

| Person | Sees |
| ------ | ---- |
| The reporter | That the report was sent. Nothing afterwards. |
| The author of the message | Nothing. A removal reads as any moderator's delete. |
| Other members | Nothing. No event about reports reaches the space's topic. |
| A moderator | The copy of the message, its channel and author, who reported it with each reason and note, and the outcome once closed. |
| A moderator who wrote the message | Nothing. The case is left out of their list and their count, and closing it answers as a case that does not exist. |

- **A report shows one message of a private channel to the space's
  moderators.** A moderator who is not in a private channel still reads
  nothing in it, but the reporter is in it and chooses to show that one
  message: the moderator gets the copy and the channel's name, and may
  remove the message through the report. They get no message id, so no
  way into the channel, and deleting from the channel itself keeps the
  rule above.
- **Nobody reviews a report of their own message.** On a space whose
  only moderator is the author, the case waits for a server admin, who
  inherits admin on every space. If that is the same person, nobody
  reviews it.
- **The count is the caller's own.** `Space.open_report_count` is filled
  only when the caller's `my_permissions` holds `messages.moderate`, so
  a credential that withholds the action gets zero as a member does.
- **`ReportsChanged` goes to the moderators who are members.** It is
  published to the own topic of each admin, the owner, and a server
  admin who joined the space as a member (`ReportModerators`); never to
  a bot, though its role holds `messages.moderate`. A server
  admin who has not joined hears nothing, as with every other event of a
  space, and reads the count from `ListSpaces` with `all`.
- **And never to the author.** A moderator who wrote the reported
  message is not sent the event, when it is reported or when the case
  closes, their own delete included. When one delete closes several
  cases (a thread, a channel), a moderator is left out only if every
  one of those messages is theirs.
- **The Activity item and the push go to the same moderators**, less
  the person who filed the report and less the author
  ([messaging.md](messaging.md#report-activity)). The item names the
  space, the reporter and a preview of the copy; it carries no channel
  and no message id, so it is no way into a private channel either. A
  block does not hide it and no mute silences it; do not disturb does.
  It is deleted when the case closes, and when its holder leaves the
  space or loses the role; and the feed shows it only to someone who
  moderates the space now, through a credential that covers
  `messages.moderate`.

### Person reports

Reporting a person adds no permission either
([messaging.md](messaging.md#person-reports)). Any signed-in person
files: the gate is `preferences.manage`, the one `BlockUser` uses, so a
session or a personal token carrying it may; a bot may not, whatever
its token carries, since a report is a person's word. The people who
review are the holders of `instance.users.manage`, the server's admins
(the gate the Accounts page's `SetUserActive` uses): a space's own admins
and owner have no part in it.

| Person | Sees |
| ------ | ---- |
| The reporter | That the report was sent. Nothing afterwards, and the same answer whether the account was reported before, by anyone, or is deactivated already. |
| The person reported | Nothing, unless they are deactivated. |
| A server admin | The person, who reported them with each reason and note, the outcome once closed, and the counts of what came before about them. |
| A server admin who is the person reported | Nothing. The case is left out of their list and closing it answers as a case that does not exist. |

- **Deactivating through a report is the Accounts page's
  deactivation.** It runs under auth's same guard, so the owner and the
  last active admin are refused there as on that page
  ([identity.md](identity.md)), and the case stays open.
- **An admin may close a case they filed**, and may report another
  admin; the admin reported is the one who cannot see or close it. A
  case about the only active admin waits until there is another.
- **`UserReportsChanged` goes to every active server admin** but the
  person the case is about, on their own topic; nobody else hears it,
  hooks included.

### Enforcement

One helper, `requirePermission(ctx, spaceID, action)` in
`internal/chat/permissions.go`, used by every management RPC in place of a
bare membership check. It:

1. Refuses when the **credential** doesn't cover the action, or its
   bounds don't reach this space, before anything is read ("this token
   isn't allowed to …", "this token isn't allowed here").
2. Resolves the caller's **effective role**: the greater of their
   `space_members.role` and the `admin` inherited from an instance-admin
   identity. The instance-admin flag is read from `authctx.Identity`, so
   **chat never imports auth**. A bot's is always `bot`: it is never an
   instance admin.
3. Refuses non-members who are not instance admins before the permission is
   even considered.
4. Consults `spaces.members_can_invite` only when it could matter — a
   member below admin asking for `invites.create` — so the common path is
   one query, not two.
5. Answers with a `PermissionDenied` whose message names the action in
   words ("you don't have permission to revoke other people's invites").

The check itself, `allowed(actor, action, membersCanInvite)`, is a pure
function over a table, which is what lets it be tested exhaustively rather
than through the RPCs. `canActOn(actor, targetRole)`, the rule for who
may act on whom, is pure too.

A few things only the app does, whatever a token holds: leaving a space
and reading, which is moving a read marker (`MarkChannelRead`,
`MarkThreadRead`, a post's own read) or marking activity read
(`MarkActivityRead`). `refuseToken` in the same file refuses every
credential but a session with the reason ("leaving a space needs the
app, not a token", "marking read needs the app, not a token"), and
`fromSession` is what a post asks before it moves its author's markers
([messaging.md](messaging.md#reads-and-unreads)).

Instance actions have the same two gates without a table lookup:
`authctx.Allows` checks the instance role and the credential, and the
instance and files modules wrap it as `requireAction`. Inheritance lives in
chat's `actorFor` alone — the file download handler asks chat
(`MayReadSpace`) rather than reading the instance role itself.

`Space` carries `my_permissions` — the space actions the caller holds,
already narrowed to the credential they called with — and `GetMe` carries
the same for the instance and the caller's own account. The UI hides a
control unless its permission is listed, rather than showing it and
failing, and it keeps no copy of this table: `web/src/core/permissions.ts`
only reads the list. `my_role` stays, for display and for who may act on
whom. A broadcast can't carry one person's list, so the client refetches
its spaces when its own role or a space's settings change. The server still
enforces; the client is just polite.

## Invites

**Every invite joins people as a `member`.** A link is a bearer credential
that gets forwarded and pasted, so it never carries more than that; an
admin is made from Members after they have joined, a deliberate act on a
known person. `CreateInvite` accepts an unset or `MEMBER` role and refuses
anything else with `InvalidArgument`, rather than quietly lowering it, so
nobody believes they handed out admin.

Invites made before admin invites were withdrawn may still store `admin`.
They are honoured until spent, capped at the creator's **current**
effective role when redeemed: a creator who has since been demoted or has
left the space should not still be minting admins through a code they
made earlier, so a stale admin invite quietly grants `member`. A bot
makes no invites; one it made before that rule grants `member` too.

Validity is evaluated at join time — not revoked, not past `expires_at`
(NULL = never), `use_count < max_uses` (NULL = unlimited) — so expiry needs
no sweeper and a revocation takes effect immediately.

**Listing a space's invites needs `invites.create`**, because seeing live
codes is as good as minting them. What the list holds follows
`invites.manage`: an admin sees every invite to the space, each with its
creator resolved; a member who may invite sees only their own. An
invite's optional label ("Tuesday book club") is for that list and never
shown to the person joining.

Each join through an invite is recorded (`invite_uses`), so the list can
say who came in on which one. Anyone may revoke an invite they created
and see who joined through it; for anyone else's that takes
`invites.manage`.

## Bans

`space_bans` — kicks that survive re-invite.

`BanMember` needs `members.manage`, follows the same hierarchy as a kick
when the target is still a member (the owner cannot be banned), and may
name someone who has already left. A bot is the exception to the last:
it bans members only, and someone who has left is not one. `UnbanMember`
and `ListBans` need `members.manage` and nothing else; a bot lists bans
and is refused an unban.
**Every join path consults it**: an invite redemption, and `JoinSpace`
by id for an instance admin.

A kick, a ban and a leave all disconnect the person from the space's
LiveKit rooms as well as deleting the row; see
[voice.md](voice.md#leaving-when-it-isnt-your-idea). All three read
the same in the person's private channels: "left", with no word of a
ban, so a ban is not announced in every channel they were in.

The reason is kept for the people who manage members. The banned person
sees only "removed and can't rejoin" — a moderation note is written for
moderators, and showing it to its subject changes what people are willing
to write.

## Blocks

`user_blocks` — personal, not a space power. Anyone can block anyone;
nobody needs permission to decide who may contact them.

While a block stands:

- Neither side can open or post in a direct message with the other, nor
  edit or react to anything already in it, nor vote on or close a poll
  there. Deleting your own message stays available.
- The conversation is hidden from the blocker's DM list.
- The blocked person's mentions, replies and DMs raise no activity for
  the blocker.

Their messages in shared channels are still sent to the blocker: hiding
them server-side would mean rewriting history for one reader, which breaks
reply threading and message counts for everyone else. The web app hides
them itself, from the block list it already holds (`useBlocked`, held by
the app shell from sign-in), so no request says who hid what and the
blocked person cannot tell:

- In a channel's timeline and in a thread, a message, a poll or a
  delivered reminder by someone blocked is a placeholder row, "Message
  from someone you blocked", one per message, with nothing of the row
  shown (`core/blocks.ts` decides, `MessageList/items.ts` makes the row).
  Other system rows about them (joined, left, renamed, pinned, poll
  closed) and a deleted root's placeholder are as before.
- **Show** opens that one message as its full row, marked "Blocked", and
  **Hide** puts the placeholder back. What is opened is held in memory by
  the list and forgotten on leaving the channel or the thread.
- A root by someone blocked keeps the line that opens its thread, with
  the server's reply count; the line's faces leave blocked people out.
  The thread panel draws the root as a placeholder too.
- The typing line leaves them out.
- A timeline draws no message until the block list has had its answer
  (`useBlockedLoaded`), so theirs never show for the length of a request
  on a cold load. A list that could not be fetched counts as answered,
  and everything shows.
- Not in a direct message: one with someone blocked is hidden whole, so
  a conversation's timeline hides nothing.
- Blocking or unblocking redraws open timelines at once: the rows follow
  the `["blocked"]` query.

Read markers, unread counts and bolding are untouched, and so are search
results, pins, quotes of their messages, their reactions and voice.

The mobile app hides them by the same rule (`core/blocks.ts`), from the
block list it holds per server, on its channel and thread screens: the
placeholder is a row kind of `core/grouping.ts`, **Show** is the whole
placeholder, and **Hide message** is in the opened row's long-press
menu (`mobile/README.md` → Screens and routes).

## Where destructive actions live in the UI

Role changes, kicks and bans are all reached from **Space settings →
Members**. The profile card is profile-only: message, report, block, and a
link to that tab. Block is the reader's own say about a person and
changes nothing for anyone else; Report only puts a case in the server
admins' queue and changes nothing for the person.

This is deliberate. A destructive action belongs next to the copy that
explains it and the list that shows its consequences, not one click from a
hover card where a misclick is cheap.

## Deliberately deferred

Per-channel permissions: who may post, pin or moderate differs by role
across the space, never channel by channel.

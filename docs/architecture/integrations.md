# Integrations: webhooks in, webhooks out, and bots

`internal/integrations` owns what the server talks to: incoming webhooks
(a URL the server hosts that posts into one channel), outgoing webhooks
(a URL somebody else hosts that the server POSTs signed events to), the
delivery log and the job that makes those POSTs, and the admin surface for
bots and the credentials that authenticate as them. This page is
what the code does.

## The shape

```
        incoming — synchronous, no queue            outgoing — a job per delivery

  appliance                                   chat.SendMessage
        │ POST /hooks/{token}                        │ publish
        ▼                                            ▼
  vendor adapter                                events.Bus   topic space:ID
        │ verify the hook's credential               │ subscribe
        ▼                                            ▼
  chat.SendMessage — the same one            a log row + a job per hook
        │  membership, mentions, blocks              │       lane = hook id
        ├──▶ 200 ok to the caller                    ▼
        └──▶ events.Bus ──▶ /ws ──▶ tabs      jobs dispatcher ──▶ POST ──▶ the log
                                                     │    0s · 5s · 30s · 2m, then dead
                                                     ▼
                                              the operator's endpoint
```

## Bots

A bot is a `users` row with `kind = 'bot'`, no password and never a
session; a member of the spaces an instance admin puts it in
(`AddBotToSpace`, `RemoveBotFromSpace`; bans hold, removal is a kick), so
authorship and mentions need no special case, and every member, author
and profile on the wire says which kind it is. Its role in every space
is `bot`, which nobody else holds and nothing changes
([permissions.md](permissions.md#the-bot-role)). Membership is set
on the bot and nowhere else: chat's `AddMember` refuses a bot, an
incoming hook is refused unless its bot is already in
the channel's space, and a bot's own token can't redeem an invite, leave
a space, create one, or open a direct message, whatever it was granted. A
hook never makes a bot: `CreateIncoming` requires `bot_user_id`, naming
a bot that is not deactivated, runs (its creator is not deactivated)
and is in the space, and refuses anything else on that field, so every
bot is made deliberately by the server admin it is tied to. It acts only through the credentials it holds
([identity.md](identity.md#bots-and-their-credentials)):

| Credential | Kind | Grant | Bound to | Presented as |
| --- | --- | --- | --- | --- |
| hook token | `incoming_hook` | `messages.post`, optionally `messages.notify_entire_channel` and `messages.post_announcements` | one channel | the path of `/hooks/{token}` |
| bot token | `bot_token` | actions on a space the minting admin holds there; never the server's, an account's, the owner's, or invites | one space the bot is in | `Authorization: Bearer stp_bot_…` |

The grant gates the credential and the bot's role gates the identity;
both must pass, checked by the same gates every request goes through.
The Bot role holds every action an admin's does and neither of the
owner's, so for those the grant alone decides. Some limits sit outside
the grant ([permissions.md](permissions.md#the-bot-role)): with
`members.manage` a bot kicks and bans members only, never an admin, the
owner, another bot or a server admin, and it never changes a role, adds
a person or unbans one; it never creates, lists or revokes invites; and
with `channels.manage` it never changes who is in a private channel. A
space's admins and owner kick or ban a bot as they would a member. A
hook token is refused as a bearer token everywhere, and a bot token is
refused in the hook path. Bot tokens are refused on `/ws`, but download
and upload files like a personal token
([files.md](files.md#serving)): no direct-message attachments, since a
bot never holds `dms.read`.

Only instance admins create or change any of this
(`instance.integrations.manage`), including the bot's names, its avatar
(`FileService.UploadBotAvatar`) and its bio (`UpdateBot`), which shows on
the bot's profile card so a reader can tell what it does; a bot token
can't edit any of them. Every bot records the admin who created it and
runs only while that person is an active server admin; a bot, a token
and a webhook each return their creator
([identity.md](identity.md#a-bots-creator)). Deactivating a bot is
permanent. Deleting a hook or revoking a token
removes a credential, never the member, and never deactivates the bot: a
bot left holding no credential stays active and idle, and only
`DeactivateBot`, or its creator being deleted or demoted, deactivates
one. A bot token is minted for one space the
bot is in (`CreateBotToken` takes `space_id`), and the bot leaving that
space ends it: the token's bound is tied to the membership row and goes
with it, in the removal's own transaction. `RemoveBotFromSpace`, a kick
and a ban all go through chat's one removal path, which then asks auth
through chat's `BotTokens` port to delete the dead tokens;
`AddBotToSpace` does the same before a bot that is not in the space
joins, and the sweep catches the rest ([identity.md](identity.md#bots-and-their-credentials)). Bots are refused as direct-message targets and left out of
the candidates list. A deleted channel or space cascades its hook rows,
and a deleted space a token's bound; the sweep revokes the credentials
the hooks pointed at and the tokens that no longer name a space their
bot is in. A bot posts in an
[announcement channel](messaging.md#announcement-channels) only when
its credential carries `messages.post_announcements`, and files a
message report only with `messages.report`
([permissions.md](permissions.md#actions-asked-of-bots-alone)).

### What a bot may do, on its profile

`GetBotAccess(bot_user_id)` is the one read of a bot's access outside
Server admin, for the bot's profile. It answers, for each space the bot
is in where the caller is an admin or the owner (a server admin: every
space it is in), the permissions of the bot's tokens bound to that space
combined, and the channels its incoming hooks that are on post into
there, each with the hook's name; and the bot's creator, whether it is
stopped and when it was deactivated. Token names, who minted each and
when it was last used stay in `ListBots`. Integrations asks chat through
`SpaceAccess.HeldSpaceActions` whether the caller holds
`members.manage` in the space, which the role table gives to admins and
the owner; the caller's credential must cover `space.read` there too.

A server admin sees every space the bot is in only when their
credential carries `instance.integrations.manage`, as `ListBots` asks;
otherwise their server role is set aside for the question and they are
judged by their role in each space, like anyone else. Webhooks follow
`ListWebhooks`: anyone but such a server admin sees only those into
channels they can read, never one into a private channel they are not
in.

Nobody else in a space sees a bot's permissions. A space the caller
does not oversee is left out, and a caller who oversees none of the
bot's spaces gets an empty response: the same bytes as for an account
that is a person or does not exist, so the call can't tell anyone which
accounts are bots. A bot and a webhook may not call it. The procedure
needs `space.read`, the grant behind the member list the profile is
built from, so a personal token that reads spaces may ask as its person
would.

## Incoming

`POST /hooks/{token}` verifies the token, coerces the body, puts the bot
and the hook's credential on the context and calls chat's `SendMessage`
through the `Poster` port, after the app adapter runs the credential gate
the interceptor would have. There is no second write path: membership,
blocks, mentions and the `@channel` refusal apply as they do to anyone.

A hook into a private channel needs its bot in that channel, so creating
one adds the bot (`AddBotToChannel`), for a caller who is in the channel
themself. A create that fails takes the bot back out unless another of
its hooks posts there. The channel's people see both: putting the bot in
records a [system message](messaging.md#system-messages) by the person
making the hook naming the bot as added, and taking it out records the
bot as having left, so a failed create leaves the two rows behind.

| Body | Read from |
| --- | --- |
| `text/plain`, or anything that isn't JSON | verbatim |
| JSON with `text` (Stoop's own shape; Alertmanager, Grafana, most CI) | `text`, then `attachments[].title` and `.text` |
| JSON with `content` (Uptime Kuma, the `*arr` stack) | `content` |

`username`, `icon_emoji`, `icon_url` and `blocks` are accepted and
ignored. Text over the message limit is cut to fit with an ellipsis.

### Mentions

Only a token mentions anyone, from a hook or a bot as from a person:

| Mention | Write |
| --- | --- |
| A person | `<@u:ID:handle>` |
| A group | `<@g:ID:handle>` |
| Everyone in the channel, everyone online | `@channel`, `@here` (needs the grant below) |
| A link to a channel (tells nobody) | `<#ID:name>` |

Plain `@handle` is text and reaches nobody. Copy a token from the app:
*Copy mention* on a person's card, or on a group's row in Space settings
→ Groups. The handle part may be anything of 3–32 `[a-z0-9_]`; the
server replaces it with the current one. A token for someone who can't
read the channel, a group in a private channel, or any token inside
`code`, a spoiler or a link's words, is posted as its handle and
reaches nobody ([messaging.md](messaging.md#mentions)). A channel link
is kept only in a public channel and only to a public text channel of
the same space; any other is posted as `#name`
([messaging.md](messaging.md#channel-links)).

Messages read back the same way: `content` over the API and in outgoing
`data` carries the tokens. The handle in a token is the one current when
the message was saved; for the current name, look the ID up with
`GetMember`, or `ListGroups` for a group (both need `space.read`).

| Situation | Answer |
| --- | --- |
| Posted | `200 ok` |
| Unknown, revoked or disabled token; incoming turned off | `404` |
| Body empty after coercion | `400` |
| The bot may not post there (kicked, banned) | `403` |
| Over `STOOP_WEBHOOK_RATE_LIMIT` for this hook (default 60 a minute) | `429` + `Retry-After` |
| Body over 256 KB | `413` |
| Sent by a Stoop delivery worker (`User-Agent: Stoop/…`) | `403`, so a hook pointed at this server can't loop |

A hook whose bot has left its space, by any path, reads and is stored as
off with the reason "the bot was removed from this space": removal from
the bot's settings turns it off at once, a kick or a ban is caught by the
list on read and by the sweep on its timer. Adding the bot back doesn't
turn the hook on again; the admin does, and *Turn on* is refused while
the bot is out.

Ticking *may use @channel and @here* on a hook grants
`messages.notify_entire_channel` to that hook's own credential, and
unticking takes it away. Nothing else changes: the Bot role holds the
action already, so the bot's role stays `bot` and its other hooks, which
lack the grant, still post `@channel` as plain words.

The second option, `post_announcements` on `CreateIncoming` and
`UpdateIncoming`, grants `messages.post_announcements` in the same way:
a hook posts into an announcement channel only with it. Without it the
post is refused with 403 and "this token isn't allowed to post in
announcement channels", the answer the sender gets and the one place a
hook's failed post shows. Each option in an update changes only its own
grant. A channel made an announcement channel after a hook into it
exists does not fail and does not change the hook: the hook stops
posting until an admin ticks the option. The webhook list carries what
the app needs to say which hooks those are: each hook's channel and its
`permissions`, beside the channel's `post_policy` the app already has.
The upgrade to this version gave every existing hook into an
announcement channel the grant, so those kept posting; a hook into an
ordinary channel was not given it.
Rotating a hook mints a new credential with the old one's grant and
revokes the old one; a hook that was off stays off, unless it was off only
because its token was revoked, which rotating is the remedy for (the grant
went with the token, so it comes back post-only). A create that fails
part-way takes back the credential it minted.

## Outgoing

An outgoing hook holds a URL, a raw signing secret, a set of event types,
an optional channel filter and, for `message.mentioned`, the bot whose
mentions it watches for. A goroutine and two job kinds that never
share work:

- **The subscriber** watches the `space:ID` topic of every space with an
  outgoing hook and translates events to the catalogue below. When an
  enabled hook in the space wants the event, it queues one
  `fan_out_webhook_event` job in the space's lane; that insert is all it
  writes, so it keeps up with the bus. Direct messages and private
  channels publish to user topics and never reach it: an outgoing hook
  carries nothing from either.
- **The `fan_out_webhook_event` job** (`FanOutWebhookEvent`) reads the
  space's hooks again and, per matching hook, takes the hook's next
  `Stoop-Sequence`, renders a self-contained envelope, writes a log row
  and queues a `deliver_webhook` job in the hook's lane, all in one
  transaction: a failed attempt leaves nothing and its retry starts over.
  A delivery's id is derived from the bus event's id and the hook's, so
  a fan-out run again after it committed skips the hooks it already
  queued, and a receiver never sees one event under two ids.
  The space's lane keeps each hook's sequence in message order. The
  lane's sequence is the event's time in nanoseconds, moved past the
  previous one so it never goes back.
- **The `deliver_webhook` job** (`DeliverWebhook`, run by the jobs
  dispatcher) makes one POST with a 10 s timeout and writes what the
  receiver said to the log row. The lane keeps one delivery per hook in
  flight, in sequence order; a retry waiting on its backoff holds the
  lane.

| Type | `data` |
| --- | --- |
| `message.created`, `message.updated` | `chat.v1.Message` |
| `message.mentioned` | `chat.v1.Message`: a created message that directly mentions the hook's bot |
| `message.deleted` | `{channel_id, message_id}` |
| `member.joined` | `chat.v1.Member` |
| `member.left` | `{space_id, user_id, reason}` |
| `channel.created` | `chat.v1.Channel` |
| `channel.deleted` | `{space_id, channel_id}` |
| `webhook.test` | `{}`, from the Test button |

A hook takes an event when its types hold the event's type and, if the
hook has a channel filter and the event a channel, the two match
(`hookEventType`, read by the subscriber and by the fan-out).

`message.mentioned` is not an event of its own on the bus: it is a
`message.created` that names the hook's bot, so a receiver that only
answers when spoken to need not take every message in the space and
discard most of them. The hook stores the bot
(`outgoing_webhooks.mention_user_id`, `OutgoingWebhook.mention_user_id`);
`CreateOutgoing` and `UpdateOutgoing` refuse the type without an active
bot that is a member of the hook's space, checked when the bot is picked,
and store no bot on a hook without the type. What counts:

- **A direct mention only**: the message's saved `content` holds a whole
  `<@u:ID:handle>` token for the bot and the bot is in
  `mention_user_ids`. Chat saves a token that reaches nobody (in code, a
  spoiler or a link's words, or for someone who can't read the channel)
  as its plain handle ([messaging.md](messaging.md#mentions)), so a whole
  token left in `content` is a mention the message shows. `@channel` and
  `@here` put the bot in `mention_user_ids` without a token and do not
  count; a group can't include a bot. One allowance: with `@here` the
  list holds only who was online, which a bot never is, so there a whole
  token for anyone but the author counts. The subscriber reads this off the
  event it already holds (`directMentions`) and puts the people named on
  the fan-out job's arguments, so matching costs no query.
- **A message being created**, never an edit that adds the token, and
  never a [system message](messaging.md#system-messages). The author is
  not in `mention_user_ids`, so a bot naming itself fires nothing.
- **Where outgoing hooks already see**: public channels, and the hook's
  channel filter applies.
- **One delivery per message per hook.** A hook with both
  `message.created` and `message.mentioned` gets the message once, typed
  `message.created`; a hook with `message.mentioned` alone gets it typed
  `message.mentioned`, in the envelope, `Stoop-Event` and the log, and
  only when its bot is named. The delivery's id is derived the same way
  under either type.
- A bot that later leaves the space, is deactivated or is stopped
  (its creator is deactivated) stays on the hook, the trigger does not
  fire, and nothing turns the hook off. A bot
  outside the space can't read the channel, so chat saves its token as
  text. A deactivated or stopped bot keeps its memberships and chat
  still records the mention, and the server sends the delivery with no
  credential of the bot's, so the fan-out asks auth whether the bot
  runs through the `BotIdentities` port (`mentionBotsActive`), before
  its transaction opens and only for an event with direct mentions, and
  skips a hook that would get `message.mentioned` when it does not. A
  stopped bot's trigger fires again once its creator is reactivated.
  A `message.mentioned` delivery records the bot whose mention made it
  (`webhook_deliveries.mention_user_id`, and the job's arguments), and
  is asked the same of that bot at each attempt (`tryDelivery`),
  whatever the hook has been changed to name since: when the bot no
  longer runs it is not sent and ends dead with "the webhook's bot is not
  running", which does not count toward disabling the hook; a read
  that fails is retried without using up a try. `RedeliverDelivery`
  refuses such a delivery ("this webhook's bot is not running") until
  the bot runs again.
  The subscriber does not ask, so it may queue a fan-out that delivers
  nothing; a failed read fails the fan-out, which is retried.

A [system message](messaging.md#system-messages) (a row that records
an event, such as a rename, with `Message.event` set) is not something a
person wrote, which is what a receiver of `message.*` expects, so the
subscriber drops its `MessageCreated` and `MessageUpdated`; a hook never
receives one, a [poll](messaging.md#polls) included: not the poll, a
vote on it, its closing or its closing row. Nor an
[event](messaging.md#events): not its card, an answer to it, or a line
about it. A delete carries no event to
tell it apart, so when a
moderator deletes a system row in a public channel the hook gets a
`message.deleted` for a message it never received. So does deleting a
pinned message there: its pin rows go with it, and the hook gets the
message's `message.deleted` and then one for each of those rows. A
deleted poll is the same: a `message.deleted` for the poll, then one
for each pin row and for its closing row, none of which the hook was
ever sent, and so is a deleted event's card with the lines about it. That
is accepted; a receiver should ignore a delete for an id it does not
hold.

The body is `{id, type, ts, instance, space: {id, name}, data}` with
`data` as protojson of the existing protos. Headers: `Stoop-Event`,
`Stoop-Delivery` (stable across attempts), `Stoop-Sequence`,
`Stoop-Attempt`, and `Stoop-Signature: t=<unix>,v1=<hex>` where `v1` is
HMAC-SHA256 with the secret over `<t>.<body>`.

Attempts run at 0 s, 5 s, 30 s and 2 min (`DeliveryBackoff`), then the
delivery is dead. A try that can't read the hook or
the outgoing switch sends nothing and spends no attempt (`NotSent`, handed
back to the jobs module). Any 2xx acks. `410 Gone` disables the hook. `429` honours
`Retry-After` up to the ladder's end. A 3xx is a failure and is never
followed. Twenty consecutive dead deliveries disable the hook with a
reason. A dead item keeps its body and can be sent again from the log;
a delivered one has its body cleared. Finished rows are swept after
`STOOP_WEBHOOK_DELIVERY_RETENTION` (default 7 days).

The promise is **at-least-once, best effort, with detectable loss**: a
receiver dedupes on `Stoop-Delivery` and reads a gap off
`Stoop-Sequence`, then closes it by re-reading with a bot token
(`ListMessages(after_id=…)` for messages; `ListMembers` and
`ListChannels` for the rest). Hard-deleted messages are unrecoverable.
Reading history is not filtered like the hooks are: a bot or personal
token that reads `ListMessages` or `ListChanges` receives system rows in
their places, with `event` set and no text of their own (a
[poll](messaging.md#polls) has its question in `content`, a
[reminder](messaging.md#reminders) its text, and an
[event](messaging.md#events)'s card and lines its title), and should
skip what it does not want. A token that may post may also call
`CreatePoll`, `SetPollVote`, `ClosePoll`, `CreateReminder`,
`DeleteReminder`, `CreateEvent`, `SetEventResponse`, `UpdateEvent` and
`CancelEvent`, each under the rules a person's own call meets. `ListEvents` needs a token
that reads the whole space, as `SearchMessages` does: one bound to a
channel is refused. A reminder a bot token sets
records that token and is checked against it when due: what the token
carries then (`messages.post`, `messages.post_announcements` in an
announcement channel, and `messages.notify_entire_channel` for
`@channel` and `@here` to count) and whether it still reaches the space
decide, and revoking or replacing the token deletes the reminders it
set ([messaging.md](messaging.md#reminders)). An event a bot token
makes or changes records that token in the same way, and its start line
is posted only if the token could post it then
([messaging.md](messaging.md#events)). A personal token's reminder
keeps what that token held when it set it.

## Deliveries as jobs

`webhook_deliveries` is the delivery log the Integrations page reads:
one row per delivery with the hook, event, sequence, body, attempts,
status code, error and when it finished. The receiver's reply is not
kept: a refusal (a status outside 2xx) logs it at info level with the
delivery id. The fan-out inserts
it pending; the performer rewrites it after every attempt and
clears the body once a receiver accepted. The queue is the jobs module's
([runtime.md](runtime.md#background-work)): the job's arguments carry
the delivery id, the hook id, the event, the sequence and the body, so
the performer never reads the log to deliver, and the hook id is the
lane.

The module reaches the queue through its `Jobs` port: `EnqueueInLane`
from the subscriber; `EnqueueInLaneTx` from the fan-out, the Test button
and Send again, inside the transaction that writes the log row;
`DiscardLane` when a
hook is deleted, since the `jobs` table carries no foreign key to the
hook. `DeliverWebhook` answers with a `DeliveryResult` (delivered, dead,
or retry after a chosen wait) that `internal/app` maps onto the
dispatcher's outcomes; the module never imports `jobs`. A delivery
found queued while outgoing is off is dead with that reason, and Send
again works once the switch is back on.

The log row keeps its job's id. A job can end without the performer
finishing the row (a lease lapsed on the last attempt), so `sweep_hooks` finishes an unfinished row older than
five minutes whose job is discarded or gone as dead with the reason: Send
again works on it and it counts toward the twenty.

## Egress

Every server-side request to a URL somebody chose goes through
`internal/netguard`: resolve the name, check every address, dial the
address checked. Public addresses always; RFC1918, loopback and CGNAT
only when `webhooks_allow_private_targets` is on; link-local, including
the cloud metadata address, never, and nor are the IPv6 ranges that carry
an IPv4 address inside them (IPv4-compatible, NAT64, 6to4). A target is checked when a hook is
saved, and a hook whose target the policy refuses at delivery time is
disabled with a reason. Link previews use the same guard with their own
setting, and can be sent through a proxy with the same checks
([messaging.md](messaging.md#through-a-proxy)).

## Switches

`webhooks_incoming`, `webhooks_outgoing` and
`webhooks_allow_private_targets` are instance settings (on, on, off by
default), and `STOOP_WEBHOOKS=false` is the floor under all three. With a
direction off nothing is deleted: hooks answer 404 or wait, a delivery
already queued is dead with the reason and can be sent again once the
switch is on, and the settings page says so.

## Who sees what

| Level | Controls | Sees |
| --- | --- | --- |
| Instance admin | everything, from Space settings → Integrations and Server admin → Integrations | everything but a token or secret after the moment it's shown |
| Space owner or admin | removing a bot from the space (a kick or a ban), never its role | the member's view, and on a bot's profile what it may do in the space (`GetBotAccess`) |
| Member | nothing | the space's hooks: name, channel, grant, fingerprint, who created it, and an outgoing hook's host only. Not a hook that names a private channel they are not in |

Secrets appear once: `CreateIncoming`, `CreateOutgoing`, `RotateSecret`
and `CreateBotToken` are the only responses that carry one. Every read
answers with the last four characters.

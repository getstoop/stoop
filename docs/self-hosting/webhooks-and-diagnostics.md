# Webhooks and diagnostics

## Bots

A bot is an account for something that is not a person: an alert relay,
a shared assistant, a script. It posts under its own name, marked as a
bot, and it is a member of the spaces it is put in. A bot has no
password and never signs in; it acts through a bot token or a webhook.

**Only a server admin** makes a bot, adds it to a space, gives it tokens
and makes webhooks for it. The bot, its spaces and its tokens are under
Server admin → Integrations (the bot's own page opens from *Open* on its
row); its webhooks are under each space's settings → Integrations. Any
server admin can manage any bot.

**A bot works only while its owner is an active server admin.** A bot's
owner is the server admin who created it. The app does not explain
this rule, so this page does. A webhook can be made only for a
bot that is running.

| What happens to the owner | What happens to their bots |
| --- | --- |
| Their account is deleted | Deactivated for good. |
| They stop being a server admin | Deactivated for good. Making them an admin again brings nothing back. |
| They are deactivated | The bots stop, and start again when the person is reactivated. |

**A stopped bot** shows as *Stopped*, with "This bot's owner is
deactivated", in the bot list under Integrations and on the bot's page.
Its tokens and webhooks are kept but refused, and work again when its
owner is reactivated. What falls due in the meantime is lost: a reminder
the bot set that comes due is dropped for good, an event of its that
starts gets no start line, ever, and a mention of the bot that one of
your outgoing webhooks would send is not sent.

**Deactivating a bot is permanent.** It cannot be reactivated, and the
app offers no way to try. It happens in three places: *Deactivate* on a
bot's row in the bot list under Integrations, *Deactivate* on the bot's
own page, and *Deactivate* on the bot's row on the Accounts page. It
also happens when its owner is deleted or stops being a server admin.
All of its tokens stop for good. Its webhooks stay in the list, no
longer posting, and cannot be rotated: delete them. A bot that must come
back is created again; the old handle stays taken and its messages stay
under it. To pause a bot you can bring back, revoke its tokens and turn
its webhooks off instead.

A bot cannot be handed to another admin. A bot that has to outlast its
owner should be made by the admin who will stay.

**In a space, a bot's role is always Bot** and cannot be changed. The
role gives a bot nothing by itself: what it may do is what its token
carries. A space's admins and owner can still remove a bot or ban it.
That ends its tokens for that space and turns off its webhooks there.
Removal also takes the bot out of every private channel it was in.
Adding the bot back restores none of this: make its tokens again, turn
the webhooks on by hand, and add the bot to each private channel again.
A webhook into a private channel cannot post until you do.

A space's admins and owner (and server admins) can see on a bot's
profile what it may do in their space. Other members cannot.

**A bot token** (`stp_bot_…`) works in one space only, the one you pick
when you make it. It never expires, and it carries only the permissions
you tick: none are ticked to start with. It cannot be changed
afterwards. To change what a bot may do, make a new token, then revoke
the old one. A bot in two spaces needs a token for each. Ticking an
option ticks the one it needs. These are the options, in the order the
form shows them:

| Permission | What it lets the bot do |
| --- | --- |
| Read messages | See the space's channels and members and read what it can see in them. |
| Post messages | Post, reply, react and send files in channels; make polls, reminders and events; edit and delete its own messages. |
| Post in announcement channels | Post in a channel where only admins post. Needs *Post messages*. |
| Mention @channel and @here | Have @channel and @here in its posts notify people. |
| Join voice | Join the space's voice channels. Only a program that speaks the voice protocol can use it; `stoop-mcp` does not. |
| Report messages | Report a message it can read, as a member can. Needs *Read messages*. |
| Delete other people's messages | Moderate other people's messages. It is the most sensitive permission here; see below. Also tick *Post messages*. |
| Remove and ban members | Remove and ban members, see who is banned, and manage mention groups. |
| Manage channels | See every channel in the space, private ones included; create, rename, reorder and delete channels; pin messages; turn announcement mode on and off; set topics. Also tick *Read messages* to see who is in a private channel. |
| Change space settings | Change the space's name, icon, description, whether members can create invites, whether voice is on, and its default channel. |

**Delete other people's messages** gives a bot a moderator's reach. It
can delete anyone's messages and whole threads, cancel other people's
events and delete their cards, close their polls, and remove link
previews from their messages. It can also list the space's message
reports and resolve them. A report carries the reported text, even from
a private channel the bot cannot read, and who reported it and why.
In a private channel it is not in, it cannot act on a message directly,
but it can still resolve a report about one, and removing the reported
message that way works.
Deleting a message, removing a link preview, closing a poll and
cancelling an event also need *Post messages* on the token, and in an
announcement channel *Post in announcement channels* too. Deleting a
thread and the reports need only this permission. Tick it only for a bot
you trust with that.

**Manage channels**: turning announcement mode on or off, and renaming
an announcement channel, changing its topic or pinning there, also need
*Post messages* and *Post in announcement channels* on the token.

**What a bot can never be given**, whoever makes the token: invites,
anything on the whole server, anything about an account's sign-in. **What
a bot can never do**, even with *Remove and ban members* or *Manage
channels*: change anyone's role, add people to a space, unban anyone,
change who is in a private channel, or remove or ban an admin, the
owner, another bot or a server admin. Nothing on a bot token reaches direct
messages.

A reminder a bot set answers to the token that set it. Revoke that
token and the reminder is gone. An event's start line answers to the
token that last changed the event, or made it if it was never changed.
Revoke that token and the event stays, but posts no start line.

## Webhooks

**To post into a channel from another tool**, open the space's settings →
Integrations, choose *New incoming webhook*, pick the channel and the bot
it posts as, and paste the URL into the tool. A webhook is always made
for a [bot](#bots) that already exists and is in the space: a server
admin makes it and adds it to the space from Server admin →
Integrations, and only a server admin makes the webhook. Anything with a
webhook URL field works as is, and so does curl:

```sh
curl -d 'disk is full' https://chat.example.com/hooks/stp_hook_…
```

The URL posts into that one channel as a bot and can do nothing else.
Treat it like a password: anyone with it can post there. Rotate it from
the same page if it leaks. For a private channel, be in the channel
when you make the webhook; its bot is added to the channel.

In the space's webhook list, a webhook into an announcement channel has
an *Announce* switch ("may post in the channel") beside *Notify all*;
the same option is *May post in #channel* when you make a webhook into an
announcement channel, where it starts on.
Without it the webhook shows *Not posting* with the reason
"Announcement channel", and the sender gets a 403 that says the token
isn't allowed to post in announcement channels. Making a channel an
announcement channel lists the webhooks that will stop and asks first;
turn *Announce* on for each to let it keep posting. *Notify all* (*May
use @channel and @here* when you make the webhook) lets @channel and
@here in its posts notify people; without it they are posted as plain
words.

**To have Stoop call your own endpoint** when something happens, choose
*New outgoing webhook*, give it the URL and tick the events. Each event
is a JSON POST signed with the secret shown once at creation. Nothing
from a private channel or a direct message is sent. Verifying
it, in Python:

```python
import hmac, hashlib, time
t, v1 = (p.split("=")[1] for p in headers["Stoop-Signature"].split(","))
mine = hmac.new(secret, f"{t}.".encode() + body, hashlib.sha256).hexdigest()
assert hmac.compare_digest(mine, v1) and time.time() - int(t) < 300
```

**To have a bot answer when it is mentioned**, tick *A message mentions*
and pick the bot, which must already be in the space. Your endpoint then
gets a `message.mentioned` event only for a new message that @mentions
that bot by name, with the message as its `data`; `@channel` and `@here`
do not count, and nor does an edit. Reply with the bot's own token
(`SendMessage`) or an incoming webhook that posts as the same bot. If you
also tick *A message is posted*, every message arrives once as
`message.created`, the ones that mention the bot included.

Deliveries retry four times over two and a half minutes and then stop;
the page shows each hook's log and lets you send a failed one again.
`Stoop-Sequence` counts up per hook, so a receiver can tell when it
missed one. A receiver that answers `410 Gone`, or fails twenty times
in a row, turns the hook off until you turn it back on.

**A target on your LAN** (a Home Assistant box, a script on another
machine) is refused until you tick *Allow private targets* on Server
admin → Integrations. The cloud metadata address and link-local ranges
are never reachable. Your own scripts should use a personal token
against the API rather than a webhook; a program that can set a header
should use a bot token, made for one space from the bot's own page
(Server admin → Integrations, then *Open* on its row). A token can't be
changed: to change what the bot may do, make a new one and revoke the
old. Never paste a bot token into someone else's appliance: a hook URL
can only post, a bot token can do everything it was given in its space.

To let an AI assistant read or post with a token, see
[Connecting an AI assistant](mcp.md).

**To reply in a thread** from a script, call `SendMessage` with
`threadRootId` set to the id of the thread's first message: the `id`
`SendMessage` returned when you posted it, a message's `id` from
`ListMessages`, or the `t=` value in a *Copy link to thread* URL. Add
`"alsoSendToChannel": true` to show the reply in the channel as well. A
hook URL always posts into the channel.

`STOOP_WEBHOOKS=false` turns the whole feature off without deleting
anything; the two direction switches on the admin page do the same per
direction.

## Diagnostics

**When something feels slow or broken**, open Server admin → Diagnostics.
It is read-only and refreshes every 5 s while it is open; a dot on the nav
entry means a health row is at warn or danger.

| Panel | Answers |
| --- | --- |
| Health | Is each dependency up: Postgres, LiveKit, file storage, the public address, webhook deliveries, the sweeps, the job runner. An *off* row is something you have not configured, not a fault. Each row links to the tab that fixes it. |
| Right now | Connections, people online, people in voice, requests per minute, slow consumers dropped, each with its last fifteen minutes, and the webhook queue as it is now. |
| Database | The connection pool, ping, database size, backends, the oldest open transaction, and the Postgres and schema versions. |
| Requests | Calls, errors and p50 / p95 / max per procedure over the last 5 minutes. Since-start totals are on the metrics endpoint. |
| Background work | Every sweep: when it last ran, how long it took, what it removed, when it is due. |

Reading it:

| They say | Look at | What it tells you |
| --- | --- | --- |
| "Voice is choppy" | Health: LiveKit, then Hosting | Unreachable means the sidecar. Reachable with people in rooms means media, not Stoop: TURN, the network, or the host itself. |
| "Messages take ages to load" | Requests, then Database | A high p95 on `ListMessages` with pool waits means Postgres is saturated. A high p95 with an idle pool means the query itself, or the disk. |
| "My webhook stopped firing" | Health: Webhooks, then Integrations | Dead-lettered with a 5xx is the receiving end. Queued with the oldest waiting for minutes is the job dispatcher; the Webhooks queued tile shows the backlog. |
| "People keep dropping" | Right now: Connections, Slow consumers dropped | A sawtooth in connections with drops climbing means the server is falling behind on fan-out. Flat drops with a sawtooth means their network or the proxy in front. |
| "Uploads fail" | Health: File storage | Volume full, quota reached, or the directory is not writable after a restore. |
| "It was fine yesterday" | Copy report | Paste it into an issue. |

On the Database panel, *Pool in use N of M* is connections busy right
now out of the most Stoop will open; M is `STOOP_DATABASE_POOL_MAX`.

**Copy report**, at the top of the tab, puts everything on the page into
one JSON document. It is what to paste into a bug report; it holds no
message content and no secrets.

**To scrape it with Prometheus**, make a personal token on your Profile →
Security page with *View server administration* ticked, then:

```sh
curl -H 'Authorization: Bearer stp_pat_…' https://chat.example.net/metrics
```

```yaml
scrape_configs:
  - job_name: stoop
    scheme: https
    static_configs:
      - targets: ["chat.example.net"]
    authorization:
      credentials: stp_pat_…
```

`stoop_health{check="…"}` is 0 ok, 1 warn, 2 danger, 3 off, so an alert
on `stoop_health >= 2` is the whole rule. Everything else on the endpoint
is what the tab shows: the gauges, `stoop_rpc_*` per procedure, and the
jobs. A request without a token gets 401; one whose account is not an
admin gets 403. Numbers live in memory and start over with the process;
history is the scraper's job.

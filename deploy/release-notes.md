Stoop 0.33.0

Stoop 0.33.0 is still a beta: the API and schema may change between
minor versions. It upgrades in place from 0.32.0. **It is a contract
release: `stoop upgrade rollback` cannot take it back to 0.32.0.** Four
of its migrations change or drop what 0.32.0 reads, and the schema
floor goes from 70 to 97, so 0.32.0 and every earlier release refuse to
start against the result. `stoop upgrade` says so before it starts, and
the way back is the backup it takes. Check 0.32.0 is working before you
upgrade.

Three things change at the upgrade on any server with bots or webhooks,
and need doing again by hand afterwards:

- **Incoming webhooks are removed.** Every hook URL (`POST /hooks/…`)
  stops working at the upgrade. Outgoing webhooks are unchanged.
- **Every bot token is revoked.** A bot token now works in one space;
  make new ones, one for each space a bot works in.
- **Every bot gets an owner**, and runs only while that person is an
  active server admin.

The details are under "For operators".

**What's in it.**

- **Bots, reworked around what their tokens carry.** A bot is an
  account for something that is not a person: an alert relay, a shared
  assistant, a script. What it may do is now what its token carries,
  in one space, and nothing else.
  - **The Bot role.** In a space, a bot's role is always Bot. It cannot
    be changed, and it gives the bot nothing by itself. Member lists
    say Bot, with no role control, and list bots after people. A
    space's admins and owner can still remove or ban a bot.
  - **What a bot never does**, whatever its token carries: change
    anyone's role, add people to a space, create or manage invites,
    unban anyone, change who is in a private channel, or remove or ban
    an admin, the owner, another bot or a server admin. A bot never
    owns a space, and is never notified of reports.
  - **A bot token works in one space**, picked when it is made, and
    carries only the permissions ticked: none are ticked to start
    with. A bot in two spaces needs a token for each. A token cannot
    be changed afterwards: make a new one and revoke the old. Removing,
    kicking or banning the bot ends its tokens for that space at once,
    and adding it back restores none of them. Revoking a bot's last
    token no longer deactivates it: a bot with no token stays active
    and idle.
  - **Two new permissions** a bot token must carry: *Post in
    announcement channels* (with *Post messages*) and *Report messages*
    (with *Read messages*). Before, any bot that could post could post
    in an announcement channel, and any bot that could read could
    report. People and personal tokens are unchanged; a personal token
    cannot carry either.
  - **Every bot has an owner**: the server admin who created it. Only
    an active server admin can create a bot. If the owner is
    deactivated, their bots stop: their tokens are kept but refused,
    and what falls due meanwhile is lost (a reminder the bot set, an
    event's start line, an outgoing webhook's mention of the bot). They
    start again when the owner is reactivated. If the owner's account
    is deleted, or they stop being a server admin, their bots are
    deactivated for good. A deactivated bot can never be reactivated;
    to pause one you can bring back, revoke its tokens instead. A bot
    cannot be handed to another admin, so a bot that has to outlast its
    owner should be made by the admin who will stay.
  - **A bot's reminders and event start lines answer to its token.** A
    reminder a bot sets is deleted with the token that set it, and is
    posted only if that token may still post there when it falls due.
    An event's start line is posted only while the token that last
    changed the event, or made it, may post it.
  - **Server admin → Integrations** lists each bot with who created it
    and whether it is Active, Stopped or Deactivated, and opens a page
    for each bot: per space, its tokens and what it is sent when
    mentioned, with ways to add it to another space, remove it from
    one, edit it and deactivate it. New bot is one path in three steps:
    who it is, one space with its permissions and the token's name, and
    the token, shown once. New token groups the permissions as Reading,
    Posting, Reporting, and Moderation and management, and ticking an
    option ticks what it needs.
  - **A bot's profile** shows a space's admins and owner, and server
    admins, who created the bot and what it may do in each space they
    share; a stopped or deactivated bot says so. Other members see its
    name and description, as before.
  - **Confirmations name the bots that go too**, when you delete your
    own account, remove a server admin or deactivate someone.
    Deactivating a bot says it cannot be undone.
  - **In the mobile app**, a bot's profile shows the same to the same
    people, and member rows say Bot.
- **Incoming webhooks are removed.** A hook was the one credential
  granted by the channel it pointed at rather than by what its holder
  may do, and it did not fit the bot model above. Gone: the
  `POST /hooks/{token}` endpoint and every hook URL, the Incoming card
  in Space settings → Integrations, the switch for incoming webhooks in
  Server admin, and the `STOOP_WEBHOOK_RATE_LIMIT` setting. A tool that
  can only post to a URL now needs a small relay you run beside it,
  which posts through the API with a bot token. Outgoing webhooks are
  unchanged. Making a channel an announcement channel from Space
  settings no longer asks first: that confirm only listed the hooks it
  would stop.
- **Outgoing webhooks: "A message mentions".** A new trigger,
  `message.mentioned`, fires when a newly posted message directly
  mentions the bot picked on the hook (`<@u:ID:handle>`), so a bot that
  answers mentions no longer has to take every message in the space.
  `@channel`, `@here`, group mentions, edits and system messages do not
  fire it. A hook with both triggers gets such a message once, as
  `message.created`. A bot that leaves the space, or stops, or is
  deactivated stops firing it, and the hook is not disabled. As before,
  nothing from private channels or direct messages is sent.
- **stoop-mcp: an AI assistant on your server.** A separate program
  that lets an AI assistant read your Stoop server, and post to it if
  you allow that. It speaks the Model Context Protocol over stdio: it
  runs on your own computer, your assistant's MCP client starts it, and
  it calls your server's existing API with a personal or bot token
  (`STOOP_URL`, `STOOP_TOKEN`). The server needs nothing new.
  - **18 tools.** Nine read: `whoami`, `list_spaces`, `list_channels`,
    `list_direct_messages`, `find_member`, `read_channel`,
    `read_thread`, `search_messages` and `view_attachment` (an image
    posted in a message, PNG, JPEG, GIF or WebP up to 5 MB). Nine write,
    and are offered only with `STOOP_MCP_WRITE=true`: `send_message`,
    `add_reaction`, `open_direct_message`, `edit_message` and
    `delete_message` (its own messages only), `create_poll`,
    `create_reminder`, `create_event`, and `send_file`, which also needs
    a folder named in `STOOP_MCP_UPLOAD_DIR` and sends only from it.
  - **It never does more than its token.** Start with *Read messages*
    alone and an expiry. A bot token serves one space, so a bot needs
    one `stoop-mcp` per space, and a bot cannot use the direct-message
    tools.
  - **Getting it.** It is not in the release downloads or the image:
    build it from source with `make build-mcp`, or
    `go install github.com/getstoop/stoop/cmd/stoop-mcp@main`. Setup,
    the permissions to tick, a client entry and cautions are in
    [Connecting an AI assistant](https://github.com/getstoop/stoop/blob/v0.33.0/docs/self-hosting/mcp.md).
- **Reminders and event start lines are posted on the minute.** They
  could be posted up to about half a minute late.

**For operators.**

- **Four contract migrations.** 00091 adds `space_members.user_kind`
  and makes every bot's role `bot` (floor 91). 00093 adds
  `users.created_by`, required of a bot, and the view
  `running_accounts` (floor 93). 00096 drops `credentials.bounded`
  (floor 96). 00097 drops `incoming_webhooks` and
  `credential_bounds.channel_id` (floor 97). If an upgrade fails after
  00091 has run, `stoop upgrade` prints the restore commands for the
  backup it took rather than offering `rollback` (if it fails before,
  it still offers `rollback`)
  ([Restoring in place](https://github.com/getstoop/stoop/blob/v0.33.0/docs/self-hosting/backups.md#restoring-in-place));
  anything written after the upgrade is lost by restoring it.
- **Four more migrations, none a contract.** 00090 adds
  `outgoing_webhooks.mention_user_id`; 00092 revokes every bot token
  and ties a bot token's space to the bot's membership
  (`credential_bounds.member_id`, `member_since`); 00094 adds
  `webhook_deliveries.mention_user_id`; 00095 adds
  `reminders.credential_id` and `scheduled_events.credential_id`.
- **Upgrading from 0.31.0** straight to 0.33.0 runs 00090 through 00097
  in order and lands in the same place, with no rollback to either.
- **Checking the release.** The post-publish check in
  `docs/releasing.md` rolls back with `stoop upgrade rollback`; for this
  release, skip that step.
- **Before you upgrade, make sure the server has an active server
  admin** (`stoop admin list`). The upgrade gives every bot an owner:
  the server's owner; with no owner, the longest-standing active server
  admin; with no active admin, the longest-standing admin of any state,
  and then the bots are deactivated. With bots and no admin at all,
  00093 stops the upgrade and says to run `stoop admin promote
  <username>` with the previous version. By then 00091 has raised the
  floor, so restore the backup first, promote someone with 0.32.0, and
  upgrade again.
- **A space a bot owned** passes to the server's owner, or with no
  owner to the longest-standing active server admin, who joins it as
  its owner. With a bot-owned space and neither, 00091 stops the
  upgrade before the floor moves.
- **Incoming webhooks are gone at the upgrade.** 00097 deletes every
  hook, its `stp_hook_` credential and the saved incoming-webhooks
  switch; their bots stay active. `STOOP_WEBHOOK_RATE_LIMIT` is no
  longer read: take it out of your `.env`. `STOOP_WEBHOOKS` now governs
  outgoing deliveries only. A how-to for the relay that replaces a hook
  is not written yet.
- **A bot that a hook had put into a private channel is taken out of
  it**, with its Activity items there and no system message. A bot that
  made the channel, or that someone else added, stays. Where the hook's
  creator also added that bot to the channel by name, that membership
  goes too, since both wrote the same row: add the bot again by hand.
- **Every bot token is revoked** by 00092, since none named a space.
  Make new ones under Server admin → Integrations, one for each space a
  bot works in, ticking only what it needs (including the two new
  permissions where it posts in announcement channels or reports). Bots
  stay active meanwhile.
- **Bots lose what they could do by role.** Every bot's role in every
  space becomes Bot, including one a hook's @channel option had made an
  admin. A bot that managed members or channels needs a token with
  those permissions, and some things it did are now refused outright
  (above).
- **Bots' waiting reminders are deleted** (00095, and 00096 for any
  left without a token), and an event a bot made before the upgrade
  posts no start line.
- **Space-limited personal tokens from before 0.2.0 are deleted**
  (00096): without the column that limited them they would reach
  everything their holder does.
- **Demoting a server admin deactivates the bots they own, for good**,
  through the app or `stoop admin demote`; so does deleting their
  account. `stoop admin demote` does not put a bot already in a voice
  room out of it. `stoop admin list` shows a stopped bot as `stopped`.
- **A background job is renamed:** `sweep_hooks` is now
  `sweep_integrations`, shown in Diagnostics as "Integrations sweep".
  Its schedule and history carry the new name. On `/metrics`,
  `stoop_job_last_success_timestamp_seconds` and
  `stoop_job_last_duration_seconds` carry it in the `job` label, so a
  dashboard or alert keyed on `sweep_hooks` sees the series renamed.
- **`deliver_reminders` and `deliver_event_starts` run every minute, on
  the minute**, from every 30 seconds, which halves the rows they leave
  in `jobs` (20,160 at the default retention, from 40,320). A failed
  delivery is retried a minute later. The first run after the upgrade
  may be off the minute. The job dispatcher now also wakes when the
  next row is due, at the cost of one small indexed query a pass.
- **An upload in parts is checked again on every part**: membership,
  and the token's space and permissions. Someone who leaves a space
  while an upload there is under way is now refused.
- **No new environment variable for the server.** `stoop-mcp` reads its
  own (`STOOP_URL`, `STOOP_TOKEN`, `STOOP_MCP_WRITE`,
  `STOOP_MCP_UPLOAD_DIR`) on the computer it runs on.
- **The mobile app** built from this release asks the server what a
  bot may do for its profile, a call older servers do not have; against
  them that part of the profile is not shown. Its own check still
  accepts 0.31.0 or newer. The mobile bot profile has not yet been tried
  on a device.
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged.
- **Dependencies.** `stoop-mcp` brings
  `github.com/modelcontextprotocol/go-sdk` v1.9.1 and four modules it
  needs. They are not compiled into the server, so its binary, image
  and notices are unchanged by them. No dependency moves in the web app
  or the mobile app.

**API changes.**

- Removed: `POST /hooks/{token}`, `IntegrationService.CreateIncoming`
  and `UpdateIncoming`, and the message `IncomingWebhook`. Their fields
  elsewhere are reserved by number and name: `ListWebhooksResponse`
  `incoming` (1), `RotateSecretResponse` `url` (1),
  `GetInstanceStatusResponse` `webhooks_incoming` (12) and
  `UpdateSettingsRequest` `webhooks_incoming` (8). The `incoming_hook`
  credential kind is gone.
- `SpaceRole` gains `SPACE_ROLE_BOT` (4), held by every bot and by
  nobody else. `SetMemberRole` refuses it as a value and refuses a bot
  as its target. A bot caller is refused `SetMemberRole`, `AddMember`,
  `UnbanMember`, the invite calls, `AddChannelMembers` and
  `RemoveChannelMember`, and `KickMember` and `BanMember` on anyone but
  a member. `TransferOwnership` refuses a bot.
- `Permission` gains `PERMISSION_MESSAGES_POST_ANNOUNCEMENTS` (33) and
  `PERMISSION_MESSAGES_REPORT` (34), asked of bots alone: every call
  that puts a row in an announcement channel, and `ReportMessage`. A
  personal token cannot carry either.
- `CreateBotTokenRequest` gains `space_id` (6), required, naming a
  space the bot is in. `BotToken` gains `space_id` (10) and `creator`
  (11). A bot token may carry only actions on a space, never invites,
  and each permission is capped by what the minting admin holds in that
  space. A bot token works only in its space: there `ListSpaces`
  returns that one space, `GetMe` lists no permissions,
  `GetUserProfile` answers only about the bot itself and members of
  that space, and `ListInstanceAdmins` is refused.
- `Bot` gains `creator` (11) and `stopped` (12); `OutgoingWebhook`
  gains `creator` (14). Creators are `chat.v1.MessageAuthor`.
  `CreateBot` needs a recent sign-in and an active server admin.
  `SetUserActive` refuses to reactivate a deactivated bot.
- `IntegrationService.GetBotAccess` (new) returns a bot's creator, its
  state and, for each space where the caller may manage members, the
  permissions its tokens there carry. It needs `space.read`; a bot
  caller is refused.
- Outgoing webhooks gain the event type `message.mentioned` (`data`
  is a `chat.v1.Message`), and `OutgoingWebhook`, `CreateOutgoing` and
  `UpdateOutgoing` gain `mention_user_id` (13, 6 and 8).

**Schema.** 97, up from 89; the floor goes from 70 to 97.

**Pinned alongside this release:** LiveKit, Postgres, `cloudflared` and
the noise-removal model are all unchanged from 0.32.0.

**Known issues.** As 0.32.0's: deleting a message above the part of a
channel you are reading shifts the view by its height; an audio
attachment starts over if its row is scrolled far enough away to be
removed from the page and then comes back; two quick jumps land on
whichever the server answers first; a display name change reaches other
people's open tabs on reload; with everything in a channel unread, the
"New messages" line can move as older messages load; older pages of the
Activity page do not refresh when items are read elsewhere, and in a
narrow race an activity item coalesced just as it is read can come back
unread; an Activity row on an older page whose message is deleted while
the inbox is open stays until the inbox is reopened; the welcome editor
cannot stop typing at the 4,000-character limit, so its counter turns
red past it and Save is refused; after a block or unblock made in one
tab, the badges in another open tab can stay as they were until that tab
is reloaded; when the retention sweep removes a pinned message, an open
tab keeps showing its pin line's excerpt until it is reloaded; taking
someone out of a space can fail with an error when it collides with
another change to the same channels at the same moment (trying again
works), and a ban that fails this way leaves the person banned but still
a member until the ban is made again; the times the reminder form shows
beside its choices come from the device's clock, so on a device whose
clock is wrong they differ from the time the server sets, which the
notice then shows; a reminder that is dropped at its time tells nobody,
the person who set it included; a reminder left waiting by someone who
has gone still counts toward their 50 until its time passes; on mobile,
if the device's time zone changes while the app is open, Find a time can
post a time on the wrong day and name the zone with the wrong offset
until the app is restarted; on web, a time typed inside the hour a clock
change skips is moved an hour later without a message; on mobile, the
last line of the Find a time form's zone note stays dimmed at the end of
its scroll; a clip a device cannot play is shown as a download card, and
which devices play which clips has not been checked everywhere (a camera
clip from an Android phone can be HEVC, which some browsers do not
play); a voice clip stops playing when its row is scrolled far enough
away to be removed from the page; a camera clip closed from its review
is discarded without a question; a portrait video sits in a wide frame;
on Android, Camera in the attach sheet takes a photo only, and video is
the message box's camera button; the alert for a reminder names the
person who set it as its sender, in your own notes too, and your own Do
not disturb or mute silences it; the web plus menu has no arrow-key
movement; the Aa choice reaches other open tabs on reload; an image
uploaded before the server measured sizes still grows its row as it
loads; a server icon or description changed by an admin reaches other
people's open apps when they next reconnect or come back to the window,
not at once; removing the icon within moments of uploading one can bring
the uploaded one back, and Remove again clears it; in a narrow race
between two admins changing the icon at the same moment the server can
name an icon that does not load, shown as the letter until the icon is
set again; an upload in parts does not carry on after the page is
reloaded or the app restarted, and starts over; on mobile, a file over
the cap shows a chip whose reason can be cut short ("Too big — 500…");
the mobile app has no switch for making a new channel an announcement
channel; on web, a space's unread dot can stay after its channel is
read, when the list of spaces was being fetched at that moment, until
the list is next fetched; an alert can stay on a conversation or channel
you have just read, when the read is handled before the alert arrives;
someone with your profile open keeps seeing your local time after you
turn it off until their app next fetches the profile; the mobile app
does not report its time zone and has no switch for local time; a
private voice room cannot be left from mobile; a thread whose first
message is already deleted cannot be deleted from mobile; after leaving
or being removed from a private channel and being added back, an unread
mention badges with no Activity entry; in a channel you have never
opened, old reminders ring once as you scroll to them; on mobile, Jump
to latest can flicker images and stop a voice clip that is playing; on
mobile, a row that grows after a jump lands on it, such as by a late
link preview, is not placed again; on mobile, leaving a channel on
another device does not clear this device's notifications for it; on
Android, Back and a tap outside do not close the Block and Leave
confirmations, and TalkBack can reach the messages behind an open title
menu; on mobile, a channel link in a reminder cannot be opened with a
screen reader; a server restart forgets which devices were in use until
they next report; on mobile, closing a full-screen share while the phone
is held sideways shows the room turning upright for a moment; on mobile,
a camera drawn across the width of the phone can be received at 1080p,
which is heavy on mobile data; two screens shared at once have not been
tried on a phone; on mobile, blocking someone from a Members list leaves
the notifications already delivered from them in the tray; on web,
setup's voice step still draws its status its own way, not as the new
status line; on web, the call's output cannot be chosen in Safari or
Firefox, which give a page no way to move it, and the choice is not kept
from one call to the next; clips and notification sounds stay on the
system's default output whatever the call plays through; the microphone
menu's level test while muted has not been checked in Safari on an
iPhone, where opening the microphone a second time may quiet the call's
own; in a narrow window with the chat panel open, the stage's bar can be
wider than the stage; switching the output has been checked by ear on
few devices, and Motion's frame rate and size have not been measured on
every platform; there is no event when a block changes, so after a block
or unblock made in one tab or on one device, another keeps showing that
person's messages, or their placeholders, until it next fetches the
block list: on web when the tab reconnects or is reloaded, on mobile
when the app next connects to the server; a blocked person's message
opened with Show comes back opened if they are unblocked and blocked
again without leaving the channel; a "pinned a message" or "poll closed"
row still shows an excerpt of a blocked person's message; a moderator or
admin who has read the Activity item for a report hears nothing of later
reports in the same case; someone made a moderator gets no Activity item
for reports already open, only the count; each Reports queue shows the
latest 100 and has no further pages; on web, View in channel for a
reported thread reply shows the channel at the thread's first message
and does not open the thread; with attachment retention shorter than
message retention, a report's copy keeps a file's name after the file
has expired, until the message itself is deleted; a report of a person
sent at the moment their account is deactivated or deleted can still
open a case, which can be closed either way; on mobile, closed reports
cannot be listed and a deactivation made through a report cannot be
undone; on mobile, a report's notification stays in the tray after its
case closes, and a banner for a new report still rings while the Reports
screen is open; on mobile, the terms step offers no way to another
server, and a notification or link tapped meanwhile opens once the terms
are answered; on mobile, badges and alerts for a server still arrive
while its terms step is showing; on mobile, Decline at the terms step
takes the server off the app's list, as Sign out does; on mobile,
Message from Server info opens no conversation when that server's terms
step is showing, and the conversation is on the Messages tab afterwards;
on web, the "Send report and block" button's label is below 4.5:1
contrast in the Brownstone and Boardwalk themes; on web, focus is not
put back after a report dialog opened from a person's card closes;
someone going to an event who has blocked its creator is told nothing at
its start; the Events page and screen show the first 100 events and have
no further pages; a voice room created or deleted while the event form
is open may not show in, or leave, the form's list of rooms; the event
form on web accepts a few malformed links that the server then refuses,
on the Link field; the Google Calendar and Outlook links are not
documented formats and may stop working, and the Outlook link is for
personal accounts; on mobile, Add to calendar on iOS 16 says "Couldn't
open the calendar"; after a jump to an older part of a channel, an
event's start line can show Join when the event has since been moved or
cancelled; on mobile, Invite people in the space's row of buttons does
nothing; the server does not put a held person out of a voice room,
pushes still reach a held account, and a reminder a held person set
earlier still posts; on mobile, a call on one server carries on when
that server begins to hold the account while another server is on
screen, until the first is opened; on mobile, while a server shows the
email step a notification tapped for another server does not open it,
and the held server's badges wait until it is opened; on mobile, the
email step has no way to delete the account; on mobile, an address typed
at the email step and not yet sent is shown to another person who signs
in to the same server before the app is closed; on mobile, "Confirm it's
you" at the email step has no Resend or check button while a link is
out; on the confirm page, when the browser is signed in as an account
other than the link's, Use a different address leads to the signed-in
account's own step or account page; a person held for an address can
stay on the email step for a few seconds after their link confirms on
load, when the page's next request for the account fails; on web,
refusals that are not about the address, other than the email limit, are
still shown on the address field; an email address at an IPv4 literal is
still accepted; Remove background noise turns itself off when a Mac
sleeps with a call open, since the audio stops while it sleeps; its
message says the computer could not keep up also when the model failed
to download or start; a clip or recording open on the same microphone
while the switch is flipped can leave the call with the recording's kind
of noise suppression until the recording ends; the camera and microphone
check shows nothing when a test could not be made or the microphone was
lost during one, and returns to its start; it makes no screen-reader
announcement when recording starts or stops; in the desktop app, a
push-to-talk key held down at Record leaves you unmuted when the test
ends; now and then a microphone is sent as two channels without
silence-skipping, as it was in earlier releases (a race inside LiveKit's
negotiation). Newly listed: a how-to for the relay that replaces an
incoming webhook is not written yet; `stoop admin demote` does not put a
bot already in a voice room out of it; what was typed into New bot is
lost when "Confirm it's you" interrupts it; an ordinary member sees no
notice on the profile of a stopped or deactivated bot; the mobile app's
bot profile has not been tried on a device; a reminder made through
`stoop-mcp` cannot be listed or cancelled through it; `stoop-mcp` is not
built for Windows, and its upload folder is not meant for it; the first
reminder and event-start runs after the upgrade can be off the minute.

Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.32.0:

- Outgoing webhooks: a trigger for messages that mention a bot (2d7b3b84)
- Web: pick the bot for an outgoing webhook's mention trigger (8dcfdd65)
- Mention trigger: stop for a deactivated bot, count a token beside @here (fd74bcc0)
- STOOP-672: stoop-mcp skeleton with whoami, list_spaces, list_channels (5e4e6ef3)
- STOOP-672: review fixes for stoop-mcp (f4297cdb)
- STOOP-672: keep other people's text on its line in tool output (4747dc65)
- stoop-mcp: list_direct_messages and find_member (fbdb89d4)
- stoop-mcp: review fixes for the people tools (9e7eac9b)
- stoop-mcp: keep people tools text on one line (12c25915)
- stoop-mcp: send_message, add_reaction and open_direct_message (231990d8)
- stoop-mcp write tools: review fixes (a46e56e3)
- stoop-mcp: read_channel, read_thread and search_messages (96d31434)
- stoop-mcp: review fixes for the message tools (5797ac5d)
- stoop-mcp: fictional name in the message tool fixtures (4303d41f)
- stoop-mcp write tools: honest put-back failures and mention wording (ee9db098)
- stoop-mcp: short clips keep a length; header safety from item (d34d0a3d)
- Mention trigger: read the bot's state through the port, at the fan-out (15c2640f)
- STOOP-676: document stoop-mcp's tools and how to connect it (3f27f4ac)
- STOOP-676: rewrap a paragraph in the self-hosting page (77b14be0)
- STOOP-676: review fixes for the stoop-mcp docs (347dbbf5)
- STOOP-676: DM writes need Send direct messages; who @here reaches (ac76f027)
- stoop-mcp write tools: say what @here does (321b2642)
- Mention trigger: read the bot before the transaction, and tell a failed read from a missing bot (dd82b6ba)
- docs: bot tokens download and upload files (e4b6a32b)
- mcp: view_attachment shows an image attached to a message (05f04415)
- mcp: view_attachment takes one id; tidy the attachment line (316e512e)
- mcp: view_attachment review fixes (dfb8272b)
- mcp: view_attachment refuses a PNG or GIF whose header won't read (d773df7c)
- mcp: edit_message and delete_message write tools (STOOP-682) (d13cf105)
- mcp: review fixes for edit_message and delete_message (STOOP-682) (cc11b556)
- docs: tidy MCP pages after rebasing on view_attachment (STOOP-682) (e5086699)
- stoop-mcp: create_poll, create_reminder and create_event (2656cec5)
- stoop-mcp: review fixes for the poll, reminder and event tools (8ee5c70d)
- stoop-mcp: say when a poll, reminder or event may have been created (e5d68c7d)
- mcp: send_file posts files from an upload folder (c3f37313)
- mcp: send_file review fixes (0c17fcee)
- mcp: compare the upload folder with home by identity (e172217d)
- mcp: root refused on its own; thread advice on an unknown send (7044fbd0)
- mcp: resolve the upload folder as the system reads it (dbc8d6b8)
- mcp: use the upload folder and HOME byte for byte (c4e9cce3)
- mcp: refuse ".." in send_file paths; say when the sweep removes uploads (9b03e55d)
- chat: the Bot role (STOOP-685) (ea13b76a)
- chat: a bot leaves a server admin alone; mcp names the Bot role (1c14d8f5)
- chat: a bot never handles invites, unbans, or changes a private channel's people (e39cbdbb)
- chat: test a bot managing mention groups and its own private channel (9effc9a8)
- Bind each bot token to one space (2c3b3436)
- Close the review's holes around bot space tokens (982b16cb)
- Keep invites off bot credentials; a space token sees only its space (6619f049)
- Fit bot space tokens to the Bot role (c0791344)
- Bind a bot token to the membership it was minted under (fa854ba0)
- Make the membership tie unavoidable; clean up only dead tokens (d225d602)
- Regenerate the membership query comments (b44e51be)
- Index the membership tie; test MATCH FULL for itself (aef0b8d3)
- Bots record their creator and run only while that admin is active (7b2436d7)
- An incoming webhook requires an existing bot; fit creators to space tokens (58357335)
- Bot creators: mint test tokens under a membership (3b32ec1d)
- Bot creators: close two holes the review found (8a511f70)
- jobs: wake when the next row is due; reminders and event starts on the minute (e87b293f)
- Bots post in announcement channels and report messages by their token (ac63058f)
- Hold every row a bot puts in an announcement channel to its token (1786e407)
- Bot access for a bot's profile: GetBotAccess (2a655c06)
- Bot credentials on the web: the screens for space tokens and creators (4e5f5923)
- Bot credentials on the web: tidy the webhook list, docs, test names (e0170689)
- New incoming webhook: the announcement option starts on for each channel (a4abd11c)
- Bot credentials on mobile: what a bot may do on its profile (8d84b44d)
- Bot credentials on mobile: review fixes (b135170d)
- Judge a bot's announcement rows under the channel lock (347c0813)
- Bot credentials: fixes from review (3e71e1b1)
- docs: bring the self-hosting pages up to the bot credential model (9f9a7bce)
- Mobile profile: ask again when the reader's own role changes (445a78b3)
- Ask a bot's reminder again under the channel lock (a2a515eb)
- docs: bot permissions need Post messages too; private-channel recovery; event start-line token (89089a01)
- Mobile profile: ask again when a webhook's channel is renamed or deleted (066ed881)
- Bot token: deleting other people's messages needs Post messages (60405237)
- Decide a bot's later rows again in the transaction that posts them (c9544134)
- Bot warnings wait for the list; bot access refreshes with its causes (d5d398a8)
- One decision for a bot's later rows; judge its close, cancel and pin under the lock (93c78566)
- Test the one decision's token and place refusals; tidy what describes it (2e757602)
- Bots: remove what the credentials redesign left unused (STOOP-693) (d1e3ce6c)
- Bots: leave to the gate what no bot credential can pass (STOOP-693) (5811ee11)
- Bots: close the token-less reminder gap, end unnamed mention jobs (STOOP-693) (fd459ed4)
- Integrations: remove incoming webhooks from the server (8f7ef449)
- Web and mobile: remove incoming webhooks (e70c17a0)
- Docs: incoming webhooks are gone (9043e573)
- Integrations: restore the admin-only coverage the hook tests carried (75322f42)
- Migration 00097: take hook-added bots out of private channels (017b9e3b)
- Jobs: sweep_hooks becomes sweep_integrations (4af1b827)
- Diagnostics: label the integrations sweep (5966e2b2)
- Migration 00097: pin the activity conditions and the accepted overlap (df960a9b)

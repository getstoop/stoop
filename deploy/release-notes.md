Stoop 0.34.0

Stoop 0.34.0 is still a beta: the API and schema may change between
minor versions. It upgrades in place from 0.33.0, and `stoop upgrade
rollback` can take it back to 0.33.0: its four migrations only add, and
the schema floor stays at 97.

One setting changes at the upgrade: **"Everyone" is gone from Who can
create spaces.** A server that had it moves to "Server and space
admins". Details under "For operators".

**What's in it.**

- **Custom emoji.** Upload images under a `:name:` and use them in
  messages and reactions, in every space and in direct messages: one
  list for the whole server.
  - **Adding and removing** is in the Emoji window, opened from Add
    emoji at the foot of the emoji picker, or from Manage emoji in
    Server admin → Server. Who may add is a new setting there, **Who can
    add emoji**: "Server admins only" (the default) or "Server and space
    admins". A server admin removes any emoji; anyone else removes only
    what they added, and only while they may still add. Bots can do
    neither. Adding and removing are on the web only.
  - **Limits.** A name is 2 to 32 of a-z, 0-9 and `_`, and cannot be a
    standard emoji's name. An emoji cannot be renamed. The image is a
    PNG, JPEG, GIF or WebP of at most 1 MB, fitted to 128 px; an
    animated GIF stays animated if it comes to 256 KB or less once
    fitted. A server holds at most 500.
  - **Removing an emoji** removes its reactions too. Messages that used
    it are not changed, and show `:name:` in its place.
  - **On the web**, the composer has a new emoji button beside @, opening
    the same picker. Typing `:` suggests emoji, custom ones included. A
    message of emoji alone shows them large. The picker shows stills
    first and plays the animated ones on screen once those have loaded.
    Search finds a message by an emoji's name. Previews, notifications
    and plain-text places show `:name:`.
  - **In the mobile app**, custom emoji show in messages and reactions,
    are in the emoji picker, and can be typed in the composer, where `:`
    suggests them. Animated ones show as stills for now.
  - `stoop-mcp`'s `add_reaction` takes a custom emoji by its `:name:`,
    and its reading tools show one as `:name:`.
- **Last active.** A person's profile says when someone offline was last
  active, roughly: "Active today", "yesterday", "3 days ago", up to
  "over a year ago". Online, away and Do not disturb show as before.
  Server admin → Accounts gains a sortable **Last active** column. Only
  signed-in use of the web, desktop or mobile app counts; a personal
  token's use does not, and bots have none. The mobile profile shows it
  too.
- **Who can create spaces** offers "Server admins only" (the default)
  or "Server and space admins": server admins and anyone who owns or
  administers a space. "Everyone" is no longer offered.
- **A computer that slept mid-call reconnects properly.** The app could
  get its audio back while still holding a dead connection to the
  server, so it was missing from the voice room until restarted. The
  server now sends a small `ping` event every 10 seconds (30 to the
  mobile app), and the web and desktop apps dial again after 25 seconds
  without hearing anything (the mobile app after 70).
- **The voice room list is checked against LiveKit every 15 seconds.**
  Someone in a room who may not be there (removed from the channel or
  space, or deactivated) is put out of it. Someone who may be there but
  has been missing from the list for 30 seconds is added to it. An
  account is in one room at a time: someone found in a second room is
  removed from the one they are not listed in after 60 seconds.

**For operators.**

- **Four migrations, none a contract.** 00098 adds `users.last_active_at`
  and starts each person from the sign-in sessions they still have (the
  latest use of any, or its creation when none is recorded); someone
  with no session left starts with none. 00099 moves a stored `everyone`
  for `space_creation` to `space_admins`. 00100 adds the table
  `custom_emoji`. 00101 adds `message_reactions.custom_emoji_id`.
  0.33.0 starts against the result, so `stoop upgrade rollback` works.
  After a rollback, a server that had "Everyone" stays on server admins
  only (0.33.0 reads the new value as that, which is stricter) until
  someone picks again; 0.33.0 knows no custom emoji, so messages and
  reactions that use them show the raw `<%ID:name>` text.
- **If your server let everyone create spaces**, it now lets server
  admins and space owners and admins. Spaces already made are
  unchanged. Pick again under Server admin → Server if that is not what
  you want.
- **Custom emoji are files on the server**: at most 500, each 256 KB
  or less. Retention never expires them: an emoji stays until it is
  removed.
- **The voice check** runs in the server whenever voice is configured,
  every 15 seconds: one call to LiveKit with nobody in any room, then one
  per room with someone in it and four small queries each. It logs each
  removal. It needs no LiveKit webhooks and no setting.
- **Upgrade the server before using a mobile build from this release.**
  The new mobile app redials after 70 seconds without hearing from the
  server, and an older server never sends the `ping` event, so against
  one an idle mobile app redials about every 70 seconds. The web and
  desktop apps come from the server, so they are always in step.
- **No new environment variable.**
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged.
- **Dependencies.** None moved in the server, the web app or the mobile
  app.

**API changes.**

- `ChatService` gains `ListCustomEmoji`, `AddCustomEmoji` and
  `RemoveCustomEmoji`, and the message `CustomEmoji`
  (`stoop/chat/v1/emoji.proto`). Anyone signed in may list, a bot
  included; the answer carries `may_add`, and each emoji `may_remove`.
- A custom emoji in message content and in `Reaction.emoji` is the
  token `<%ID:name>`. Removing an emoji removes its reactions without
  restamping the messages, so a client hides a reaction token whose
  emoji is not in its list.
- `Permission` gains `PERMISSION_EMOJI_MANAGE` (9), needed to add or
  remove; a bot token can never carry it.
- The realtime event `custom_emoji_changed` (42) goes to every active
  person when an emoji is added or removed: refetch `ListCustomEmoji`.
  Outgoing webhooks never forward it.
- The realtime `ping` event (4), reserved until now, is sent every 10 s,
  or every 30 s to a socket opened with `?client=mobile`. It is empty
  and wants no reply.
- `SpaceCreationPolicy` gains `SPACE_CREATION_POLICY_SPACE_ADMINS` (3);
  `SPACE_CREATION_POLICY_EVERYONE` (2) is removed and reserved.
- `EmojiCreationPolicy` (new): `ADMINS` (1), `SPACE_ADMINS` (2).
  `GetInstanceStatusResponse` gains `emoji_creation` (28) and
  `UpdateSettingsRequest` gains `emoji_creation` (21).
- `PublicProfile` gains `last_active_at` (12) and `InstanceUser` gains
  `last_active_at` (16), unset when never recorded, for a bot and for a
  deleted account.

**Schema.** 101, up from 97; the floor stays at 97.

**Pinned alongside this release:** LiveKit, Postgres, `cloudflared` and
the noise-removal model are all unchanged from 0.33.0.

**Known issues.** As 0.33.0's: deleting a message above the part of a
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
announcement when recording starts or stops; in the desktop app, a push-
to-talk key held down at Record leaves you unmuted when the test ends;
now and then a microphone is sent as two channels without silence-
skipping, as it was in earlier releases (a race inside LiveKit's
negotiation); a how-to for the relay that replaces an incoming webhook
is not written yet; `stoop admin demote` does not put a bot already in a
voice room out of it; what was typed into New bot is lost when "Confirm
it's you" interrupts it; an ordinary member sees no notice on the
profile of a stopped or deactivated bot; the mobile app's bot profile
has not been tried on a device; a reminder made through `stoop-mcp`
cannot be listed or cancelled through it; `stoop-mcp` is not built for
Windows, and its upload folder is not meant for it. Newly listed: on
mobile, animated custom emoji show as stills, in messages and in the
picker; custom emoji are added and removed on the web only, and the
mobile composer has no emoji button; the mobile composer's custom emoji
have not been tried on a phone, nor with VoiceOver, TalkBack or
dictation; after someone's role or Who can add emoji changes, Add emoji
can show or stay hidden wrongly until the emoji list is next fetched
(the server still decides); an app left open and visible counts as
activity for Last active; the voice check does not cover a deleted
channel's room, so if closing it fails the people in it stay until they
hang up; the reconnect after a sleep has not yet been tried with a real
sleep during a call.

Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.33.0:

- Proto: last_active_at on profiles and the admin account list (553104ba)
- Mobile profile: say when someone offline was last active (a5df48e1)
- Web: say when someone was last active (e9d4fc4a)
- Accounts: sort Last active by the stamp alone (19d7e9d2)
- Record when a person was last active, and show it (8d1070cc)
- Accounts: say what each name holds in the Last active code (9cd01d04)
- STOOP-695: let space admins create spaces instead of everyone (842082dd)
- STOOP-695: offer space creation to space admins on the web (b9079eb3)
- Space creation: correct the myActions comment (00736eb6)
- STOOP-697: custom emoji on the server (19117e1f)
- STOOP-698: custom emoji in messages and reactions (1aa9b621)
- Custom emoji: scale animations for emoji alone, and stop at the cap (95c69c47)
- STOOP-699: manage custom emoji on the web (871c5f1d)
- Custom emoji: keep links and reminders whole, hide web reactions (0d9157e2)
- STOOP-699: review fixes for the Emoji window (b3a12caa)
- Custom emoji: keep each frame's colours when scaling an animation (72dee0e0)
- STOOP-700: use custom emoji on the web (147a863f)
- Custom emoji: build a partial frame's palette from its own picture (d62d169e)
- STOOP-699: let a failed add be tried again, drop the old image on a pick (f98166a7)
- Custom emoji: keep a full palette's last colour; read the author first (dd679e79)
- Markdown: look for a closing marker outside tokens only (49e84dc1)
- STOOP-700: review fixes for custom emoji on the web (ecdc844b)
- Custom emoji: give the animation memory test room for uncollected garbage (2b63fb77)
- STOOP-700: underscored names, editor copies, longer names (117a44da)
- Mobile: redial a realtime socket that has gone silent (00c14eb3)
- Mobile: describe the silent socket as mobile meets it (d8173ed6)
- Realtime: send a Ping event every 10 s, 30 s to mobile (73ce42e6)
- Web: give up a socket that has gone silent (efc3f788)
- Mobile: watch a realtime socket for silence from its open (b6222fa1)
- Web: prove a redial was waiting before the stop test stops (7476c9d5)
- STOOP-702: the emoji picker plays custom emoji once its stills load (b1fc8de0)
- STOOP-702: gate the picker's animations on the emoji on screen (dfbd386f)
- STOOP-702: a failed animation in the picker gives way to the still (cb0089e7)
- Mobile: hold each server's custom emoji list (05eec42f)
- Mobile: custom emoji in reactions and the emoji picker (6f7c696c)
- Mobile: ask for the custom emoji on every Ready, not on role changes (a9edf5ed)
- Mobile: draw custom emoji in message text (a9d8c0e6)
- STOOP-704: check the voice roster against LiveKit every 15 s (3b89a954)
- Say what the voice check does not cover (cceb20ef)
- Mobile: ask again for a custom emoji iOS had given up on (0661ed1d)
- STOOP-704: one room per account, and unlist only once removed (6670ddfd)
- STOOP-704: wait 60 s before removing someone from a second room (ee3c1557)
- Mobile: custom emoji in the composer (STOOPMOBIL-145) (e6833bf8)
- Mobile: sort the emoji pick test's imports (e3c681c5)
- Mobile: break iOS lines on either side of a custom emoji (6a156a0c)
- Mobile: leave a pasted :name: as words until the message goes (a34ef79b)
- Mobile: custom emoji in the field read :name: when not drawn (5d260a7d)
- Mobile: undo brings a custom emoji back in the iOS field (c1132248)
- Web: an emoji button in the composer (24cb29c2)
- Web: the composer's emoji picker keeps a thread open and stays on screen (bd92f3c2)
- Web: no space after an emoji picked into a code block; names spelled out (0471a08f)

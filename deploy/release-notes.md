Stoop 0.36.0

Stoop 0.36.0 is still a beta: the API and schema may change between
minor versions. It upgrades in place from 0.35.0, and `stoop upgrade
rollback` can take it back to 0.35.0: its two migrations only add, and
the schema floor stays at 97.

**What's in it.**

- **A Reactions tab in Activity.** On the web, the Activity sidebar has
  a third tab, Reactions: your messages that other people reacted to in
  the last 30 days, at most 50, newest first. Each message is one card
  with its emoji, who reacted ("Rosa, Theo and 12 others") and the first
  two lines of your message; clicking it opens the message. It keeps no
  read state, so it adds no dot or badge. Your own reactions, people you
  blocked and muted places are left out.
- **New members are welcomed.** When someone joins a space through an
  invite, a quiet "Welcome, Name!" line appears in the space's landing
  channel. It is on in every space, existing ones included; a space
  admin can turn it off with Welcome new members in Space settings →
  Channels.
- **A link to a message can lose its card.** The card drawn for a link
  to another message now has the same × as a link preview, for the
  message's author or a moderator.
- **A shorter card for a link to a message**: two lines of its words,
  its images as up to four small squares, and a file named only when
  there is nothing else.
- **Quieter mentions.** Other people's @mentions are words in the
  accent colour, with no pill; a mention of you, and @channel or @here,
  is ringed in the accent. In the message box, @channel and @here are
  ringed too.
- **Smaller look changes.** An open thread's first message sits on the
  raised grey instead of the accent tint. Your own reaction chips are a
  stronger accent tint, the same in every theme, and the message menu
  shows your reactions in that tint too. Authors' names are in the text
  colour, not the accent.
- **The message box takes focus** when you open a channel, a thread or
  a conversation, unless you are typing somewhere else.
- **The page a shared link opens in a browser** has a Download the app
  link, and a "Don't ask me again for 30 days" box under Continue in
  this browser. The choice is kept in that browser only.

**For operators.**

- **Two migrations, neither a contract.** 00103 adds the spaces'
  `welcome_new_members` switch, on for every space. 00104 adds an index
  on when reactions were made, for the Reactions tab; it is built in
  place during the upgrade, which can take a little longer on a server
  with very many reactions. 0.35.0 starts against the result, so
  `stoop upgrade rollback` works.
- **No new environment variable.**
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged.
- **Dependencies.** None moved in the server, the web app or the mobile
  app.

**API changes.**

- New: `ListReactionCards` and the `ReactionCard` message, for the
  Reactions tab: the caller's messages that others reacted to in the
  last 30 days, at most 50, newest reaction first.
- `Space.welcome_new_members` (17), set through `UpdateSpaceRequest`
  (8). A new system event, `MemberWelcomed` (13), is the welcome line.
- `Message.dismissed_link_urls` (25) lists the links in a message whose
  card was taken off. `DismissLinkPreview` now takes any link in the
  message's content, whether the server fetched a preview for it or not.

**Schema.** 104, up from 102; the floor stays at 97.

**Pinned alongside this release:** LiveKit, Postgres, `cloudflared` and
the noise-removal model are all unchanged from 0.35.0.

**Known issues.** As 0.35.0's: deleting a message above the part of a
channel you are reading shifts the view by its height; an audio
attachment starts over if its row is scrolled far enough away to be
removed from the page and then comes back; two quick jumps land on
whichever the server answers first; a display name change reaches other
people's open tabs on reload; with everything in a channel unread, the
"New messages" line can move as older messages load; the welcome editor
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
the list is next fetched; someone with your profile open keeps seeing
your local time after you turn it off until their app next fetches the
profile; the mobile app does not report its time zone and has no switch
for local time; a private voice room cannot be left from mobile; a
thread whose first message is already deleted cannot be deleted from
mobile; in a channel you have never opened, old reminders ring once as
you scroll to them; on mobile, Jump to latest can flicker images and
stop a voice clip that is playing; on mobile, a row that grows after a
jump lands on it, such as by a late link preview, is not placed again;
on mobile, leaving a channel on another device does not clear this
device's notifications for it; on Android, Back and a tap outside do not
close the Block and Leave confirmations, and TalkBack can reach the
messages behind an open title menu; on mobile, a channel link in a
reminder cannot be opened with a screen reader; a server restart forgets
which devices were in use until they next report; on mobile, closing a
full-screen share while the phone is held sideways shows the room
turning upright for a moment; on mobile, a camera drawn across the width
of the phone can be received at 1080p, which is heavy on mobile data;
two screens shared at once have not been tried on a phone; on mobile,
blocking someone from a Members list leaves the notifications already
delivered from them in the tray; on web, setup's voice step still draws
its status its own way, not as the new status line; on web, the call's
output cannot be chosen in Safari or Firefox, which give a page no way
to move it, and the choice is not kept from one call to the next; clips
and notification sounds stay on the system's default output whatever the
call plays through; the microphone menu's level test while muted has not
been checked in Safari on an iPhone, where opening the microphone a
second time may quiet the call's own; in a narrow window with the chat
panel open, the stage's bar can be wider than the stage; switching the
output has been checked by ear on few devices, and Motion's frame rate
and size have not been measured on every platform; there is no event
when a block changes, so after a block or unblock made in one tab or on
one device, another keeps showing that person's messages, or their
placeholders, until it next fetches the block list: on web when the tab
reconnects or is reloaded, on mobile when the app next connects to the
server; a blocked person's message opened with Show comes back opened if
they are unblocked and blocked again without leaving the channel; a
"pinned a message" or "poll closed" row still shows an excerpt of a
blocked person's message; a moderator or admin who has read the Activity
item for a report hears nothing of later reports in the same case;
someone made a moderator gets no Activity item for reports already open,
only the count; each Reports queue shows the latest 100 and has no
further pages; on web, View in channel for a reported thread reply shows
the channel at the thread's first message and does not open the thread;
with attachment retention shorter than message retention, a report's
copy keeps a file's name after the file has expired, until the message
itself is deleted; a report of a person sent at the moment their account
is deactivated or deleted can still open a case, which can be closed
either way; on mobile, closed reports cannot be listed and a
deactivation made through a report cannot be undone; on mobile, a
report's notification stays in the tray after its case closes, and a
banner for a new report still rings while the Reports screen is open; on
mobile, the terms step offers no way to another server, and a
notification or link tapped meanwhile opens once the terms are answered;
on mobile, badges and alerts for a server still arrive while its terms
step is showing; on mobile, Decline at the terms step takes the server
off the app's list, as Sign out does; on mobile, Message from Server
info opens no conversation when that server's terms step is showing, and
the conversation is on the Messages tab afterwards; on web, the "Send
report and block" button's label is below 4.5:1 contrast in the
Brownstone and Boardwalk themes; on web, focus is not put back after a
report dialog opened from a person's card closes; someone going to an
event who has blocked its creator is told nothing at its start; the
Events page and screen show the first 100 events and have no further
pages; a voice room created or deleted while the event form is open may
not show in, or leave, the form's list of rooms; the event form on web
accepts a few malformed links that the server then refuses, on the Link
field; the Google Calendar and Outlook links are not documented formats
and may stop working, and the Outlook link is for personal accounts; on
mobile, Add to calendar on iOS 16 says "Couldn't open the calendar";
after a jump to an older part of a channel, an event's start line can
show Join when the event has since been moved or cancelled; on mobile,
Invite people in the space's row of buttons does nothing; the server
does not put a held person out of a voice room, pushes still reach a
held account, and a reminder a held person set earlier still posts; on
mobile, a call on one server carries on when that server begins to hold
the account while another server is on screen, until the first is
opened; on mobile, while a server shows the email step a notification
tapped for another server does not open it, and the held server's badges
wait until it is opened; on mobile, the email step has no way to delete
the account; on mobile, an address typed at the email step and not yet
sent is shown to another person who signs in to the same server before
the app is closed; on mobile, "Confirm it's you" at the email step has
no Resend or check button while a link is out; on the confirm page, when
the browser is signed in as an account other than the link's, Use a
different address leads to the signed-in account's own step or account
page; a person held for an address can stay on the email step for a few
seconds after their link confirms on load, when the page's next request
for the account fails; on web, refusals that are not about the address,
other than the email limit, are still shown on the address field; an
email address at an IPv4 literal is still accepted; Remove background
noise turns itself off when a Mac sleeps with a call open, since the
audio stops while it sleeps; its message says the computer could not
keep up also when the model failed to download or start; a clip or
recording open on the same microphone while the switch is flipped can
leave the call with the recording's kind of noise suppression until the
recording ends; the camera and microphone check shows nothing when a
test could not be made or the microphone was lost during one, and
returns to its start; it makes no screen-reader announcement when
recording starts or stops; in the desktop app, a push- to-talk key held
down at Record leaves you unmuted when the test ends; now and then a
microphone is sent as two channels without silence- skipping, as it was
in earlier releases (a race inside LiveKit's negotiation); a how-to for
the relay that replaces an incoming webhook is not written yet; `stoop
admin demote` does not put a bot already in a voice room out of it; what
was typed into New bot is lost when "Confirm it's you" interrupts it; an
ordinary member sees no notice on the profile of a stopped or
deactivated bot; the mobile app's bot profile has not been tried on a
device; a reminder made through `stoop-mcp` cannot be listed or
cancelled through it; `stoop-mcp` is not built for Windows, and its
upload folder is not meant for it.; on mobile, animated custom emoji
show as stills in the composer; custom emoji are added and removed on
the web only, and the mobile composer has no emoji button; the mobile
composer's custom emoji have not been tried on a phone, nor with
VoiceOver, TalkBack or dictation; after someone's role or Who can add
emoji changes, Add emoji can show or stay hidden wrongly until the emoji
list is next fetched (the server still decides); an app left open and
visible counts as activity for Last active; the voice check does not
cover a deleted channel's room, so if closing it fails the people in it
stay until they hang up; the reconnect after a sleep has not yet been
tried with a real sleep during a call. Newly listed: on mobile, animated
custom emoji in messages and the picker have not been tried on a
physical iPhone, and their battery use has not been measured; on iOS,
Activity's dots use the system's plain red badge and bell symbol; a
message your own tool posts with a token shows as unread to you, and in
a direct message its 1 on Messages is not cleared by Mark all read,
since your own message has no Activity item; deleting a space at the
moment a message in it alerts someone can fail one of the two (trying
again works); the Reactions tab does not update by itself while it is
open, only when it is opened again or the window comes back into focus,
and the mobile app has no Reactions tab and no switch for the welcome
line; someone an admin adds to a space without an invite gets no welcome
line; a card taken off a link to a message comes back if the same
message is linked in another form, and a link over 2,048 bytes cannot
have its card taken off.

Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.35.0:

- Shared-link gate: remember the browser choice, link to downloads (70a41927)
- Checkbox: keep the toggle-row margin on the spacing scale (ff3b2256)
- Welcome new members: wire contract (71562278)
- Welcome new members: server (92320171)
- seq.go: list the invite join among the accepted space-delete deadlocks (a5dc7b45)
- Welcome new members: the line's wording in shared core (5a5c0058)
- Proto: ListReactionCards for the Activity Reactions tab (6f544f55)
- Welcome docs: name the welcome in the announcement rule, fix a caller name (398af713)
- ListReactionCards: the Activity Reactions tab on the server (cf0932f6)
- Reactions tab: leave out people the caller blocked, as Activity does (c72dcf30)
- Web: a Reactions tab in the Activity sidebar (e0d1def1)
- Web: Reactions tab holds the header still and lifts its chips (06ddf570)
- Web: a reaction card cuts the names short, never the count (80c6c819)
- MCP: the welcome row reads as the apps do (53459317)
- Welcome new members: web line and switch (baf58cee)
- Web: Reactions refetches when the window takes focus (777fe4f2)
- Linked message card: two lines, no attachments (cae2dd4a)
- Linked message card: hold code blocks to two lines too (c2021cfd)
- Own mentions: the others' pill ringed in the accent (b53ec465)
- Others' mentions: accent words, no pill (ebb971d7)
- Own mentions: the ring alone, no fill (606ba728)
- Mention classes: say ring, not fill (437376be)
- Linked message card: images as small squares; a file named when there's nothing else (d1d5c5d7)
- Open thread root: the raised grey, not the accent tint (2d92d7e4)
- Linked message card: a code block's first two lines whole; docs say where thumbnails come from (ca4f1314)
- Open thread root: the format toolbar's raised states too (cd1f774a)
- Dismiss any link on a message, and say which are dismissed (ec8adb6d)
- Linked message card: a × to remove it, as a preview has (a3638c7e)
- E2E: removing the card for a link to a message (dd0d66c0)
- Docs: dismissing any link, and the linked message card's × (100f23c5)
- Open thread root: leave a linked message's card as it is (7ea926fb)
- Linked message card: quotes and lists fit the two-line cap (7cfedd93)
- Mentions: their own stylesheet, so messages.css is back under 300 lines (db403580)
- Composer: focus on opening a text channel or a thread (55ae7068)
- Composer: focus on opening a conversation too (b87b827a)
- Composer: focus once per opening, never over another field (20186fff)
- E2E: the composer's focus on opening; custom emoji copy lets it go first (d760edde)
- E2E: format the composer focus spec (6345ea3a)
- Composer focus: count an opening only once its frame runs, and again after a voice room's chat; reminder comment back in place (ecf249c0)
- Reactions: your own chip keeps its fill without the accent ring; hover still rings it (58d0b521)
- Messages: the author's name in the text colour, not the accent (cbd4d6ea)
- Mentions: @channel and @here ringed everywhere, the composer included (01272da4)
- Reactions: your own chip in a stronger accent tint, the same in every theme (4ec4f4f5)
- Message menu: a reaction of yours in the same tint as its chip (4d8ca6b1)

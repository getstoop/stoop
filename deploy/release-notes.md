Stoop 0.39.0

Stoop 0.39.0 is still a beta: the API and schema may change between
minor versions. It upgrades in place from 0.38.0, and `stoop upgrade
rollback` can take it back to 0.38.0: its one migration only adds a
column that 0.38.0 never reads, and the schema floor stays at 97.

**What's in it.**

- **A channel opens at the first message you have not read.** On web
  and mobile, a channel, a direct message or a voice room's chat opens
  at the "New messages" line ("New" on mobile), however far back that
  is. When more is new than one page holds, it opens on the page around
  the line and newer pages load as you scroll. With nothing unread it
  opens at the newest message, as before.
- **A message you did not see land stays unread.** A message that
  arrives while you are scrolled up, or while the window or app does not
  have your attention, is no longer read for you. The pill counts it
  ("3 new messages" on web, "3 new" on mobile), the channel shows unread
  in the sidebar and on your other devices, and getting to the bottom
  reads it. A link to an old message reads nothing until what is loaded
  passes your read marker.
- **Out of view still alerts.** A mention, a reply to you or a direct
  message that lands in the place you have open, while you are scrolled
  up or away, now raises a banner on web and a notification on mobile,
  as it would from any other screen. It is quiet only if you saw it
  land.
- **Threads follow the channel's rules.** On web and mobile a thread
  opens at the first reply new to you, under the same line, and one you
  have never read opens at its first reply. An open thread is read the
  way a channel is: a reply that lands while you are scrolled up stays
  unread and is counted. On mobile a thread has the channel's jump to
  the latest, and a long thread's history loads all the way back.
- **A thread in a direct message is a thread.** A reply kept in a
  thread there has its own read marker, its own card on Activity's
  Threads tab and its own notification, and is not in the conversation's
  number. In a group, only the people in the thread are told about it;
  one to one, the other person is told and sees "N new" on the thread's
  line whether or not they have replied. A reply also sent to the
  conversation counts as a message there.
- **A reply also sent to its channel is seen in either place.** Seeing
  it land in the channel or in the open thread keeps it quiet, and
  reading either one reads its Activity item.
- **A direct message you have never opened opens at its first
  message**, on web and mobile, not at its newest.
- **The desktop and mobile apps stay signed in while they are used.** A
  sign-in from either app lasts 90 days from its last use. Browser
  sign-ins still last the time set in Server admin. An app gets the new
  kind of session at its next sign-in. On web, Profile → Security names
  the mobile app's sessions ("Stoop mobile on iOS").
- **Only the people in a call see how the others are in it.** Someone
  outside a voice room still sees who is in it, but no longer whether
  they are muted, deafened, on camera or sharing a screen.
- **Join voice sits in the middle of the stage.** On web, before you
  join, the bar with Join voice floats over the room's people with the
  stage dimmed behind it, and the button reads "Connecting…" until the
  call is up.
- **On web, the emoji list opens while you edit a message**, as it does
  in the message box. It no longer opens inside code, in either.
- **On web, a channel under the side panel on a narrow screen is not
  being read**, and a conversation opened behind a thread from an
  Activity card stays unread until you turn to it.
- **On mobile, a voice room's chat opens in the room's own screen** from
  a notification, an Activity card or a link, and a read clears a
  channel's notifications only up to what was read.
- **Fixes.** On web, a channel no longer looks read, or a space keeps
  its dot, because an older list arrived over a newer change; a thread's
  "N new" is corrected after a reconnect; a voice room's chat that comes
  back on screen opens at its "New messages" line; a row that grows
  keeps the list at the bottom; the hover bar sits clear of the words of
  a follow-on message. On Android, the list holds at the latest message
  while a batch of messages is drawn.

**For operators.**

- **One migration, not a contract.** 00106 adds
  `credentials.extends_on_use`. 0.38.0 starts against the result and
  never sets or reads the column, so `stoop upgrade rollback` works;
  after a rollback an app session made under 0.39.0 ends at the expiry
  it last had.
- **"Stay signed in for" is for browsers now.** The setting, and
  `STOOP_SESSION_LIFETIME_DAYS`, no longer apply to sign-ins from the
  desktop and mobile apps, which last 90 days from their last use.
  Sessions that already exist keep the expiry they have.
- **No new environment variable.**
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged.
- **Dependencies.** None moved in the server, the web app or the mobile
  app.

**API changes.**

- `MarkActivityReadRequest.up_to_item_id` (6): the newest activity item
  the client's list held. A read of everything, a tab, a section or
  cards then touches only unread items at or before it. Empty reads as
  before; a malformed value is refused with `InvalidArgument`.
- `ThreadSummary.last_read_message_id` (8): the caller's read marker in
  the thread, filled by `ListMessages` and `ListChanges` only.
  `ThreadSummary.unread_count` now counts in a one-to-one conversation
  whether or not the caller is in the thread.
- `ActivityItem.in_channel` (14): whether the item's message shows in
  the channel's or conversation's timeline.
- A thread in a direct message has its own Activity card and is listed
  under Threads; a conversation's card and `unread_count` hold only the
  messages its timeline shows. `MarkActivityRead` for the Threads tab
  moves no conversation's marker.
- `ListMessages` sets `has_older` and `has_newer` only when there are
  more rows; a page that came back exactly full used to say so
  regardless.
- `VoiceParticipant`'s `muted`, `deafened`, `camera` and
  `screen_sharing` are false for anyone not in the same call. When the
  receiver joins or leaves a call, the others in it are sent again.
- A session made with a User-Agent containing `Stoop-Desktop/` or
  `Stoop-Mobile/` lasts 90 days from its last use, and the desktop
  app's session cookie is sent again, at most once a day, to match.

**Schema.** 106, up from 105; the floor stays at 97.

**Pinned alongside this release:** LiveKit, Postgres, `cloudflared` and
the noise-removal model are all unchanged from 0.38.0.

**Known issues.** As 0.38.0's, less two that are fixed: deleting a
message above the part of a channel you are reading shifts the view by
its height; an audio attachment starts over if its row is scrolled far
enough away to be removed from the page and then comes back; two quick
jumps land on whichever the server answers first; a display name change
reaches other people's open tabs on reload; with everything in a channel
unread, the "New messages" line can move as older messages load; the
welcome editor cannot stop typing at the 4,000-character limit, so its
counter turns red past it and Save is refused; after a block or unblock
made in one tab, the badges in another open tab can stay as they were
until that tab is reloaded; when the retention sweep removes a pinned
message, an open tab keeps showing its pin line's excerpt until it is
reloaded; taking someone out of a space can fail with an error when it
collides with another change to the same channels at the same moment
(trying again works), and a ban that fails this way leaves the person
banned but still a member until the ban is made again; the times the
reminder form shows beside its choices come from the device's clock, so
on a device whose clock is wrong they differ from the time the server
sets, which the notice then shows; a reminder that is dropped at its
time tells nobody, the person who set it included; a reminder left
waiting by someone who has gone still counts toward their 50 until its
time passes; on mobile, if the device's time zone changes while the app
is open, Find a time can post a time on the wrong day and name the zone
with the wrong offset until the app is restarted; on web, a time typed
inside the hour a clock change skips is moved an hour later without a
message; on mobile, the last line of the Find a time form's zone note
stays dimmed at the end of its scroll; a clip a device cannot play is
shown as a download card, and which devices play which clips has not
been checked everywhere (a camera clip from an Android phone can be
HEVC, which some browsers do not play); a voice clip stops playing when
its row is scrolled far enough away to be removed from the page; a
camera clip closed from its review is discarded without a question; a
portrait video sits in a wide frame; on Android, Camera in the attach
sheet takes a photo only, and video is the message box's camera button;
the alert for a reminder names the person who set it as its sender, in
your own notes too, and your own Do not disturb or mute silences it; the
web plus menu has no arrow-key movement; the Aa choice reaches other
open tabs on reload; an image uploaded before the server measured sizes
still grows its row as it loads; a server icon or description changed by
an admin reaches other people's open apps when they next reconnect or
come back to the window, not at once; removing the icon within moments
of uploading one can bring the uploaded one back, and Remove again
clears it; in a narrow race between two admins changing the icon at the
same moment the server can name an icon that does not load, shown as the
letter until the icon is set again; an upload in parts does not carry on
after the page is reloaded or the app restarted, and starts over; on
mobile, a file over the cap shows a chip whose reason can be cut short
("Too big — 500…"); the mobile app has no switch for making a new
channel an announcement channel; someone with your profile open keeps
seeing your local time after you turn it off until their app next
fetches the profile; the mobile app does not report its time zone and
has no switch for local time; a private voice room cannot be left from
mobile; a thread whose first message is already deleted cannot be
deleted from mobile; in a channel you have never opened, old reminders
ring once as you scroll to them; on mobile, Jump to latest can flicker
images and stop a voice clip that is playing; on mobile, a row that
grows after a jump lands on it, such as by a late link preview, is not
placed again; on mobile, leaving a channel on another device does not
clear this device's notifications for it; on Android, Back and a tap
outside do not close the Block and Leave confirmations, and TalkBack can
reach the messages behind an open title menu; on mobile, a channel link
in a reminder cannot be opened with a screen reader; a server restart
forgets which devices were in use until they next report; on mobile,
closing a full-screen share while the phone is held sideways shows the
room turning upright for a moment; on mobile, a camera drawn across the
width of the phone can be received at 1080p, which is heavy on mobile
data; two screens shared at once have not been tried on a phone; on
mobile, blocking someone from a Members list leaves the notifications
already delivered from them in the tray; on web, setup's voice step
still draws its status its own way, not as the new status line; on web,
the call's output cannot be chosen in Safari or Firefox, which give a
page no way to move it, and the choice is not kept from one call to the
next; clips and notification sounds stay on the system's default output
whatever the call plays through; the microphone menu's level test while
muted has not been checked in Safari on an iPhone, where opening the
microphone a second time may quiet the call's own; in a narrow window
with the chat panel open, the stage's bar can be wider than the stage;
switching the output has been checked by ear on few devices, and
Motion's frame rate and size have not been measured on every platform;
there is no event when a block changes, so after a block or unblock made
in one tab or on one device, another keeps showing that person's
messages, or their placeholders, until it next fetches the block list:
on web when the tab reconnects or is reloaded, on mobile when the app
next connects to the server; a blocked person's message opened with Show
comes back opened if they are unblocked and blocked again without
leaving the channel; a "pinned a message" or "poll closed" row still
shows an excerpt of a blocked person's message; a moderator or admin who
has read the Activity item for a report hears nothing of later reports
in the same case; someone made a moderator gets no Activity item for
reports already open, only the count; each Reports queue shows the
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
and the held server's badges wait until it is opened; on mobile, an
address typed at the email step and not yet sent is shown to another
person who signs in to the same server before the app is closed; on
mobile, "Confirm it's you" at the email step has no Resend or check
button while a link is out; on the confirm page, when the browser is
signed in as an account other than the link's, Use a different address
leads to the signed-in account's own step or account page; a person held
for an address can stay on the email step for a few seconds after their
link confirms on load, when the page's next request for the account
fails; on web, refusals that are not about the address, other than the
email limit, are still shown on the address field; an email address at
an IPv4 literal is still accepted; Remove background noise turns itself
off when a Mac sleeps with a call open, since the audio stops while it
sleeps; its message says the computer could not keep up also when the
model failed to download or start; a clip or recording open on the same
microphone while the switch is flipped can leave the call with the
recording's kind of noise suppression until the recording ends; the
camera and microphone check shows nothing when a test could not be made
or the microphone was lost during one, and returns to its start; it
makes no screen-reader announcement when recording starts or stops; in
the desktop app, a push-to-talk key held down at Record leaves you
unmuted when the test ends; now and then a microphone is sent as two
channels without silence-skipping, as it was in earlier releases (a race
inside LiveKit's negotiation); a how-to for the relay that replaces an
incoming webhook is not written yet; `stoop admin demote` does not put a
bot already in a voice room out of it; what was typed into New bot is
lost when "Confirm it's you" interrupts it; an ordinary member sees no
notice on the profile of a stopped or deactivated bot; the mobile app's
bot profile has not been tried on a device; a reminder made through
`stoop-mcp` cannot be listed or cancelled through it; `stoop-mcp` is not
built for Windows, and its upload folder is not meant for it; on mobile,
animated custom emoji show as stills in the composer; custom emoji are
added and removed on the web only; the mobile composer's custom emoji
have not been tried on a phone, nor with VoiceOver, TalkBack or
dictation; after someone's role or Who can add emoji changes, Add emoji
can show or stay hidden wrongly until the emoji list is next fetched
(the server still decides); an app left open and visible counts as
activity for Last active; the voice check does not cover a deleted
channel's room, so if closing it fails the people in it stay until they
hang up; the reconnect after a sleep has not yet been tried with a real
sleep during a call; on mobile, animated custom emoji in messages and
the picker have not been tried on a physical iPhone, and their battery
use has not been measured; on iOS, Activity's dots use the system's
plain red badge and bell symbol; a message your own tool posts with a
token shows as unread to you, and in a direct message its 1 on Messages
is not cleared by Mark all read, since your own message has no Activity
item; deleting a space at the moment a message in it alerts someone can
fail one of the two (trying again works); the Reactions tab does not
update by itself while it is open, only when it is opened again or the
window comes back into focus, and the mobile app has no Reactions tab
and no switch for the welcome line; someone an admin adds to a space
without an invite gets no welcome line; a card taken off a link to a
message comes back if the same message is linked in another form, and a
link over 2,048 bytes cannot have its card taken off; the mobile app
shows no typing anywhere, in a channel or a thread; on mobile, a
thread's line under its first message still shows the plain count, not
the "@ · N new" chip; someone reached in a thread only by @channel or
@here gets no chip on its line; after a thread is unmuted, its line's @
comes back only with the next reply or a reload; renaming a deleted
account reaches other people's open tabs on reload; when the other
person in a one-to-one conversation deletes their account and you share
no space with them, the conversation turns read-only for you on reload;
an upcoming event in such a conversation cannot be cancelled or deleted;
on mobile, the email step still finds out that a sign-in is too old only
after the address is sent (the address is kept); for a moment after a
settings tab opens, its controls are enabled before the server says
whether the sign-in is recent; on web, keyboard focus is lost after Join
voice or Disconnect; at phone width, with five or more people in a room,
the not-joined tiles scroll under the Join voice bar, and the in-call
bar does not come back on a tap; the stage's chat button hides its
unread mark while the in-call bar is faded; on iOS, picking an emoji in
the message box clears undo; a deactivated person cannot be taken out of
a group until they are reactivated; on web, the first time an old
mention of someone no longer in the space is drawn, it shows as plain
text for a moment until their profile arrives; Newly listed: opening a
channel with a long backlog reads all of it, so coming back later lands
at the newest message, not where you stopped; web and mobile disagree on
where a long channel never opened lands (the line at the top of the
newest page on web, the newest message on mobile) and on what the pill
leaves out; messages and replies from people you blocked count in a
channel's unread count and a thread's "N new", and on web in the pill,
which can also count your own messages while the loaded part stops short
of the newest; a thread you are not in but have read before opens at its
newest reply with no line, even with newer replies, outside a one-to-one
conversation; on web, a thread reply's desktop banner opens the
conversation, not the thread, and reading never closes a banner; on web,
a reload ends the hold on a conversation opened behind a thread link; on
web, on a narrow screen, the channel link in a thread's header can read
messages under the panel, and messages that landed under the panel get
no "New messages" line when it closes; on web, an open dialog or the
navigation drawer hides a channel that still counts as being read; on
mobile, a thread opened on a reply the loaded page does not hold does
not land on it; on mobile, the photo viewer and the message menu do not
stop the channel under them being read; on mobile, a thread's line does
not show when a reply is addressed to you; on iOS, a mention can alert
while a tall row is still sliding into view; the web and mobile apps do
not yet send `up_to_item_id`, so Mark all read can still read an
Activity item that arrived after the list was drawn; on web, while a
voice call is connecting the stage's bar has no Disconnect (the
sidebar's voice bar has), and a screen reader may not announce
"Connecting…"; someone outside a call can still tell that a person in it
changed something, though not what; on web, `@` and `#` open no list
while editing a message, and Shift+Enter with the emoji list open breaks
the line there where the message box picks; whether the desktop app
keeps its renewed session cookie has not been checked on a device.

Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.38.0:

- Name the mobile app in its User-Agent (b941a5aa)
- Let app sessions last 90 days from their last use (90fc6d98)
- Correct the desktop session cookie's lifetime in desktop.md (465f5574)
- Say which mobile requests carry the User-Agent (2f013988)
- Say the admin session lifetime is for browsers (ad9df236)
- Name mobile app sessions on Profile → Security (8a35264f)
- Point the cookie renewal comment at the Sessions doc (c27ca72c)
- Float the voice stage's bar in the middle before joining (172df213)
- Tell only a call's people how others are in it (a206b618)
- Read who else is in a call before sending the join (2ae23126)
- Name what the voice tests hold (5d991b3d)
- Stop Activity reads at the newest item the client's list held (e75ebc24)
- Correct thread lines after a reconnect wherever they sit (98937dec)
- Run the browser suite in four shards (3f50afff)
- Say what the Activity read cutoff bounds and test its other paths (2c3bc2fb)
- Fail Browser E2E when the Changed files job fails (810f9312)
- Let a mute here win over a lookup, and keep one refresh chain (e1e4bd36)
- Name what the screen drew in every web read (0ca9ffdc)
- Name what was drawn in every read the phone sends (3976656f)
- Say mobile, not phone, in the reads paragraph (0fc93f9c)
- Clear notifications only as far as a read went (0edaa4ad)
- Make a direct message's threads threads (STOOP-745) (1f30eee1)
- Put both people of a pair in every thread; read what Mark all read passes (6bb77591)
- Read a conversation's replies where its timeline showed them (75f08f7d)
- Clear a place's notifications only as far as it has drawn (9cb6adde)
- Take thread markers before items, and close a blocked run from the thread (02388f2d)
- Clear a place's notifications to what its read marks (9926a849)
- Carry the reader's thread line in ThreadRead (ed877631)
- Keep a dm item on the conversation's card, wherever its message is (07981d48)
- Order a ThreadRead against thread changes by the root's seq (04bd9322)
- Count a conversation's unread from its activity items (08599a64)
- Apply the new conversation rules to existing rows in migration 00107 (8873ae5a)
- Order thread reads by marker, and keep a read's count for its summary (b7dc463b)
- Move a conversation's thread markers through markThreadRead (13fbf8eb)
- Follow a conversation's threads on mobile (27351fea)
- Show conversation threads and item counts on web (f6896741)
- Wait for the read on a conversation shown as it lands (42e9338f)
- Keep thread line lookups through dropped reads and early items (01e19646)
- Open the emoji list while editing a message (e366a45a)
- Keep the emoji list shut in code (4fc17b3a)
- Messages: the hover bar sits clear of a continued row's words (3d650082)
- Unit test where the caret is in code (f6755258)
- Name the list key handler's parameters in full (931a329a)
- Hold a conversation's count while its arrival is read (30d9daee)
- Drop the @ from a conversation's thread chip on mobile (0bde6ed4)
- Drop the @ from a conversation thread's red line (3273eb98)
- Hide Activity's read controls from the moment the app leaves (1f351993)
- Hold a conversation's count until the read that covers it (ab193af6)
- Say what a conversation's read reads in ActivityProvider (1149f4ce)
- Pin reads, Mark all read and conversation counts in the browser suite (3f25c1f2)
- Drop an unused locator from the thread reads spec (eb30b6f6)
- Keep a thread view taken over by a remounting panel (f3bbe834)
- Name the ticket for the space-channel burst fixme (969eee18)
- Pin STOOP-751 in a browser spec, marked fixme (fc9b2057)
- Revert "Merge pull request #1066 from getstoop/reads-and-dms" (eefcc23a)
- Open a channel at the "New messages" line, however far back (STOOP-757) (11e776cf)
- Mobile: land on the "New" line through the channel's landing (02bdaa9c)
- Simplify the opening page and land again in a window short of the newest (70a91583)
- Name the page, index and element in the open-at-new spec (STOOP-757) (38417738)
- Mobile: follow again once the line is placed; more than a page new opens at the newest (b2fb41bf)
- Mobile: tell a full page that holds all the unread from one that doesn't (7cfb870f)
- Mobile: open on the page around the read marker when more than a page is new (c88723fb)
- Mobile: load newer pages for scrolling, not for having landed near the edge (6d797cf2)
- Desktop doc: challenges and the user agent (58d37b46)
- Mobile: read the channel when what is loaded passes the read marker (44384a56)
- Web: mark a channel read only when the loaded window passes the marker (1540cd24)
- Web: a followed link's jump is not read off the window held before it (0be7cbe6)
- E2E: keep an older channel list from landing over a new message's event (4ba251d1)
- Web: a list fetched before a change does not land over it (b6ac81eb)
- E2E: only the arriving message changes the channel list under the hold (839597d6)
- Web: a message arriving out of view stays unread until the bottom (560d002d)
- Web: a reconnect's batch is followed or counted like any arrival (c893b4c6)
- Web: the pill with a count is outlined in the accent, not filled (93b04775)
- Web: showing a chat its full-screen stage covered reads it (4ba9eba5)
- Mobile: count what arrives out of view, and leave it unread (STOOPMOBIL-171) (7bb60d57)
- Mobile: the "N new" pill in the accent (STOOPMOBIL-171) (f7d06282)
- Mobile: follow what arrives at the latest message, on Android too (STOOPMOBIL-171) (cffcb608)
- Mobile: the jump button leaves screen reader navigation when it goes (STOOPMOBIL-171) (122e9b96)
- Mobile: hold the list at the latest message while a batch is drawn, on Android (STOOPMOBIL-172) (0b36eabd)
- Mobile: count what lands while a tall row slides in as arriving at the latest, on Android (STOOPMOBIL-172) (2080daff)
- Mobile: a channel never opened stays unread until its latest message (STOOPMOBIL-174) (7d58057b)
- Web: a channel never opened stays unread when opened at an old message (STOOP-762) (478568fb)
- Mobile: nothing is read while a channel is on its way to a message (STOOPMOBIL-174) (6c69dcc3)
- Chat: a message page says there is more only when there is (STOOP-764) (9d5877af)
- Reword comments that took a full page to mean more rows (STOOP-764) (cd566fe5)
- Web: a voice room's chat that comes back on screen is the channel opened again (STOOP-763) (3c0b8967)
- Web: an edit open in a room's chat goes with the chat (STOOP-763) (de5d5f3b)
- Mobile: a voice room's chat always opens in the room's own screen (STOOPMOBIL-175) (201b7388)
- Mobile: "Go to channel" opens a room on Chat before its kind is known (STOOPMOBIL-175) (1dde46aa)
- Mobile: a room opens from a link or a notification though its messages fail to load (STOOPMOBIL-175) (e0fbeaaf)
- Web: resizing the window keeps a room's chat where it was (STOOP-763) (777f833b)
- Mobile: the account of what opens a voice room is the README's alone (STOOPMOBIL-175) (ff93b9e9)
- Web: a resized window's chat lands as it did before (STOOP-763) (651bb7fe)
- Mobile: clear a channel's notifications only up to its read marker (STOOPMOBIL-176) (132df67b)
- Thread summaries carry the caller's read marker (STOOP-770) (93cbaa9c)
- Browser suite: the room chat's row is reached once the panel is in (STOOP-769) (a2571dae)
- Clients hold the thread read marker as it moves (STOOP-770) (8ed85b88)
- Web: rewrap a comment (STOOP-770) (2b1c819e)
- Docs: the web client's thread read marker (STOOP-770) (6f68f214)
- Mobile: open a thread at the first reply new to the reader (STOOPMOBIL-181) (d4711e34)
- Mobile: the landing and cap comments cover threads too (STOOPMOBIL-181) (3b9e4cbd)
- Web: a thread opens at the "New messages" line (STOOP-771) (e9ab8092)
- Web: a thread's reply count and the "New messages" line share a divider (STOOP-771) (2b3e5a6c)
- Mobile: a thread's reply count and "New" line share one divider (STOOPMOBIL-188) (812247cb)
- One reply-count label for web and mobile (STOOPMOBIL-188) (48cf649d)
- Mobile: a thread has the channel's jump to the latest (STOOPMOBIL-189) (aeb38f78)
- Web: a DM on screen alerts only for what lands out of view (STOOP-775) (fb55dea7)
- Mobile: a direct message out of view alerts (STOOPMOBIL-196) (1b36dc70)
- Web: say which rule a DM's thread replies follow for the banner (STOOP-775) (1a3a4dad)
- Mobile: what a DM on screen reveals is a function of its own (STOOPMOBIL-196) (26b8eb0a)
- Web: a never-opened DM opens at its first message (STOOP-776) (b7bb56a8)
- A never-opened DM's first page starts at the retention floor (STOOP-776) (19947b20)
- Mobile: a never-opened DM opens at its first message (STOOPMOBIL-197) (8bb5b9f5)
- Mobile: a thread's history pages on past the row cap (STOOPMOBIL-195) (f0f76729)
- Read an open thread on web by the channel's rule (STOOP-774) (b6783ef7)
- Mobile: a thread holds its newest edge through a burst (STOOPMOBIL-194) (4ec4aa6e)
- Mobile: a thread is read by the channel's rule (STOOP-774) (76797164)
- Web: a reply link lands in the thread already open (STOOP-772) (312c19fd)
- Mobile: a thread's reply that lands out of view notifies (STOOPMOBIL-199) (a738e937)
- Bump gradle/actions/setup-gradle (5ef8fb5e)
- Web: a DM's thread reply is quiet only while its thread is read (STOOP-782) (d7ac0356)
- Web: a thread never read opens at its first reply, in it or not (STOOP-785) (99f5b6f7)
- Mobile: a thread never read opens at its first reply, in it or not (STOOPMOBIL-202) (c86af115)
- Web: a row that grows keeps the list at the bottom (STOOP-787) (f22a5a7c)
- CI: start Postgres from a step, so jobs run without the Docker Hub secrets (cb76e6eb)
- Mobile: test that a long never-read thread asks for its oldest page (STOOPMOBIL-202) (4c41fbe7)
- Move measureRow to its own file, with a unit test (STOOP-787) (49e4ec7d)
- Group DMs: a reply kept in a thread tells only the people in it (STOOP-781) (bfc28550)
- DM threads: read by the thread, on their own Activity card (STOOP-784, STOOP-789) (e2bb7714)
- One to one, a thread's line counts every unread reply (STOOP-788) (6e6152d4)
- A DM thread's replies have their own notification (STOOP-784, STOOP-789) (593ecbb6)
- Docs: what a read clears on the phone for a DM's threads (STOOP-784, STOOP-789) (5ea277e5)
- Count a live reply in a one-to-one's thread for a reader not in it (STOOP-788) (fe04d547)
- Name the test participants' ids in full (STOOP-788) (ad580274)
- A DM reply also sent to the conversation alerts as a message there (STOOP-783, STOOP-786) (c8991ae0)
- One place, one notification, whatever the item's kind (STOOP-783, STOOP-786) (4c28529c)
- A reply in a thread muted since sets no push aside (STOOP-783) (5258dc8e)
- On the phone, a DM reply also sent to the conversation is a message there (STOOPMOBIL-201) (07c7e8f0)
- Web: an older answer does not unread a message seen as it landed (b98bdbe6)
- Web: a read shown on arrival that never reached the server is sent again (7fab3d71)
- Web: a failed read asks for the list, and is sent again once (136661ca)
- Web: a thread opened from Activity lands at its root (and leaves the conversation unread) (eb327411)
- Mobile: a channel mention that lands out of view notifies (29670fd9)
- Web: a channel under the side panel on a narrow screen is not being read (87e1f842)
- On the phone, a thread reply also sent to its channel is a message there too (0075198a)
- The phone's quiet rule no longer takes a space (317696ba)
- Web: a mention watched landing in a space's channel raises no banner (d7429867)
- Web: a channel left from the side panel over it on a phone stays unread (cab5fd33)
- A reply also sent to a space's channel is seen, and read, in either place (a385fcf8)
- Web: a conversation opened beside a linked thread is not read until you turn to it (daba4ad1)
- Web: showing a voice room's chat reads it whatever the panel held (7eeb301b)
- Web: spell out the one-letter names in the linked-thread change (3dfe8c65)
- Voice roster tests wait for connections that are behind (6f936f0d)
- Docs: unread and read conventions for channels, threads and direct messages (271effe2)
- Docs: review fixes to the unread and read conventions page (99058448)
- Docs: drop how-it-was-checked notes from the unread and read conventions page (9b2eb479)

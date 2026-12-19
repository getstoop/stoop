Stoop 0.37.0

Stoop 0.37.0 is still a beta: the API and schema may change between
minor versions. It upgrades in place from 0.36.0, and `stoop upgrade
rollback` can take it back to 0.36.0: its one migration only removes a
stored setting that 0.36.0 reads as on when it is missing, and the
schema floor stays at 97.

**What's in it.**

- **Everyone can delete their own account.** The server's switch for
  this is gone; the server's owner and its last admin are still
  refused. A deleted person's reports stay: the reports they filed stay
  on their cases, marked deleted, and cases about them stay in the
  admins' queue, which says the account is gone. Their notes to self are
  deleted with the account. A one-to-one conversation with a deleted
  account becomes read-only, and no new one can be opened.
- **A deleted account's username can be freed.** On web, Server admin →
  Accounts offers Change username on a deleted account. It starts on
  `deleted_` and the first six characters of the account's ID, and the
  display name follows the new username.
- **Delete account in the mobile app**, on the You tab and at the email
  step. It says what goes and what stays, lists an admin's bots that go
  with the account, and asks a second time.
- **Confirm it's you before you start, not after.** Server settings →
  Login, Email and Accounts, and Space settings → Integrations, show a
  banner when your sign-in is too old for their changes, and grey out
  only those controls, so nothing you type is lost to a late refusal.
  The mobile app's Delete account shows Sign in again from the start and
  brings you back to it afterwards.
- **A voice room shows its stage without joining.** On web, clicking a
  voice room opens it: the stage shows who is there, as avatars, and
  "Nobody's here yet" when empty. Nothing connects until Join voice is
  pressed, and hanging up goes back to that stage. In every channel, a
  followed link to a message lands once: coming back to the channel
  later opens it at its newest.
- **A voice room's chat badges like a text channel's**, on web and
  mobile: its row is bold when unread and shows the red count of
  mentions and replies, which the space's count and the push badge now
  include. On web, a room's chat is read only while it is on screen, and
  with the chat hidden, the stage's chat button carries its mark.
- **Typing in threads.** On web, a thread shows who is typing in it,
  under its message box.
- **A thread's line says when it is at you.** Under a thread's first
  message in a channel, the count of new replies wears the same chip as
  Activity's thread card: "4 new", or a red "@ · 4 new" when they hold a
  mention of you or a reply to you.
- **The mobile message box** has an Emoji button that opens the picker,
  replacing a selection as on web, and draws mentions as the messages
  do: other people's as accent words, yours and @channel or @here
  ringed.
- **Smaller fixes.** The web app no longer scrolls past the window's
  bottom on account settings → Security. On iPhones with Liquid Glass,
  the blur at a channel's top and bottom takes the theme's colour
  instead of a pale band on dark themes.

**For operators.**

- **One migration, not a contract.** 00105 deletes the stored
  `self_deletion` setting. 0.36.0 starts against the result and reads
  the missing setting as on, so `stoop upgrade rollback` works; a server
  that had it off has it on after a rollback too.
- **The self-deletion switch is gone.** If you had turned it off, your
  members can now delete their accounts. Reports are no longer deleted
  with an account.
- **No new environment variable.**
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged.
- **Dependencies.** None moved in the server, the web app or the mobile
  app.

**API changes.**

- Removed: `GetInstanceStatusResponse.self_deletion` (15) and
  `UpdateSettingsRequest.self_deletion` (11), now reserved.
  `DeleteAccount` is refused only for the owner and the last admin.
- `UserReportSubject.deleted` (9) says a reported account was deleted. A
  case's `filings` are never empty: a reporter who deleted their account
  stays, marked deleted. `UserReportsChanged` is also sent when an
  account is deleted.
- `RenameUser` on a deleted account releases the username it held, and
  sets the display name to the new username.
- In a one-to-one conversation with a deleted account, sends, thread
  replies, edits, reactions, polls and reminders are refused with
  `FailedPrecondition`; reading and deleting your own messages still
  work. `OpenDirectMessage` answers not found for a deleted account.
- `ThreadSummary.at_you` (7), in the reader's half: the unread replies
  hold a mention of the reader or a reply to them.
- `Typing.thread_root_id` (3) and `UserTyping.thread_root_id` (4), set
  for typing in a thread's message box.
- `Channel.alert_count` now counts a voice room's chat, unless voice is
  off for the instance or the space.

**Schema.** 105, up from 104; the floor stays at 97.

**Pinned alongside this release:** LiveKit, Postgres, `cloudflared` and
the noise-removal model are all unchanged from 0.36.0.

**Known issues.** As 0.36.0's: deleting a message above the part of a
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
wait until it is opened; on mobile, an address typed at the email step
and not yet sent is shown to another person who signs in to the same
server before the app is closed; on mobile, "Confirm it's you" at the
email step has no Resend or check button while a link is out; on the
confirm page, when the browser is signed in as an account other than the
link's, Use a different address leads to the signed-in account's own
step or account page; a person held for an address can stay on the email
step for a few seconds after their link confirms on load, when the
page's next request for the account fails; on web, refusals that are not
about the address, other than the email limit, are still shown on the
address field; an email address at an IPv4 literal is still accepted;
Remove background noise turns itself off when a Mac sleeps with a call
open, since the audio stops while it sleeps; its message says the
computer could not keep up also when the model failed to download or
start; a clip or recording open on the same microphone while the switch
is flipped can leave the call with the recording's kind of noise
suppression until the recording ends; the camera and microphone check
shows nothing when a test could not be made or the microphone was lost
during one, and returns to its start; it makes no screen-reader
announcement when recording starts or stops; in the desktop app, a
push-to-talk key held down at Record leaves you unmuted when the test
ends; now and then a microphone is sent as two channels without
silence-skipping, as it was in earlier releases (a race inside LiveKit's
negotiation); a how-to for the relay that replaces an incoming webhook
is not written yet; `stoop admin demote` does not put a bot already in a
voice room out of it; what was typed into New bot is lost when "Confirm
it's you" interrupts it; an ordinary member sees no notice on the
profile of a stopped or deactivated bot; the mobile app's bot profile
has not been tried on a device; a reminder made through `stoop-mcp`
cannot be listed or cancelled through it; `stoop-mcp` is not built for
Windows, and its upload folder is not meant for it; on mobile, animated
custom emoji show as stills in the composer; custom emoji are added and
removed on the web only; the mobile composer's custom emoji have not
been tried on a phone, nor with VoiceOver, TalkBack or dictation; after
someone's role or Who can add emoji changes, Add emoji can show or stay
hidden wrongly until the emoji list is next fetched (the server still
decides); an app left open and visible counts as activity for Last
active; the voice check does not cover a deleted channel's room, so if
closing it fails the people in it stay until they hang up; the reconnect
after a sleep has not yet been tried with a real sleep during a call; on
mobile, animated custom emoji in messages and the picker have not been
tried on a physical iPhone, and their battery use has not been measured;
on iOS, Activity's dots use the system's plain red badge and bell
symbol; a message your own tool posts with a token shows as unread to
you, and in a direct message its 1 on Messages is not cleared by Mark
all read, since your own message has no Activity item; deleting a space
at the moment a message in it alerts someone can fail one of the two
(trying again works); the Reactions tab does not update by itself while
it is open, only when it is opened again or the window comes back into
focus, and the mobile app has no Reactions tab and no switch for the
welcome line; someone an admin adds to a space without an invite gets no
welcome line; a card taken off a link to a message comes back if the
same message is linked in another form, and a link over 2,048 bytes
cannot have its card taken off; Newly listed: the mobile app shows no
typing anywhere, in a channel or a thread; on mobile, a thread's line
under its first message still shows the plain count, not the "@ · N new"
chip; someone reached in a thread only by @channel or @here gets no chip
on its line; after a thread is unmuted, its line's @ comes back only
with the next reply or a reload; renaming a deleted account reaches
other people's open tabs on reload; when the other person in a
one-to-one conversation deletes their account and you share no space
with them, the conversation turns read-only for you on reload; an
upcoming event in such a conversation cannot be cancelled or deleted; on
mobile, the email step still finds out that a sign-in is too old only
after the address is sent (the address is kept); for a moment after a
settings tab opens, its controls are enabled before the server says
whether the sign-in is recent; on web, keyboard focus is lost after Join
voice or Disconnect; the New messages line in a voice room's chat is
placed when the room is opened; at phone width, with five or more people
in a room, the not-joined tiles scroll under the Join voice bar, and the
in-call bar does not come back on a tap; the stage's chat button hides
its unread mark while the in-call bar is faded; on iOS, picking an emoji
in the message box clears undo.

Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.36.0:

- Mobile: badge a voice room's chat on the Spaces tab as a text channel's (461e5bd3)
- Mobile: say in the pane's comment that a voice room's row shows what waits (842f4ede)
- STOOP-712: count a voice room's chat in alert counts (7a201a92)
- Mobile: reload the badges when a space's settings change (5333ffd9)
- STOOP-712: correct alert_count's comment, test voice off for the instance (3eda9b65)
- STOOP-712: badge a voice room's row and read its chat only on screen (bab62b20)
- STOOP-712: name the voice row by its content (ce93d12a)
- STOOP-712: claim the new room before the old call lets go (93347498)
- STOOP-712: keep a mute pressed mid-switch in step with the microphone (74312a98)
- Mobile: a read voice room's name is quiet, as a read text channel's (f660217e)
- STOOP-722: typing indicator in threads (web) (d2d29969)
- STOOP-723: a voice room's page always shows its stage; its row opens, Join voice joins (1944af61)
- STOOP-723: land a link once; keep the not-joined tiles clear of the bar (842a1c74)
- STOOP-723: a deep link's first page is the jump's, whatever the commit order (4eef056f)
- STOOP-723: no timeline before a room's kind is known; full screen covers the chat; Activity keeps the chat's place (4e9f72a6)
- STOOP-723: the stage's chat button wears the room's unread mark while the chat is hidden (d2c03d13)
- STOOP-723: the chat button's mark follows the row's rule, in the on-video palette (f9274b51)
- STOOP-723: the chat button says what its mark means (2ee8bc46)
- STOOP-723: the chat mark's hook in its own file; the mark styled by its own classes (68b6c8ec)
- Mobile: the composer draws mentions as the timeline does (STOOPMOBIL-155) (82496634)
- Mobile: no ring on @channel or @here inside a bare address (STOOPMOBIL-155) (dadd0e82)
- Mobile: the edge blur takes the theme's surface as its tint (aa027a8f)
- STOOP-725: a thread summary says when its new replies are at you (c96725b1)
- STOOP-725: the thread line wears Activity's "@ · N new" when it is at you (8f6d99c2)
- STOOP-725: the line's @ clears with every read that takes its items (c893ff02)
- Mobile: an emoji button in the composer that opens the picker (STOOPMOBIL-149) (6a8dc1aa)
- Mobile: an emoji pick replaces the selection, as on web (STOOPMOBIL-149) (541388d4)
- STOOP-725: the server settles the line's @ after a read the client can't follow (55b71582)
- Mobile: an emoji pick keeps the selection it opened over, and replaces a whole pill on iOS (STOOPMOBIL-149) (e291c674)
- Mobile: an emoji pick keeps a link's words linked and takes the marks toggled at the caret (STOOPMOBIL-149) (8b4bc730)
- Mobile: caretMarksNow's comment back above it (STOOPMOBIL-149) (963368aa)
- Mobile: emoji picks over a pill, a link's edge and a changed draft; the card's row on narrow windows (STOOPMOBIL-149) (e2c7a6f0)
- Mobile: emoji picks keep an empty list line's block, drop a stretched link and give a cancelled selection back (STOOPMOBIL-149) (0d69d227)
- STOOP-725: the server alone says when a thread's line is at you (d1c30475)
- STOOP-725: the server's own item event asks, and a stale answer can't stick (87740810)
- STOOP-725: a reply count change asks again while a lookup is out (88143c48)
- STOOP-725: the thread line's plain count wears Activity's chip too (29d4fc08)
- STOOPMOBIL-157: mobile can ask a server to delete the account, and list the bots that go with it (75caa4bf)
- STOOPMOBIL-157: Delete account on the You tab, with its screen and second ask (478c08c6)
- STOOPMOBIL-157: a one-to-one conversation with a deleted account is read-only (9e245f9e)
- STOOPMOBIL-157: the mobile README says how deleting an account works (d99816b7)
- STOOP-730: everyone may delete their own account; a rename frees a deleted account's name (5c4150d8)
- STOOP-730: reports outlive a deleted account, and its own notes go (e2655f1e)
- STOOP-730: a one-to-one conversation with a deleted account is read-only (9ae6bc0d)
- STOOP-730: account deletion end to end, and the docs for it (939e021d)
- STOOP-730: the self-hosting guide on deleting an account (83051cdb)
- STOOPMOBIL-157: a delete the server took always removes the server, and the screen can't be left meanwhile (df15c98c)
- STOOPMOBIL-157: no thread replies in a one-to-one conversation with a deleted account (9883353d)
- STOOP-730: no conversation is opened with a deleted account (ef8e292b)
- STOOP-730: a case always has a filing, so the empty state goes (53e4c983)
- STOOPMOBIL-157: nothing that writes is offered in a conversation with a deleted account (be4f84ad)
- STOOPMOBIL-157: the email step offers Delete account, as on web (4913dff0)
- STOOP-730: a deleted account's case keeps its Activity items (4f7aa072)
- STOOP-731: an admin frees a deleted account's username (5089d8a4)
- STOOP-731: a conversation with a deleted account is read-only (e2089ad0)
- STOOP-731: the spec finds the deleted account through the filter (4e59d471)
- STOOP-731: a report about a deleted account says so (0a2cebae)
- STOOP-731: nothing in a deleted account's conversation offers a write (06d4b226)
- STOOPMOBIL-157: the deletion explanation says notes to self go too (71903221)
- STOOP-731: freeing a deleted account's name refreshes this session's copies (69c8b59a)
- STOOP-731: the deletion card says notes to self go too (03c15081)
- STOOPMOBIL-157: which bots go with an account is one rule in core (8e58ff2b)
- The document never scrolls under the app (8bc8966e)
- web: ConfirmBanner is shared, with its words and way back given (af6235fa)
- web: a ⋮ menu item can carry a hint at its end (72fb5bb7)
- web: Login and Email tabs ask to confirm it's you up front (49ad2c8f)
- web: Accounts asks to confirm it's you before a role or a reset (db426c8d)
- web: Integrations asks to confirm it's you before a new bot or token (bbafdf0e)
- e2e: Server admin's tabs ask to confirm it's you up front (2820fc43)
- docs: the web app asks to confirm it's you before a form, not after (4ca85cab)
- web: a recent sign-in is judged by the server's clock (a5563b31)
- web: an open login provider dialog keeps working when the window closes (0b0c5443)
- web: the token dialogs on Security sit outside the inert section (62a01381)
- web: a ⋮ item's hint reads apart from its label and keeps the dots (702051df)
- web: test the recent sign-in hook itself on a fast and a slow clock (32e3e103)
- e2e: the after-submit confirm is for a dialog the window closed on (e653aba2)
- web: no single-letter names in what this branch adds (35bbcf70)
- web: the confirm banner's sheet is part of the kit (ac1aa244)
- web: Space settings → Integrations asks to confirm it's you up front (6671769c)
- e2e: space webhooks wait for a recent sign-in under the banner (100a6b45)
- web: no single-letter names in the webhook gating (c5d2f7b2)
- Recent sign-in rule moves to core for the mobile app to share (2429fa45)
- Mobile asks how recent its sign-in is (74cfe186)
- Delete account asks to sign in again before the press (4a6e7a2d)
- Mobile judges a recent sign-in on the server's clock (94e7eb74)
- Delete account waits for a delete out when the window closes (345dbf99)
- Sign in again on Delete account comes back to it (76ff6d30)
- Sign-in's way back keeps the tabs under it and stays on its server (6d29b32e)
- Mobile asks again how recent a sign-in is only for a new session (0b694be6)
- Mobile recent sign-in code names its single-letter variables (1e78e6d8)
- Mobile docs say where a sign-in with a way back lands (32708544)
- Docs name Delete account's recent sign-in check and core/recentSignIn (58d2f316)

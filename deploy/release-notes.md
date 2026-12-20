Stoop 0.38.0

Stoop 0.38.0 is still a beta: the API and schema may change between
minor versions. It upgrades in place from 0.37.0 with no migration, so
`stoop upgrade rollback` takes it back with nothing to undo. What 0.37.0
does with a deactivated account after a rollback is under "For
operators".

**What's in it.**

- **A deactivated account leaves other people's lists.** When an admin
  deactivates an account, it is no longer in the member list, @mention
  suggestions, the new-message list, a channel's or a group's people, or
  member counts, on web and mobile. The lists change at once, without a
  reload, and reactivating the account brings it back everywhere. Its
  old messages, and the mentions of it, stay. While it is deactivated it
  cannot be added to a group or a private channel, and it collects no
  new Activity.
- **A one-to-one conversation with a deactivated person is read-only**,
  on web and mobile, as one with a deleted account is: "{name}'s account
  is deactivated. You can still read this conversation." No new
  conversation with them can be started, and their card and profile do
  not offer Message. Reactivating them makes the conversation writable
  again, also at once.
- **An admin can free a deactivated account's username.** On web,
  Server admin → Accounts offers Change username on a deactivated
  account, beside Reactivate. The display name stays; if the account is
  reactivated, its owner signs in with the new username.
- **Names of people no longer in a space.** On web, an old mention of
  someone who has left the space, or whose account is deactivated, shows
  their current name and still opens their card, and a reaction's
  tooltip names them where it used to say "someone".

**For operators.**

- **No migration and no contract migration.** The schema stays at 105
  and the floor at 97.
- **Rolling back to 0.37.0** needs nothing undone. Deactivated accounts
  show in lists again under 0.37.0, and a conversation with one is
  writable there, as before.
- **No new environment variable.**
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged.
- **Dependencies.** None moved in the server, the web app or the mobile
  app.

**API changes.**

- `MessageAuthor.deactivated` (7) and `PublicProfile.deactivated` (13):
  an admin deactivated the account. Unset for a deleted account, which
  has `deleted` instead.
- `ListMembers` leaves deactivated accounts out; `GetMember` still
  answers for them. The member ids of `ListChannelMembers` and
  `ListGroups`, the new-message list, and the member counts of
  `ListAllSpaces`, `LookupInvite` and `ListAllChannels` leave them out
  too. `UpdateGroup` keeps a deactivated member who is left out of its
  list.
- Adding a deactivated account to a group or a private channel is
  refused with `FailedPrecondition`. So is starting a conversation with
  one through `OpenDirectMessage`; an existing conversation still opens.
- In a one-to-one conversation with a deactivated account, sends, thread
  replies, edits, reactions, polls and reminders are refused with
  `FailedPrecondition`, as with a deleted account; reading and deleting
  your own messages still work.
- `MemberUpdated` is also sent when an account is deactivated or
  reactivated, to the person's spaces, to their own devices (with
  `space_id` empty), and to the people in a direct message with them who
  share no space with them. A rename now reaches those people too.

**Schema.** 105, unchanged; the floor stays at 97.

**Pinned alongside this release:** LiveKit, Postgres, `cloudflared` and
the noise-removal model are all unchanged from 0.37.0.

**Known issues.** As 0.37.0's: deleting a message above the part of a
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
cannot have its card taken off; the mobile app shows no typing anywhere,
in a channel or a thread; on mobile, a thread's line under its first
message still shows the plain count, not the "@ · N new" chip; someone
reached in a thread only by @channel or @here gets no chip on its line;
after a thread is unmuted, its line's @ comes back only with the next
reply or a reload; renaming a deleted account reaches other people's
open tabs on reload; when the other person in a one-to-one conversation
deletes their account and you share no space with them, the conversation
turns read-only for you on reload; an upcoming event in such a
conversation cannot be cancelled or deleted; on mobile, the email step
still finds out that a sign-in is too old only after the address is sent
(the address is kept); for a moment after a settings tab opens, its
controls are enabled before the server says whether the sign-in is
recent; on web, keyboard focus is lost after Join voice or Disconnect;
the New messages line in a voice room's chat is placed when the room is
opened; at phone width, with five or more people in a room, the
not-joined tiles scroll under the Join voice bar, and the in-call bar
does not come back on a tap; the stage's chat button hides its unread
mark while the in-call bar is faded; on iOS, picking an emoji in the
message box clears undo; Newly listed: a deactivated person cannot be
taken out of a group until they are reactivated; on web, the first time
an old mention of someone no longer in the space is drawn, it shows as
plain text for a moment until their profile arrives.

Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.37.0:

- Admins can rename a deactivated person to free their username (681579e9)
- Mark a deactivated account on MessageAuthor and PublicProfile (ffb11b7f)
- Announce deactivation and reactivation as member_updated, DM partners included (0eea35bc)
- Deactivated accounts leave lists, counts and new conversations (4a157e0c)
- Mobile: a deactivated partner's conversation is read-only (cfe79b49)
- Web: a deactivated account leaves lists live and its DM turns read-only (ef3372ab)
- Web: mentions and reactors off the member list resolve by profile (539ee531)
- Mobile: an open conversation reloads on its people's memberUpdated (be4a4e8c)
- Count listed members in chat through the user directory, not by reading users (36966192)
- Refuse adding a deactivated account to a private channel (ba96379c)
- Deactivated accounts collect no Activity or mention rows (5c4a0f48)
- Restore activity_recipients_test.go; move the deactivated-recipient tests and check to their own files (2c5f6b2b)
- Put ListSpaceMembers' comment back above its query (d057409a)
- Resolve Activity recipients before the transaction on every path (f62fc710)

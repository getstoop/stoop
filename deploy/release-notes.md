Stoop 0.31.0

Stoop 0.31.0 is still a beta: the API and schema may change between
minor versions. It upgrades in place from 0.30.0 with two migrations,
both additive, so `stoop upgrade rollback` takes it back. What 0.30.0
does with what 0.31.0 made is under "For operators". Two things change
on every server with this upgrade, with nothing turned on: the time a
sign-in counts as recent for "Confirm it's you" is 30 minutes, from 5,
and a mobile app built from this release needs a 0.31.0 server. Both are
under "For operators" too.

**What's in it.**

- **Events.** A member can post a planned gathering into a space's text
  channel: a title, a start, an optional end, a place and optional
  details. It shows as a card in the channel, and people answer Going or
  Can't go.
  - **Creating one.** On web, `/event` or Create an event in the message
    box's plus menu; on mobile, Event in the attach sheet or `/event`.
    It is offered only in a space's text channel: not in a direct
    message, a voice room's chat or a thread. Anyone who may post in the
    channel may create one, and is marked Going.
  - **The place** is one of a voice room, an in-person place or a link.
    A voice room must be in the same space, one its creator can enter,
    and public when the event's channel is public.
  - **The limits.** A title is up to 80 characters and details up to
    500. The start is in the future and within a year. An end is at most
    7 days after the start; an event with no end lasts an hour. A
    channel holds 50 events that are not over.
  - **The card** shows whether the event is upcoming, happening now,
    ended or cancelled, its time in the reader's own time zone, the
    place, the details and who is going. While it is happening the card
    has Join for a voice room or Open link for a link. A room the reader
    cannot see reads "A private room" and has no Join.
  - **Answering.** A second press takes an answer back. An event takes
    answers until it is over or cancelled.
  - **At the start** the server posts an "Event starting" line in the
    channel, normally within half a minute, and tells everyone who is
    Going as it would a mention: an Activity item, a badge and a push.
    The line has Join while an event in a voice room is happening.
  - **Editing.** Only its creator edits an event, until it is over or
    cancelled. The start cannot be moved once it has come. A changed
    time or place posts an "Event changed" line and tells the people
    going; a changed title or details tells nobody.
  - **Cancelling.** Its creator or a moderator of the space cancels an
    event. The card stays, marked Cancelled, an "Event cancelled" line
    is posted and the people going are told.
  - **Deleting.** The creator cannot delete the card while the event is
    upcoming or happening: they cancel it. A moderator can delete it at
    any time. A delete takes the answers and the lines about the event
    and tells nobody. Deleting a channel removes its events. Deleting a
    voice room leaves the events that named it with no place.
  - **Add to calendar.** On web the card offers Google Calendar, Outlook
    and a calendar file. On mobile it opens the device's own new-event
    screen, filled in, and asks for no calendar permission.
  - A card can be pinned, reported and found in search by its title. A
    blocked person's card is a placeholder, as their messages are.
- **An Events page on web.** The space's row of buttons has Events,
  before Reports, for everyone. The page lists the space's events that
  are not over, from public channels and the private channels you are
  in, under Happening now, This week and Later. A row opens the card in
  its channel. On your own event's row there is an Edit button. The
  Events button carries a count while an event you are Going to is
  happening. There are no past events on the page and no button to
  create one: events are created in a channel.
- **An Events screen on mobile.** Events in the space's row of buttons
  opens the same list in the same groups. A row opens the channel at the
  card, a voice room's row has Join while the event is happening, and a
  long press on your own event's row offers Edit event. The button
  carries the same count.
- **A row of space buttons on mobile.** Under the space's name on the
  Spaces tab: Invite people, Copy link, Mute space, Events and Reports,
  each for those who may use it. Reports carries the count of open
  reports and replaces the Reports row at the top of the channel list.
  Invite people does nothing yet: the mobile app cannot make an invite.
- **Require an email address.** A server admin can turn on Require an
  email address, under Server admin → Accounts. It is off unless turned
  on. While it is on, a person without a confirmed email address is
  asked for one before they can use the server. Server admins and bots
  are never asked.
  - **The email step on web** comes after the terms step, in place of
    the app. The person gives an address and presses Send link, then
    sees "Check your email" with Resend and Use a different address. The
    app opens by itself a few seconds after the link is confirmed, on
    this device or another. Log out is always there, and Delete account
    where the server lets people delete their own account.
  - **The email step on mobile** is the same for each server that
    requires an address, with a button to check again, Sign out, which
    asks first, and the way to the app's other servers.
  - Sending a link needs a recent sign-in. On web an older one is sent
    to Confirm it's you first; on mobile the step offers Sign in again,
    and the address already typed is kept.
  - Someone in a voice room when the step appears is taken out of the
    call by the web and mobile apps.
  - While the rule applies to a person, the Email card on their account
    page has no Remove.
- **A confirmation link goes straight into the app** when it is opened
  in a browser signed in as the account the link belongs to: no button
  to press and no end screen. Anyone else, signed out or signed in as
  another account, presses Confirm as before and then sees "Email
  address confirmed." with a link to sign in or to open Stoop.
  Confirming an address never signs anyone in.
- **A link for an address another account holds** now ends the wait.
  Before, Confirm failed and could only fail again, and the email step
  kept saying "Check your email". The address is dropped, the step goes
  back to asking for one, and the page offers Use a different address
  and Log out.
- **A sign-in counts as recent for 30 minutes**, from 5. This is the
  window in which account and admin changes go through without Confirm
  it's you. The first session of the server's first account counts for
  90 minutes, so first-run setup is not interrupted while the admin
  finds their mail server's details.
- **The limit on confirmation emails says how long to wait:** "Too many
  confirmation emails. Try again in 20 minutes." On web it is no longer
  shown as a fault in the address. The limit is still three an hour for
  each person.
- **An email address whose domain has no dot is refused**, such as
  `casey@example`.
- **Fixed: signing up with a stray space or a capital in the username**
  showed an error although the account had been made. Log in now finds
  the account by the handle as it was stored.
- **The dialog for removing a login provider says who is locked out:**
  accounts with no password and no other provider cannot sign in until
  an admin resets their password.
- **On web, the connection indicator in the space rail** is drawn at the
  weight of the icons beside it, and the rail's tooltips are no longer
  cut off by the channel list in a narrow window.

**For operators.**

- **Two migrations, both additive.** `00088_scheduled_events.sql` adds
  the tables `scheduled_events` and `scheduled_event_responses`.
  `00089_first_session_recent.sql` adds `credentials.recent_until`
  (null) and `users.first_session_pending` (default false). Nothing is
  backfilled or rewritten. There is no contract migration; the floor
  stays at 70.
- **Rolling back to 0.30.0** needs nothing undone. 0.30.0 ignores the
  new tables, columns and setting. While it runs:
  - An event's card and the lines about it read "Update Stoop to see
    this message." Nobody can create, answer, edit or cancel an event,
    and no start line is posted. After the return to 0.31.0 an event
    that is still happening gets its start line late, and one whose
    whole length passed gets none.
  - Message retention, where it is set, treats the card of an event that
    is not over as any other message and can delete it, and the event
    with it.
  - Require an email address holds nobody. The setting is kept and is in
    force again after the return.
  - A sign-in counts as recent for 5 minutes again.
  - A mobile app built from 0.31.0 does not accept a 0.30.0 server: see
    the mobile app below.
- **Require an email address is off until you turn it on.** It can be
  turned on only once email is set up and the public address is set.
  Before you do:
  - Tell your members. Everyone without a confirmed address, existing
    accounts included, is stopped at the email step the next time their
    app asks the server anything.
  - A held person can add an address, confirm it, accept the terms, sign
    out and delete their account, and nothing else. Their personal
    tokens are held with them. Server admins, the owner, bots and
    webhooks are never held.
  - Each link counts against the server's hourly email cap (100 unless
    you changed it, under Server admin → Email), and each person can ask
    for three an hour.
  - A mail server that is on but not delivering leaves everyone without
    an address held, since their links never arrive. An admin is never
    held, so an admin can fix the mail settings or turn the switch off.
  - Turning email off or clearing the public address later stops the
    rule holding anyone; the Accounts tab then says it is not in force.
  - Pushes still go to a held account, and a reminder a held person set
    earlier still posts.
  - The server puts nobody out of a voice room. The web and mobile apps
    from this release leave the call when the email step appears; an
    older app stays in the room until the person leaves.
- **The 30-minute recent sign-in applies with the upgrade.** It covers
  every change that asks Confirm it's you: email, password, the server's
  email settings and the rest. There is no setting for it.
- **An address with no dot in its domain** is refused when a person adds
  or changes their address and when they ask for a password reset link.
  An account that already has one confirmed can no longer ask for a
  reset link; it can still sign in and change the address. A login
  provider that reports such an address, `admin@localhost` for example,
  makes the account without an address. The mail server's own From
  address and test recipient are not checked this way.
- **A new job**, `deliver_event_starts`, runs every 30 seconds and posts
  the start lines. Diagnostics lists it as "Event starts". It leaves as
  many rows in `jobs` as reminder delivery does: the two together hold
  40,320 at the default retention. If the server was down over an
  event's start, the line is posted late while the event is still
  happening and not at all once it is over.
- **Who is told about an event.** Only people who answered Going, at the
  start, at a change of time or place and at a cancel. It is a mention
  to them, so a muted channel or space, Do not disturb and "active
  elsewhere" apply, and there is no switch of its own. Creating an event
  marks the channel unread and alerts nobody.
- **Message retention keeps the card of an event that is not over**,
  however long ago it was posted, and takes it with the rest once the
  event is over.
- **Bots and personal tokens** that may post can create, answer, edit
  and cancel events under the rules a person meets. Listing a space's
  events needs a token that reads the whole space. Outgoing webhooks are
  not sent an event's card, an answer or a line about it.
- **One new server setting, `require_email`**, the switch above. No new
  environment variable and no new permission: cancelling or deleting
  someone else's event uses `messages.moderate`.
- **The mobile app** built from this release needs a 0.31.0 server: its
  check, which accepted 0.24.0 or newer, now refuses anything older when
  a server is added. A server saved in the app earlier is not checked
  again, and against an older one the Events screen and an answer say
  the server needs an update. Upgrade the server before people update
  the app, and expect the same if you roll back. The app has one new
  native package (`expo-calendar` ~58.0.8) and blocks the two Android
  calendar permissions it would declare, so an app built from source
  needs `make mobile-prebuild` and a full rebuild.
- **Update the mobile app along with the server.** A mobile app from
  before this release shows an event's card and the lines about it as
  "Update Stoop to see this message.", though it is still pushed the
  notice at the start. It has no email step either: on a server that
  requires an address, a held person is refused by the server and adds
  their address on web.
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged.
- **No dependency moves** in the server or the web app. The mobile app
  adds `expo-calendar`.

**API changes.**

- `ChatService` gains `CreateEvent`, `SetEventResponse`, `UpdateEvent`,
  `CancelEvent` and `ListEvents`. `CreateEvent` and `UpdateEvent` are
  gated as `SendMessage` is and take a space's text channel only;
  `UpdateEvent` is its creator's alone and takes the whole event.
  `SetEventResponse` is gated as `ToggleReaction` is. `CancelEvent` is
  for the creator or `messages.moderate`. `ListEvents` is gated as
  `SearchMessages` is and returns at most 100 cards, earliest start
  first. A refusal about one field names it; a 51st open event in a
  channel is `ResourceExhausted`; a write to an event that is over or
  cancelled is `FailedPrecondition`.
- Three new system message kinds: `scheduled_event` (10), the card;
  `event_started` (11); and `event_changed` (12), for a change of time
  or place and for a cancel. None is quiet. `message.proto` gains
  `ScheduledEvent`, `EventPlace`, `EventStarted`, `EventChanged` and the
  enum `EventResponse`. A card carries `going` and `not_going`, limited
  to people who can read the channel now, and a `revision` that counts
  the edits and the cancel. A client that does not know a kind should
  skip it.
- `DeleteMessage` on an event's card is `FailedPrecondition` for its
  creator while the event is upcoming or happening, unless they hold
  `messages.moderate`. Deleting a card also deletes the lines about it.
- `DeleteChannel` on a voice channel clears it from the events that
  named it and sends each card again as `message_updated`.
- A push's `preview` for a line about an event is "Event starting: ",
  "Event changed: " or "Event cancelled: " and the title. Its kind is a
  mention's.
- `GetInstanceStatusResponse` gains `require_email` (field 27) and
  `UpdateSettingsRequest` gains `require_email` (field 20). Turning it
  on while the server cannot send links is `FailedPrecondition` on that
  field.
- `GetMeResponse` gains `email_required` (field 4). A held caller is
  refused every call but `GetMe`, `Logout`, `Reauthenticate`,
  `ListIdentities`, `ListSessions`, `RequestEmailChange`,
  `ResendEmailConfirmation`, `CancelEmailChange`, `AcceptTerms` and
  `DeleteAccount`, with `FailedPrecondition` and a `Stoop-Email:
  required` header. The socket upgrade and the file routes answer `403`
  with the same header, and an open socket whose owner becomes held is
  closed with code 4002.
- `RemoveEmail` is refused when it would leave the caller held.
- `ConfirmEmailRequest` gains `only_if_mine` (field 2) and
  `ConfirmEmailResponse` gains `confirmed` (field 1). With
  `only_if_mine`, the call confirms only for a session of the link's own
  account; for anyone else it changes nothing and answers `confirmed:
  false`. An unflagged call behaves as before.
- `ConfirmEmail` for an address another account holds is still
  `AlreadyExists`, now with a `Stoop-Email: taken` header, and drops the
  pending address and its links.
- `RequestEmailChange` checks the recent sign-in before the hourly
  limit, so a refusal for an old sign-in uses up no email. Past the
  limit the message names the wait; the code and the `Retry-After`
  header are unchanged.
- `Session` gains `recent_until` (field 7), set only on the first
  session of the server's first account.
- `Login` looks the account up by the username trimmed and lowercased,
  as `Register` stores it.

**Schema.** 89, up from 87; the floor stays at 70.

**Pinned alongside this release:** LiveKit, Postgres and `cloudflared`
are all unchanged from 0.30.0.

**Known issues.** As 0.30.0's: deleting a message above the part of a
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
put back after a report dialog opened from a person's card closes. Newly
listed: someone going to an event who has blocked its creator is told
nothing at its start; the Events page and screen show the first 100
events and have no further pages; a voice room created or deleted while
the event form is open may not show in, or leave, the form's list of
rooms; the event form on web accepts a few malformed links that the
server then refuses, on the Link field; the Google Calendar and Outlook
links are not documented formats and may stop working, and the Outlook
link is for personal accounts; on mobile, Add to calendar on iOS 16 says
"Couldn't open the calendar"; after a jump to an older part of a
channel, an event's start line can show Join when the event has since
been moved or cancelled; on mobile, Invite people in the space's row of
buttons does nothing; the server does not put a held person out of a
voice room, pushes still reach a held account, and a reminder a held
person set earlier still posts; on mobile, a call on one server carries
on when that server begins to hold the account while another server is
on screen, until the first is opened; on mobile, while a server shows
the email step a notification tapped for another server does not open
it, and the held server's badges wait until it is opened; on mobile, the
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
still accepted.
Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.30.0:

- Mobile: space action row under the space's name (c2dd1130)
- STOOP-643 Events: server foundation and shared wording (0de725eb)
- STOOP-643 Events: cap an event's length, tighten its link, soften the report copy (f6bbd659)
- STOOP-643 Events: read the clock under the lock; word a time change whole (95f83c53)
- STOOP-644 Events: post the start line and notify people going (b118d7c1)
- STOOP-644 Events: say what the channel lock does and does not hold (9b59eb9f)
- STOOP-645 Events: edit, cancel and the delete rules (185969de)
- STOOP-645 Events: review fixes for edit, cancel and delete (0a160b3f)
- STOOP-646 Events: web create and answer (29a01abb)
- STOOP-646 Events: say mobile hides a blocked person's card too (aa84f04e)
- STOOP-646 Events: refetch a card's copies after an edit or a cancel (9e4c0d81)
- STOOPMOBIL-130 Events: mobile card and add to calendar (f639409c)
- STOOPMOBIL-130 Events: calendar from the menu waits for its modal; room link as location (5fbb2a90)
- STOOP-645 Events: an edit follows the channel's post policy (079ac6ca)
- STOOPMOBIL-130 Events: say what mobile now builds (a24433bf)
- STOOPMOBIL-130 Events: test a blocked person's card shown and hidden again (467b8a56)
- STOOP-646 Events: no field error on a form just opened (f50e4d00)
- STOOP-647 Events: web edit, cancel, delete and add to calendar (5242bf66)
- STOOP-647 Events: say why an end can't go, keep a roomless event placeless (3d557109)
- STOOP-647 Events: one eventPermissions, shared with mobile (2fa022da)
- STOOP-648 Events: web Events page and sidebar button (cd0ee538)
- STOOP-648 Events: hide the Events page's blurb at phone width (86f8348c)
- STOOP-648 Events: a cancelled event leaves the open Events page (8b836ce1)
- STOOPMOBIL-130 Events: fetch the channel's rooms again when voice is turned (70250d2d)
- STOOP-647 Events: calendar menu gives focus back; unchanged times kept as sent (9b13070b)
- STOOP-648 Events: refetch the list after a first load; wrap long channel names (d151474c)
- STOOP-645 Events: event tests read what was published without waiting (551e803b)
- STOOPMOBIL-131 Events: mobile create, edit and cancel (c0822694)
- STOOPMOBIL-131 Events: end opens on the start's day; one shared eventPermissions (cf9153cc)
- STOOPMOBIL-131 Events: an edit sends back the event's own times (e82894f6)
- STOOPMOBIL-132 Events: mobile Events screen (1918639f)
- STOOPMOBIL-132 Events: a live row keeps its going tick beside Join (9eebc23f)
- STOOPMOBIL-132 Events: the screen lists with web's Events page rules (429ffa4f)
- STOOPMOBIL-132 Events: a row's place moves under its time when both won't fit (9101d7e4)
- STOOPMOBIL-132 Events: the screen asks who the reader is with its list (4a1f4044)
- STOOP-649 Events: edit from the Events page; badge the button while you're at one (a9c4e0c3)
- STOOP-649 Events: a bigger Edit target, named for its event (575aa6b8)
- STOOPMOBIL-133 Events: edit from the Events screen; a badge for a live event you're going to (f70ddf28)
- STOOPMOBIL-133 Events: the badge reloads with the pane, asks the reader once, and redraws only its row (406e0f8b)
- STOOP-650 Events: event lines at a reminder's size, with Join on the start line (74a711ac)
- STOOP-650 Events: Join follows every change after the start line (255d20ba)
- CI: give each Go package twenty minutes of tests, not ten (a41e4e8a)
- Required email: proto fields for the setting and the held flag (9a89b1a5)
- Required email: the require_email setting (68e6ce22)
- Required email: hold people without a confirmed address (bd2c8f3e)
- Required email: refuse a held caller on the socket and file routes (05561f93)
- Required email: end-to-end tests over HTTP (e960e710)
- Required email: docs (65096158)
- Required email: let a held person read identities and sessions (6686fe77)
- Email change: check the recent sign-in before the hourly limit (f23cfc5f)
- Required email: refuse only turning the setting on (32dd82a3)
- Required email: say what the hold does and does not cover (461f2675)
- Email: move the link-sending check into its own file (15a88f66)
- Required email (web): watch for the Stoop-Email refusal (0a2391f0)
- Required email (web): account page forms shared, no Remove when required (8256feb7)
- Mobile: read the email hold from GetMe and catch its refusals (68580545)
- Required email (web): the email step (054ace81)
- Mobile: calls to add, resend and cancel an email address (b54c8de0)
- Required email (web): the Server admin switch (2ea5706e)
- Mobile: the email step, after the terms gate (56ecd553)
- Required email (web): browser spec for the email step (4797ee84)
- Mobile email step: say the server's own Unavailable (4a0d3818)
- Required email (web): step confirms up front, leaves voice, moves focus (9ae97f6c)
- Mobile email step: Sign in again keeps the session until replaced (5587ebd0)
- Required email (web): ask GetMe again only on the email close code (b82a3788)
- Mobile README: put the email step after the whole terms gate section (9be95fad)
- Required email (web): the switch waits for the accounts list it counts (f285469b)
- Mobile email step: the newest question's answer wins (68f3ce04)
- Required email (web): spec checks the Email card has no Remove (b35488e8)
- Mobile socket: wait out an email hold instead of redialing (50069d2d)
- Required email (web): Resend keeps focus while it sends (347b1667)
- Mobile email step: the server switcher row at its foot (e3f60820)
- Mobile socket: give up a dial under way when the account is held (9aa65ccb)
- Mobile email step: always ask again on coming back to the app (9699cbee)
- Mobile email step: retry a question that couldn't reach the server (605b19dc)
- DotsMenu: a scroll that doesn't move the button leaves the menu open (855ff8e1)
- Server admin: Accounts cards wait for the status they read (b647a8db)
- Mobile email step: ask GetMe when an address turns out confirmed (3cf3c54d)
- Required email (web): the admin note names what is missing (b341d868)
- Required email (web): a refused dial asks GetMe once per streak (19126806)
- useRecentSignIn: no stale "false" on the render the sessions land (1c0303dd)
- Required email (web): the step takes focus when it replaces the app (a1caf1c9)
- useRecentSignIn: a timer that fires early still closes the window (0445d2c7)
- Server admin: a failed status doesn't hold the Accounts tab (9d066389)
- Required email (web): the socket's ask restarts GetMe (a651bc6a)
- Required email (web): the turn-on question doesn't claim everyone has an address (8043777f)
- The first account's first session counts as a recent sign-in for 90 minutes (97c87d07)
- useRecentSignIn honours the first session's longer window (716ceff3)
- Docs: the first session's longer recent sign-in window (4164bd4e)
- Required email (web): the turn-on question counts who will be asked (4e5c0fde)
- Required email (web): format the reworded test (c9df2997)
- Required email (web): the turn-on question gives no count (c5a10a98)
- First session: a late first sign-in gets no longer window (e2281009)
- Required email (web): ask GetMe again after every send; cards don't re-ask a failed status (1d1e5e55)
- Login finds the account by the handle as Register stored it (ce42aa14)
- Login: the guard comment says normalized, not as typed (ae6fe58a)
- Required email (web): the step says the server's admins require the address (2fa168bf)
- Required email (mobile): the step says the server's admins require the address (ba45a1be)
- Required email (web): the step says member accounts, as the operator worded it (7f993d71)
- Required email (mobile): the step says member accounts, as the operator worded it (6a82abf3)
- Required email (mobile): Confirm it's you says the admins require the address (08d224f9)
- Recent sign-in window is 30 minutes, not 5 (fbf2f063)
- Recent sign-in: the rule's comment says 30 minutes (bd49738d)
- Recent sign-in: test that a 29-minute-old session still counts (f1a1f741)
- Required email (web): the confirm page offers a way back to sign in and into the app (55c02380)
- Required email (web): the confirm page's two links share one line (3e170b0b)
- Required email (web): Back to sign in on the confirm page ends the session first (7af77f36)
- Required email (mobile): the sent step asks again every 5 seconds while the app is open (a5b59621)
- Required email (mobile): a waiting question never takes the step down (c2cbd412)
- Required email (mobile): a check button on the sent step (f471a97f)
- Required email (mobile): the check button's whole 44pt takes touches (a5a83b00)
- First session: the tests age sessions 31 minutes, past either window (cd445fb7)
- Recent sign-in: run CI on the merged branch (c92f5701)
- Mobile: leave the call when the email step goes up (45959442)
- Email step: re-check every 5 seconds on Check your email (6d1db13b)
- Confirm email: a taken address stops waiting, and the page says where to go (0a50d2b7)
- Confirm email: ask GetMe again whoever was looking when Confirm was pressed (d8a11c36)
- Mobile email step: say how Resend and the check went (61f5a524)
- Mobile email step: Use a different address keeps the link already out (74bda270)
- Mobile email step: Sign out asks first (ec4fbc5e)
- Mobile email step: keep the typed address across Sign in again (b761ce19)
- Mobile README: the email step's feedback, Cancel, sign-out ask and kept address (14c2a774)
- Mobile email step: review fixes for the kept address and the check's line (153f80d0)
- Docs: bring the email step's description in line with main (d1f42000)
- Email limit: say how long to wait, and not on the address field (55f962d5)
- Require email: browser tests for an existing member (285bfeb1)
- Login providers: the remove dialog says who is locked out (b21d9cf9)
- Refuse an email address whose domain has no dot (d2442155)
- Mobile email step: the kept address survives the step mounting twice (59273b81)
- Mobile email step: the kept address goes once the person edits or cancels (cb48173b)
- Tests: copy a migrated template database instead of migrating each one (902c2409)
- Tests: name the loop variable in MigrationsDigest (8ab0da8f)
- Tests: take pool settings in the test URL and scope the template to its base database (eb7cb7ca)
- Confirm an email link on load for its own signed-in account (bc931cb9)
- Keep the confirm page's ways out away until its call on load is over (fc6a28b7)
- Refine the realtime indicator in the space rail (751483b4)
- Regenerate mobile theme for the rail stacking token (794c291c)

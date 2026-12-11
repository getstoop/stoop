Stoop 0.32.0

Stoop 0.32.0 is still a beta: the API and schema may change between
minor versions. It upgrades in place from 0.31.0 with no migration, and
`stoop upgrade rollback` takes it back. It brings optional noise removal
for the microphone in voice rooms, on web and in the desktop app, and a
dialog to check your camera and microphone during a call. The server
binary and image are about 18 MB larger, and the content policy now
lets the browser compile WebAssembly: if you set a content policy of
your own in front of Stoop, see "For operators" before you upgrade.

**What's in it.**

- **Remove background noise.** A switch in the microphone menu of a
  voice room that runs an open-source noise-removal model
  (DeepFilterNet) in your own browser before your voice is sent. It is
  off unless you turn it on, and the browser's own noise suppression,
  as before, stays the default.
  - **Where it is offered:** Chromium browsers on a computer (Chrome,
    Edge and the like) and the desktop app. Not in Firefox, Safari or
    any phone browser, and not in the mobile app. Where it is not
    offered the menu is as it was.
  - **The strength.** While it is on, a slider from Less to More sets
    how much noise is removed. It starts in the middle and never goes
    to full, which makes voices sound robotic.
  - **The first time** it is turned on, the browser downloads the model
    (about 18 MB) from your Stoop server, and says so while it does. The
    browser's own suppression carries on until the model is running.
    Later calls start with it on and reuse the download.
  - **The choice is kept in the browser**, switch and strength, not on
    your account: another browser or computer starts with it off.
  - **If the computer cannot keep up**, or the model fails to download
    or start, it turns itself off, the browser's own suppression comes
    back and the menu says so. Turning the switch on again tries again.
- **Check camera and microphone.** A link at the end of the microphone
  menu and the camera menu during a call opens a dialog with your
  camera's picture, the camera and microphone pickers, your input level
  and Remove background noise where it is offered.
  - **Record a test** records up to 15 seconds and plays it back under
    "How you sound to others": your voice after the same compression
    and noise removal the call uses. It runs entirely on your computer,
    so it does not show what a poor network does.
  - **You are muted to the room while a test runs.** Record mutes you if
    you are not; unmuting by any route ends the test. Afterwards the
    dialog unmutes you only if it muted you and you have not touched
    your mute since. With push to talk on, it never unmutes you.
  - A camera or microphone picked in the dialog becomes the call's, as
    it does in the menus. The recording is kept in memory only, and is
    gone when you record again or close the dialog.
- **Fixed: a stretched camera preview.** With your camera off in a call,
  the preview in the camera menu opened the camera at its default shape
  rather than the one the call uses, and could look stretched.
- **The microphone level test** in the menu now asks for the browser's
  voice isolation too, as the call does, where the browser supports it.

**For operators.**

- **No migration.** The schema stays at 89 and the floor at 70.
- **Rolling back to 0.31.0** needs nothing undone. The noise-removal
  choice is stored in each browser, and 0.31.0 ignores it: calls use
  the browser's own suppression again, and the choice is back in force
  after the return to 0.32.0.
- **The content policy allows WebAssembly.** `script-src` gains
  `'wasm-unsafe-eval'`, which lets the browser compile WebAssembly and
  nothing else. Stoop sets this header itself. If a proxy in front of
  Stoop sets a content policy of its own, add `'wasm-unsafe-eval'` to
  its `script-src`, or the model does not start and the switch turns
  itself off each time it is tried.
- **The server binary and image are about 18 MB larger**, with the
  model's files (85 MB, from 67 MB, on macOS arm64).
- **The model runs in the speaker's browser, never on the server.** The
  server only serves its files, at `/denoise/`, and nothing is fetched
  from anyone else. Each browser downloads the 18 MB once, the first
  time someone turns noise removal on there; later loads ask the server
  whether the files changed and get a few hundred bytes back. A private
  window has no lasting cache and downloads them again. On a fast
  computer the model takes about 4% of one core; a slow one falls back
  as above.
- **Files outside `assets/` now carry an `ETag`** (icons, the manifest,
  the model's files and the notices), so browsers revalidate them
  instead of downloading them again. They stay `Cache-Control:
  no-cache`. The hashed files under `assets/` are unchanged.
- **Third-party notices.** The licence texts of the open-source
  software Stoop is built from are now served as plain text: the
  server's Go modules and the web app's npm packages at
  `/THIRD-PARTY-NOTICES.txt`, and the model's Rust crates and the Rust
  standard library at `/denoise/THIRD-PARTY-NOTICES.txt`. DeepFilterNet
  is under MIT or Apache-2.0, and its own texts are at
  `/denoise/LICENSE-MIT` and `/denoise/LICENSE-APACHE`. Nothing in the
  app links to them. None of the dependencies they cover is under a
  copyleft licence. What a release still ships without a notice (inside
  the Docker image, for one) is listed in `docs/releasing.md`.
- **Building from source.** `make build` embeds the model and the
  notices only if they were built first: `make denoise-model` (needs
  Docker; about a minute on a laptop) and `make notices`. Without the
  model's files the switch is simply not offered. `make docker` builds
  the model, but has the root notices file only after `make notices`.
- **The microphone is sent as before**, now set by Stoop rather than
  left to LiveKit's defaults: Opus capped at 48 kbps, mono, with
  silence-skipping (DTX) and redundancy (RED). LiveKit needs no change.
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged. Noise removal and the check
  run in the app as it is, though neither has been tried there yet.
- **The mobile app** has nothing new in this release.
- **No dependency moves** in the server, the web app or the mobile app.

**API changes.** None.

**Schema.** 89, unchanged; the floor stays at 70.

**Pinned alongside this release:** LiveKit, Postgres and `cloudflared`
are all unchanged from 0.31.0. New: the noise-removal model is built
from DeepFilterNet commit `7b14b895fe7fc42cab72b4a4c1e49c982bd6404b`,
pinned in `deploy/Dockerfile.denoise`. It is not a tagged release:
DeepFilterNet's last release, v0.5.6, has no WebAssembly build.

**Known issues.** As 0.31.0's: deleting a message above the part of a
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
still accepted. Newly listed: Remove background noise turns itself off
when a Mac sleeps with a call open, since the audio stops while it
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
inside LiveKit's negotiation).

Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.31.0:

- STOOP-662: one builder for the outgoing microphone (f89da626)
- Set the microphone's send settings in Stoop, not LiveKit's defaults (0908abfe)
- STOOP-662: correct two comments on the outgoing microphone (a4420f11)
- Keep the mic check out of the publish's way; say why mono is stated (cf8cf3f8)
- STOOP-663: build and ship the noise-removal model; allow WebAssembly in the CSP (c2c0992c)
- STOOP-663: review fixes for the model build (57e6b546)
- Let browsers revalidate static files outside assets/ (ed61025d)
- Test HEAD revalidation of a static file (0c5a5617)
- Bump actions/setup-node from 7.1.0 to 7.2.0 in the actions group (f70bb309)
- STOOP-664: run the noise-removal model on the call's microphone (0a5562fa)
- STOOP-664: the noise removal switch and slider in the microphone menu (cfaaeaa8)
- STOOP-664: document noise removal (bae1007c)
- STOOP-664: review fixes for noise removal (f6ef7dd3)
- STOOP-664: fixes from the pull request review (b8183a1e)
- STOOP-664: accept the older names for the model files' types (23325bb0)
- STOOP-665: record the microphone through a local loopback (795b4d9b)
- STOOP-665: the camera and microphone check dialog (3cf65f3b)
- STOOP-665: browser spec and docs for the camera and microphone check (98ac7482)
- STOOP-665: review fixes for the camera and microphone check (4bd35894)
- STOOP-665: open the camera preview as the call opens its camera (5fcd02aa)
- STOOP-665: let the test's microphone go when a test ends mid-start (835fb93c)
- STOOP-665: wait out a mute still on its way; say why a refused microphone fails (243ebd93)
- STOOP-665: wait for every mute change still on its way, not only the newest (95e9a06e)
- STOOP-665: close the loopback at once when a test ends mid-connect (817fdef3)
- STOOP-668: ship third-party notices for the server, the web app and the model (90d65741)
- STOOP-668: give the model's notices the Rust standard library and real texts for two crates (1d035386)
- STOOP-668: refuse an empty licence text (f63e80c5)

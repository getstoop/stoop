Stoop 0.28.0

Stoop 0.28.0 is still a beta: the API and schema may change between minor
versions. It upgrades in place from 0.27.0 with no migration, so
`stoop upgrade rollback` takes it back with nothing to undo. The server's
own code is unchanged from 0.27.0: this release is the web app the server
carries, the mobile app, and documentation.

**What's in it.**

- **Video in voice rooms on mobile.** While you are in a call:
  - **Other people's cameras** fill their tiles on the Stage.
  - **A shared screen** sits on top of the Stage, over the tiles. One
    button shows it full screen, where a pinch or a double tap zooms, a
    drag moves it, and it turns with the phone. When two people share,
    the newest is on top and the other opens from its owner's tile. The
    mobile app shows a shared screen; it cannot share one.
  - **Your own camera.** The Stage's foot is Mute, Camera, Output and
    Leave. Your picture is in your own tile, mirrored while the front
    camera is in use, with a button that switches between front and
    back. The camera is off at every join. If the phone refuses the
    camera, the call goes on and the foot says so over an Open Settings
    link.
  - **The camera keeps sending when you leave the room's screen.** While
    it is on, the call bar, the call pill and the room's Chat view show
    a camera button; pressing it turns the camera off.
- **A profile screen on mobile**: picture, name, pronouns, handle,
  presence, local time, bio, time on the server and the spaces you
  share. View profile in a direct message's menu opens it, and so does a
  row in a Members list. It has a Message button (Edit profile and Your
  notes on your own), and its menu holds Copy mention and Block or
  Unblock, so someone blocked can now be unblocked on mobile. People in
  a group conversation's menu lists who is in it.
- **The pages before sign-in have a new layout on web.** Log in, create
  account, an invite's landing page, first-run setup, forgot and reset
  password, Confirm it's you, the email confirmation page, the desktop
  sign-in pages and the "Open in the Stoop app" page all share one
  frame: the server's icon, name and description on the left (on setup,
  Stoop's mark and the list of steps), the task on a panel on the right,
  stacked on a narrow screen.
  - Password fields have Show and Hide.
  - Setup lists its steps on the left, with done and skipped ones
    marked, in place of the progress bar. A narrow screen shows a
    "Step N of M" line instead.
  - Confirm it's you shows your username in a field you cannot change.
  - On an invite's landing page the invited space is under the server's
    name, and a code that came with the link is no longer shown as a
    field. It is still sent.
  - The words on these pages and what each one does are otherwise
    unchanged.
- **A shared screen on web goes out at up to 1440p**, from 1080p, still
  at 15 frames a second, and is no longer blurred on a high-density
  display, where it used to be drawn from the half-size copy.
- **In the desktop app, a link to a page on the same server opens in
  place**: another channel, a space, a profile, an invite. Nothing
  reloads and a call carries on. A click with a modifier key held still
  opens the browser, as do links to files. One click on a posted invite
  link joins you, as it did by way of the browser.
- **Hovering a grouped message on web shows its time** in the picture
  column.
- **"… is typing" on web sits under the message box**, where it no
  longer covers the newest messages.
- **Tunnel, Tailscale and LiveKit status read as one line with a
  coloured dot** on the Hosting tab and in setup: "Running", "Not
  running", "Connecting to Cloudflare…", "Waiting for you to authorise
  the node", "Not connected".
- **Fixed on web: a Tailscale node with an error no longer reads as
  running.** The server reports a node as running, with its address,
  when the tailnet has no HTTPS certificates or Funnel lacks its node
  attribute; the line said "Running at…" over the error while nothing
  was served there. It now says "Not connected".
- **Fixed on web: a pre-login page no longer flickers between "Loading…"
  and its form** every few seconds when the server's status cannot be
  read.
- **Fixed on web: a voice stage height saved in a tall window** no
  longer pushes the chat and the drag handle out of reach in a shorter
  one.
- **Fixed on mobile, Android: the sound of a screen shared after you
  joined**, by someone already in the room, now arrives. The same fault
  would have kept their camera or screen from showing.
- **Fixed on mobile: blocking someone closes an open conversation with
  them**, groups included, and the confirmation says groups are hidden
  too.

**For operators.**

- **No migration and no contract migration.** The schema stays at 82 and
  the floor at 70.
- **Rolling back to 0.27.0** needs nothing undone.
- **A screen share can use more of your uplink.** Its ceiling is now
  5 Mbps for each viewer, so five people watching a busy screen can take
  up to 25 Mbps up from the server; a still or small screen sends less.
  Behind Cloudflare Tunnel that traffic goes through the relay. The
  numbers are in `docs/self-hosting/voice.md`.
- **The "Open in the Stoop app" page now asks the server who it is.** A
  shared link opened in a browser used to ask the server nothing before
  the person chose. It now reads the server's public name, description
  and icon, which the login page already shows to anyone. It still asks
  nothing about the link.
- **No new environment variable or server setting.**
- **The mobile app** built from this release still accepts a server of
  0.24.0 or newer, and video in voice rooms needs nothing new from the
  server. It has one new native package (`expo-screen-orientation`
  58.0.3) and a new camera sentence in the iOS permission prompt, so an
  app built from source needs `make mobile-prebuild` and a full rebuild.
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged. Links to the same server open
  in place in Stoop Desktop 0.6.0. A link to a page on another server in
  the app's list still opens the browser there; a later desktop release
  switches to that server instead.
- **No dependency moves** in the server or the web app.

**API changes.** None.

**Schema.** 82, unchanged; the floor stays at 70.

**Pinned alongside this release:** LiveKit, Postgres and `cloudflared`
are all unchanged from 0.27.0.

**Known issues.** As 0.27.0's: deleting a message above the part of a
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
they next report. Newly listed: on mobile, closing a full-screen share
while the phone is held sideways shows the room turning upright for a
moment; on mobile, a camera drawn across the width of the phone can be
received at 1080p, which is heavy on mobile data; two screens shared at
once have not been tried on a phone; on mobile, blocking someone from a
Members list leaves the notifications already delivered from them in the
tray; on web, setup's voice step still draws its status its own way, not
as the new status line.
Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.27.0:

- The unread and DM specs stop asking inside two known races (ac43f65f)
- STOOPMOBIL-106 Mobile: a profile screen, from a DM's menu and member lists (2635b737)
- Hovering a grouped message shows its time in the gutter (97f217a3)
- Mobile profile: shared spaces follow the reader's own spaces (db8fe8a5)
- STOOPMOBIL-108 Mobile: other people's cameras in their Stage tiles (56be10c3)
- Mobile: the call's room on two peer connections (ffdfd6b7)
- STOOPMOBIL-109 Mobile: a shared screen on top of the Stage, and full screen (da24d5bb)
- Mobile: a zoomed share follows the fingers, and starts again when its shape changes (429af4f3)
- Web: the typing line moves under the composer (e3b3e1d6)
- Web: shared screens ask for the layer the screen can show (c1ac8594)
- STOOPMOBIL-110 Mobile: your own camera in a voice room (e4d5a635)
- STOOPMOBIL-112 Mobile: a full-screen share turns with the phone (deb8cc40)
- STOOPMOBIL-111 Mobile: a camera button away from the Stage while your camera is on (c59b5036)
- Voice stage: a saved height never outgrows the pane (26cba4e8)
- Web: a shared screen goes out at up to 1440p (8e7eb1e6)
- STOOP-610: put the login page on a front door frame (78ce3443)
- STOOP-610: share the password field and add a wide form column (cd8e3171)
- STOOP-610: make Show/Hide a kit part and check the typed invite code (2cfe8b6e)
- STOOP-610: settle the login page when the status fails, fix the registration spec (8306a8b7)
- STOOP-611: put first-run setup on the front door frame (ac549f05)
- STOOP-611: fixes from review of the setup frame (1942faf3)
- STOOP-611: make the summary's Set up the row's full height (f7ef6ab7)
- STOOP-611: say where setup picks up on the phone's resume page (e6770eea)
- Desktop: a link to a page on this server opens in place (3bad4ed4)
- Leave alone a link in an editor and an address no route matches (34887a7f)
- STOOP-613: put the confirm, desktop hand-off and link gate pages on the front door (bbc37025)
- STOOP-613: say exactly what the link gate asks the server (4573c049)
- STOOP-613: show Confirm it's you's loading state inside the frame (657760a8)
- STOOP-615: tunnel, Tailscale and LiveKit status as one row with a dot (bc39c8da)
- STOOP-615: plain status row; Tailscale errors read as not connected (f6a4197c)
- STOOP-612: put forgot and reset password on the front door frame (4f8d40a7)
- STOOP-612: keep forgot password in the frame while the status loads (ee55d2ee)

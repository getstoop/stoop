Stoop 0.29.0

Stoop 0.29.0 is still a beta: the API and schema may change between minor
versions. It upgrades in place from 0.28.0 with no migration, so
`stoop upgrade rollback` takes it back with nothing to undo. The server's
own code is unchanged from 0.28.0: this release is the web app the server
carries, and documentation. All of it is in voice rooms.

**What's in it.**

- **A voice room's chat is in the side panel on web.** On a wide screen
  the stage now fills the room's pane and the chat sits on the right,
  in the panel threads and profiles use.
  - Joining the room opens the chat. The stage bar's chat button hides
    and shows it, and a browser remembers that you hid it.
  - A thread opened from the chat takes the panel; closing the thread
    brings the chat back.
  - Leaving the room closes it.
  - On a phone the chat stays under the stage, with the drag handle
    between them, as before.
- **Choose where the call plays.** The volume button's panel now opens
  with an Output section above the slider, listing your speakers and
  headphones. Picking one moves the call and the join and leave sounds
  to it at once.
  - This is in the desktop app and in Chromium browsers (Chrome, Edge,
    Brave). Safari and Firefox give a page no way to move a call's
    sound, so there the panel has no Output section.
  - The choice lasts for the call: the next one starts on the system's
    default output, as the microphone does.
  - Clips and notification sounds stay on the system's default.
- **Pick a microphone or camera from the stage.** The camera and
  microphone buttons each have a caret beside them that opens a menu of
  devices, in the stage's bar and in the sidebar's voice bar alike. The
  menus replace the two device rows the sidebar used to carry.
  - Each device has its name, tidied of the browser's prefixes and USB
    ids, and where it can be told a note: "Built in", "USB",
    "Bluetooth", "Continuity", "Virtual camera", "System default".
  - **The microphone menu tests the microphone.** Under the list is an
    input level meter that reads "Listening…" and then "Picking you up"
    as you speak. While you are muted it listens to the chosen
    microphone on its own, and says so: nothing it hears reaches the
    room or your speakers.
  - **The camera menu shows a preview** of the chosen camera, labelled
    "Preview · only you see this". With your camera off, the preview
    turns the camera on for the menu alone and off again when the menu
    closes; nobody else sees it. A camera picked while yours is off is
    the one used when you next turn it on.
  - Picking a device leaves the menu open, so the meter or the preview
    can show it working. A click outside, Escape or the caret closes
    it.
  - A headset plugged in during a call appears in the lists without
    reconnecting.
- **Screen share modes: Detail and Motion.** A share is now tuned for
  what it shows.
  - **Detail**, for documents, code, slides and websites: up to 1440p
    at 15 frames a second, and short of bandwidth it drops frames to
    keep text sharp. This is what every share was in 0.28.0.
  - **Motion**, for games and video: up to 1080p at 30 frames a second,
    and short of bandwidth it softens the picture to keep it moving.
  - **The mode is chosen in the desktop app's screen picker**, under
    "What are you sharing?", from Stoop Desktop 0.8.0. A browser, and
    an older desktop app, always shares in Detail: the web app has no
    control for it.
  - The mode holds for the share it was chosen for; stop and share
    again to change it. It is the sharer's choice alone, and nothing
    changes for the people watching.
- **The voice controls are rearranged.** Both bars now run camera,
  microphone, share, deafen, volume.
  - **The stage's bar** is narrower, groups its buttons by spacing in
    place of lines, and keeps one divider, before the hang-up. Hovering
    a button, or either half of a button and its caret, lights a
    rounded capsule.
  - **The sidebar's voice bar** is one row of tiles under your name and
    Disconnect, shorter than it was. The microphone tile carries
    your level along its bottom edge, in place of the meter the
    microphone row had, and turns amber with a hint in its tooltip
    while your microphone has been quiet. The carets' tooltips name the
    device in use.

**For operators.**

- **No migration and no contract migration.** The schema stays at 82 and
  the floor at 70.
- **Rolling back to 0.28.0** needs nothing undone.
- **A share in Motion can use a little more of your uplink.** Its
  ceiling is 6 Mbps for each viewer, against Detail's 5 Mbps, so five
  people watching a game can take up to 30 Mbps up from the server.
  Only someone on Stoop Desktop 0.8.0 or newer can choose it. Behind
  Cloudflare Tunnel that traffic goes through the relay.
  `docs/self-hosting/voice.md` still gives Detail's numbers.
- **Nothing new is asked of the server, LiveKit or the network.** The
  output device and the share mode are choices made in the page; the
  server, the protocol and what viewers receive are unchanged.
- **No new environment variable or server setting.**
- **The mobile app** is unchanged by this release.
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged. The page looks for the
  picker's mode (bridge 8, Stoop Desktop 0.8.0) when a share starts,
  and shares in Detail where it is not there. Everything else in this
  release works in the desktop app people already have.
- **No dependency moves** in the server or the web app.

**API changes.** None.

**Schema.** 82, unchanged; the floor stays at 70.

**Pinned alongside this release:** LiveKit, Postgres and `cloudflared`
are all unchanged from 0.28.0.

**Known issues.** As 0.28.0's: deleting a message above the part of a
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
status line. Newly listed: on web, the call's output cannot be chosen in
Safari or Firefox, which give a page no way to move it, and the choice
is not kept from one call to the next; clips and notification sounds
stay on the system's default output whatever the call plays through; the
microphone menu's level test while muted has not been checked in Safari
on an iPhone, where opening the microphone a second time may quiet the
call's own; in a narrow window with the chat panel open, the stage's bar
can be wider than the stage; switching the output has been checked by
ear on few devices, and Motion's frame rate and size have not been
measured on every platform.
Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.28.0:

- Move a voice room's chat into the side panel (60add641)
- Choose the call's output device, and switch devices from the stage (20ef9979)
- Screen share modes: Detail and Motion (STOOP-608) (2ab4394e)
- Pick devices from carets on the stage bar (199d5ad8)
- STOOP-608: the desktop picker chooses the share mode; browsers share in Detail (59e338d7)
- Device menus with a mic level test and a camera preview (41696d4f)
- Sidebar voice bar: one row of tiles with device carets (f6a96e8f)
- Voice controls: mic beside the camera; centre each stage pair (9aa617e1)
- Stage bar: capsule hover washes, one capsule per pair (628091c7)
- Stage bar: one divider, before the hang-up (5891866c)
- Stage bar: tighter, even spacing (c959aedf)

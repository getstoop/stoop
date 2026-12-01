Stoop 0.26.0

Stoop 0.26.0 is still a beta: the API and schema may change between minor
versions. It upgrades in place from 0.25.0 with no migration, so
`stoop upgrade rollback` takes it back with nothing to undo. What 0.25.0
does with what 0.26.0 made is under "For operators".

**What's in it.**

- **A server has an icon and a description.** Server admin → Server
  opens with a new Identity card: the icon, the server's name (moved
  here) and a description of up to 160 characters, with its own Save.
  The icon is a square image of 2 MB or less (PNG, JPEG, GIF or WebP).
  A server with no icon is shown as the first letter of its name.
  - **On web** the icon is the browser tab's icon, and it sits with the
    name and description on the sign-in page, the invite page and the
    empty home screen. The sign-in page's heading is now the server's
    name where it said "Stoop".
  - **On mobile** the icon is on every server tile: the servers sheet,
    You → Servers, the call bar and the Notifications server list. The
    card shown when adding a server and the sign-in screen show the
    icon, name and description.
  - **On desktop** it needs Stoop Desktop 0.6.0, which shows the icon
    in the title strip, the switcher and its settings.
  - A change reaches other people's apps when they next reconnect or
    come back to the app.
- **Larger files, sent in parts.** A file over 16 MB uploads in parts,
  with a progress bar, and carries on after a dropped connection from
  the bytes the server already has. The cap on one file moves from
  100 MB to 500 MB by default, and an admin can set it higher or lower
  with no maximum of Stoop's own. Web and the mobile app both send in
  parts; a failed upload offers Retry.
- **Android push notifications.** The Android app now receives pushes
  as the iOS app does: through the relay, encrypted for the device and
  opened on it, shown whether the app is open, in the background or
  swiped away. A push the device cannot read shows nothing.
- **A new channel can start as an announcement channel.** The New
  channel dialog on web has an "Announcement channel" switch under
  Private, so there is no moment in which everyone can post. A channel
  cannot be both; each switch disables the other and says why.
- **Creating an account on web asks for the password twice**, on the
  sign-in page, the invite page and first-time setup, as mobile already
  did. A mismatch says so and sends nothing.
- **Fixed: closing a dialog on web returns focus to the button that
  opened it.** It used to land on the page, so the next Tab started
  from the top.

**For operators.**

- **No migration.** The schema stays at 80 and the floor at 70. The
  icon and description are two new rows in the settings table, and an
  upload in parts is an ordinary file row marked unfinished.
- **Rolling back to 0.25.0** needs nothing undone. 0.25.0 ignores the
  icon and description and shows the server as it did. Its file sweep
  does not know the icon is in use, so after a day on 0.25.0 it removes
  the icon's file: back on 0.26.0 the server shows its letter until the
  icon is uploaded again. The description survives. An upload still
  arriving when the server is rolled back is lost, and 0.25.0's sweep
  removes what it left. Files over 100 MB already sent stay and
  download as usual.
- **The icon, name and description are public.** Anyone who can reach
  the server can read them without signing in, as the name already
  was, so they can be shown before sign-in. The icon is the only file
  served that way; every other file still needs a session. Neither can
  be set from the environment or the command line. The guide is
  `docs/self-hosting/accounts-and-security.md`.
- **The default cap on one file is now 500 MB.** A server that never
  set **Maximum size per file** (Server admin → Storage) moves from
  100 MB to 500 MB on upgrade. A cap you set is unchanged, and can now
  be above 100 MB.
- **A server whose Storage settings were ever saved keeps 100 MB.**
  Earlier releases stored the 100 MB shown on the page at every save,
  which cannot be told from a choice. Such a server stays at 100 MB
  until **Maximum size per file** is changed.
- **The cap bounds one file, not the total.** **Upload storage limit**
  on the same tab bounds the total and is unlimited until set. An
  upload in parts reserves its whole declared size at the start.
  Larger files mean larger backups.
- **A proxy must pass `PUT` and `DELETE` to `/files/uploads/`.** No
  single request is larger than 16 MB, so a tunnel that refuses a large
  request body (100 MB on some plans) no longer bounds the size of a
  file.
- **Unfinished uploads are cleaned up.** A new job, `reap_uploads`,
  runs every 15 minutes and removes an upload that has been silent for
  an hour, logging each one. One upload has 24 hours from its start to
  finish (`STOOP_FILE_SWEEP_GRACE`). A person may have ten unfinished
  uploads at once.
- **No new environment variable or setting** beyond the two on the
  Identity card.
- **The mobile app** built from this release still accepts a server of
  0.24.0 or newer. On a 0.25.0 server it sends a file whole, so 100 MB
  is its limit there, and it shows the server's letter. The mobile app
  from 0.25.0 sends a file whole to any server, so a file over 100 MB
  is refused from it until the app is updated.
- **Building the Android app with push** needs a Firebase config file
  at `mobile/google-services.json`, which is not in the repository. A
  build without it works and has no push. `mobile/README.md` says how.
- **No dependency moves** in the server, the web app or the mobile app.
- **The desktop app** is not told to update by this release. The bridge
  level the server publishes is unchanged. Stoop Desktop 0.6.0 is what
  shows the icon; older versions show the letter.

**API changes.**

- `GetInstanceStatusResponse` gains `instance_description` (field 25)
  and `instance_icon_file_id` (field 26; empty when there is no icon).
  Both are public, as the call is.
- `UpdateSettingsRequest` gains the optional `instance_description`
  (field 18). The server joins it to one line and trims it, and refuses
  more than 160 characters, control characters and invisible or
  direction-changing characters with `InvalidArgument` on that field.
  Empty clears it.
- `FileService` gains `UploadInstanceIcon` (the image's bytes in, a
  file id out) and `RemoveInstanceIcon`, both needing
  `instance.settings.manage`. The icon is resized to a 512 px PNG by a
  job, and `instance_icon_file_id` changes once that has run.
- `GET /files/{id}` answers without a session for the current server
  icon and nothing else, with a year-long immutable cache header. Every
  other id is `401` as before.
- Four new endpoints upload a file in parts: `POST /files/uploads`
  (JSON `{channelId, name, size}` and a clip's optional fields) starts
  one, `PUT /files/uploads/{id}?offset=N` appends raw bytes,
  `GET /files/uploads/{id}` reports progress and
  `DELETE /files/uploads/{id}` cancels. The part that completes the
  file answers as `POST /files/upload` does. Errors and status codes
  are that endpoint's. `docs/architecture/files.md` has the detail.
- `GetInstanceStatusResponse` gains `upload_part_bytes`, the largest
  part the server takes (16 MiB). `max_upload_bytes` now reports the
  admin's cap, or 500 MB.
- `POST /files/upload` still takes one file whole, up to 100 MB
  whatever the cap, and now refuses a request whose `Content-Length` is
  over its bound before reading any of it.
- `CreateChannelRequest` gains `post_policy` (field 5). Left out, the
  channel is open to everyone as before. The admins policy is refused
  on a voice channel and together with private, as `UpdateChannel`
  refuses them. The `ChannelCreated` event and the `channel.created`
  webhook carry the policy.

**Schema.** 80, unchanged; the floor stays at 70.

**Pinned alongside this release:** LiveKit, Postgres and `cloudflared`
are all unchanged from 0.25.0.

**Known issues.** As 0.25.0's: deleting a message above the part of a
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
tab, the badges in another open tab can stay as they were until that
tab is reloaded; when the retention sweep removes a pinned message, an
open tab keeps showing its pin line's excerpt until it is reloaded;
taking someone out of a space can fail with an error when it collides
with another change to the same channels at the same moment (trying
again works), and a ban that fails this way leaves the person banned
but still a member until the ban is made again; the times the reminder
form shows beside its choices come from the device's clock, so on a
device whose clock is wrong they differ from the time the server sets,
which the notice then shows; a reminder that is dropped at its time
tells nobody, the person who set it included; a reminder left waiting
by someone who has gone still counts toward their 50 until its time
passes; on mobile, if the device's time zone changes while the app is
open, Find a time can post a time on the wrong day and name the zone
with the wrong offset until the app is restarted; on web, a time typed
inside the hour a clock change skips is moved an hour later without a
message; on mobile, the last line of the Find a time form's zone note
stays dimmed at the end of its scroll; a clip a device cannot play
is shown as a download card, and which devices play which clips has
not been checked everywhere (a camera clip from an Android phone can be
HEVC, which some browsers do not play); a voice clip stops playing when
its row is scrolled far enough away to be removed from the page; a
camera clip closed from its review is discarded without a question; a
portrait video sits in a wide frame; on Android, Camera in the attach
sheet takes a photo only, and video is the message box's camera button;
the alert for a reminder names the person who set it as its sender,
in your own notes too, and your own Do not disturb or mute silences it;
the web plus menu has no arrow-key movement; the Aa choice reaches
other open tabs on reload; an image uploaded before the server measured
sizes still grows its row as it loads. New: a
server icon or description changed by an admin reaches other people's
open apps when they next reconnect or come back to the window, not at
once; removing the icon within moments of uploading one can bring the
uploaded one back, and Remove again clears it; in a narrow race between
two admins changing the icon at the same moment the server can name an
icon that does not load, shown as the letter until the icon is set
again; an upload in parts does not carry on after the page is reloaded
or the app restarted, and starts over; on mobile, a file over the cap
shows a chip whose reason can be cut short ("Too big — 500…"); the
mobile app has no switch for making a new channel an announcement
channel.
Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.25.0:

- STOOP-572 Chunked uploads 1: groundwork (aa031b9b)
- STOOP-572 Sync the directory when WriteAt creates a blob (91467308)
- STOOP-573 Chunked uploads 2: server endpoints and cleanup job (886d44ba)
- STOOP-573 Review fixes for the chunked upload endpoints (19e487b4)
- STOOP-573 Cancel conflicts carry the count; a stalled create ends (bd35b57f)
- STOOP-574 Chunked uploads 3: shared upload loop and web (c7e9cbe1)
- STOOP-574 Review fixes for the upload loop and the composer (27529ce9)
- STOOP-574 The upload loop outlasts refusals it cannot read (da3bf8e0)
- STOOP-575 Chunked uploads 4: raise the per-file cap (500 MB default) (717bd13b)
- STOOP-575 Review fixes for the per-file cap (011d302b)
- STOOPMOBIL-92 Chunked uploads 5: mobile (abb9f64c)
- STOOPMOBIL-92 Review fixes for chunked uploads on mobile (7038fcf5)
- STOOP-573 Locks are exempt from the kv rule for in-memory state (4bea6855)
- STOOPMOBIL-92 A failed chip's reason may take a second line (02153dba)
- Android push: open and word a push in Kotlin (383f2703)
- Android push: keep the public key beside the scalar (539c31a0)
- Android push: take only the relay's base64, and never throw (92eb3e7d)
- Android push: keys and a store in the native module (6690a5fa)
- Android push: subscribe through the relay as fcm (2ffbf5e8)
- Android push: document the keys, the store and the Firebase config (11ec2631)
- Android push: don't say how often a build without Firebase config is skipped (93b6e930)
- Android push: show a pushed notification (d7bc393d)
- Android push: document the messaging service (353cf04d)
- Android push: present a pushed notification in every state (fca36939)
- Web: confirm the password when creating an account (STOOP-508) (cc20e049)
- STOOP-496 Modal: note the opener before the content can take focus (bce80868)
- Login: keep the confirmation when the chosen option is clicked again (9ecc87a0)
- STOOP-498: make a new channel an announcement channel when creating it (1123beac)
- STOOP-496 Modal: a dialog that replaces another goes back to its opener (851ae18c)
- STOOP-498: naming everyone on create asks for the default (f9ca7bb5)
- STOOP-577: servers get a description setting (05ceb078)
- STOOP-577: refuse control and invisible characters in the description (67f2e942)
- STOOP-578: servers get an icon (8e088f11)
- STOOP-578: the icon's first set takes its turn, and any spelling of its id loads (7983f71c)
- STOOP-579: Server admin gets an Identity card (3ec4d994)
- STOOP-581: mobile shows the server's icon and description (8bff3ab3)
- STOOP-581: review fixes for the server's icon on mobile (b0dab8b1)
- STOOP-579: count the description as the server does, wait longer for the icon (355e1694)
- STOOP-581: a replaced server icon shows the letter while the new one loads (8f0de3fe)
- STOOP-579: a stalled status read cannot hold the icon buttons (26d20f44)
- STOOP-580: the web app shows the server's icon and description (940d08d1)
- STOOP-580: a failed status re-read changes nothing, a dead icon shows the letter (3640cb67)
- STOOP-580: one status refresh at a time (b45d493a)

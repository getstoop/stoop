Stoop 0.25.0

Stoop 0.25.0 is still a beta: the API and schema may change between minor
versions. It upgrades in place from 0.24.0 with one small migration that
only adds columns, so `stoop upgrade rollback` takes it back with nothing
to undo. What 0.24.0 does with what 0.25.0 made is under "For
operators".

**What's in it.**

- **Recorded clips.** A voice clip, a camera clip or a recording of the
  screen, made in the message box and sent as an attachment. On web the
  box's row of buttons gains a microphone, a camera and a screen. On
  mobile it gains a microphone and a camera; mobile plays a screen
  recording but does not make one. Nothing is sent until Send.
  - **Voice** runs up to 10 minutes. While it records, a strip over the
    words shows the time, the level, Discard and Stop, and on web a
    menu to change microphone. Sent, it is a player with the clip's
    loudness as bars, which are also the seek control, and a speed
    button (1x, 1.5x, 2x). One clip plays at a time.
  - **Camera** runs up to 3 minutes on web, in a dialog with a preview,
    a picker for the camera and the microphone, and a review before it
    is added. On mobile the button opens the system's camera for video,
    with no limit of Stoop's beyond the file size.
  - **Screen** runs up to 5 minutes, with the microphone over it, on
    web and in the desktop app. A pill over the app shows it recording
    and follows you between channels; the review can add the clip to
    the message it began in, or download it.
  - **Not in a call.** The buttons are dimmed in a voice room, and
    joining one stops a recording and keeps the clip.
  - **Previews name a clip** by its kind and length ("Voice clip,
    0:42") in Activity, notifications, reply quotes and thread lines.
- **Notes to self.** A direct message with only you in it. "Your notes"
  is a button above the people in New conversation on web and New
  message on mobile, and Message on your own profile card on web opens
  it too. It is titled with your name and "(you)" and is otherwise an
  ordinary conversation: files, clips and reminders work there. Like
  every direct message it has no pins and is not searched.
- **A reminder in a direct message alerts everyone in it**, the person
  who set it included, as a new message there does. Before, the person
  who set it only saw the conversation go unread. Channels are
  unchanged.
- **The message box on web is one box.** The words sit above a row of
  buttons: a plus, the paperclip, Aa, @, the three clip buttons and
  Send. The plus holds Create a poll, Find a time and Set a reminder
  here (a reminder had no button on web before); a thread's box has no
  plus. Aa shows or hides the
  formatting row, which starts hidden; the formatting keys work either
  way. @ starts a mention. Send is now there on every device, dimmed
  when there is nothing to send; Enter still sends.
- **Messages scroll away behind the message box** in a channel, in
  place of being cut off above it.
- **An image holds its place before it loads**, so scrolling through
  pictures no longer shifts the rows below them.
- **The rail's Server admin button** is a server rack in place of the
  gear, and every icon-only rail button has a styled tooltip, which the
  desktop app shows where it did not show the old ones.
- **Fixed: a file sent from the mobile app keeps its name.** Spaces and
  other characters came out percent-encoded ("My%20file.pdf"). This
  needs both the new app and the new server.
- **Fixed: removing a file from the message box on web ends its upload
  at once.**

**For operators.**

- **One migration, 00080 (`file_clips`).** It adds three nullable
  columns to `files` (`clip`, `duration_ms`, `waveform`) with checks on
  their values. Nothing is backfilled or rewritten, so the upgrade
  takes no longer than usual. The schema goes to 80 and the floor stays
  at 70.
- **Rolling back to 0.24.0** needs nothing undone. 0.24.0 ignores the
  new columns. It shows a clip as the ordinary audio or video file it
  is, under its file name, and nothing is lost: the player, the length
  and the preview wording return with 0.25.0. One leftover: a clip that
  expires under retention while 0.24.0 runs keeps its kind, length and
  bars, where 0.25.0 clears them, so previews go on naming it as a clip
  after the return to 0.25.0. A notes conversation
  stays in the database, but 0.24.0 was not written for a conversation
  of one and refuses to open a new one.
- **Clips are ordinary attachments.** They count toward **Maximum size
  per file** and the storage quota, are deleted with their message and
  expire with retention. The server stores what the device recorded
  and converts nothing: no new job, setting or table, and no ffmpeg.
- **What a clip costs on disk** is in the storage guide
  (`docs/self-hosting/storage.md` → Recorded clips). About 0.3 MB a
  minute for voice (1.8 MB a minute from a browser that records WAV),
  18 MB a minute for a camera clip made on web and 11 MB a minute for a
  screen recording: at most about 55 MB for either video at its longest.
  A lower **Maximum size per file** shortens the limits to what fits,
  and the recorder shows the shorter limit.
- **Formats.** Clips made on web are MP4: AAC for voice (an `.m4a`),
  H.264 with AAC for camera and screen. A browser that cannot record
  MP4 records voice as WAV and is not offered the camera or screen
  buttons. Mobile records voice as AAC in an `.m4a`; a mobile camera
  clip is whatever the system camera writes.
- **Recording needs a secure origin.** Browsers hand out the microphone
  and camera only over HTTPS or on `localhost`, so on a plain-HTTP
  address the record buttons are not drawn, in the desktop app too.
- **A clip's kind, length and bars are the sender's device's word.**
  The server does not open the media to check them. They are for
  display only and decide nothing about who may download a file.
- **Outgoing webhooks, bots and personal tokens** receive a clip where
  they receive an attachment, with the three new fields on it
  (`"clip": "CLIP_KIND_VOICE"`, `"duration_ms"`, `"waveform"` as
  base64; each absent when unset). A webhook is sent only what is
  posted in a space's channels, so never a clip in a direct message. A
  token that may upload may mark its upload as a clip.
- **The mobile app** built from this release still accepts a server of
  0.24.0 or newer. On a 0.24.0 server its clips arrive as plain files,
  Your notes is shown but refused, and file names are still
  percent-encoded. It adds one dependency, `expo-audio` 58.0.12, and
  the iOS microphone prompt now mentions voice clips.
- **No dependency moves** in the server or the web app.
- **The desktop app** is not told to update by this release. The bridge
  level the server publishes is unchanged.

**API changes.**

- `Attachment` gains `clip` (field 9, the new enum `ClipKind`: voice,
  camera, screen), `duration_ms` (field 10; 0 when unknown or not a
  clip) and `waveform` (field 11; 64 bytes, one loudness value per bar,
  or empty). A client that does not know them shows an ordinary
  attachment.
- `POST /files/upload` takes four optional form fields. `clip` is
  `voice`, `camera` or `screen`. `duration_ms` is a whole number from 1
  to 3,600,000. `waveform` is standard base64 of exactly 64 bytes and
  is accepted only with `clip=voice`. A value outside those is a `400`
  before anything is stored; without `clip` the other two are ignored.
  `name` names the file in place of the part's filename, for clients
  whose form encodes that filename.
- A voice clip whose bytes read as `video/mp4` is stored as
  `audio/mp4`. No other content type is changed by the clip field.
- `OpenDirectMessage` accepts an empty `user_ids`, which opens the
  caller's notes; it was `InvalidArgument`. The caller's own id in the
  list adds nobody; it was `InvalidArgument` too. An id that is not a
  UUID is now `NotFound`, and ids are compared as UUIDs, so letter case
  no longer makes a second conversation. A `DirectMessage` with one
  participant is the caller's notes.
- A reminder delivered in a direct message now writes a `dm` activity
  item and sends the live event and push for every participant, its
  setter included.
- Message previews (Activity, push `preview`, reply quotes, thread
  references) word a clip with no text as its kind and length in place
  of its file name.

**Schema.** 80, from 79; the floor stays at 70.

**Pinned alongside this release:** LiveKit v1.13.6, Postgres 16 and
`cloudflared` 2026.9.3, all unchanged from 0.24.0.

**Known issues.** As 0.24.0's: deleting a message above the part of a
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
stays dimmed at the end of its scroll. New: a clip a device cannot play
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
sizes still grows its row as it loads.

Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.24.0:

- Rail: server rack icon for Server admin, styled tooltips on every pill (5b3d0d51)
- Composer: paperclip and a plus menu inside the field (2373a61a)
- Composer: one box, formatting behind a toggle, an @ button (f184e6b8)
- Composer: centre the words between the formatting row and the buttons (16ec09c7)
- Messages: the list fades out at its foot, above the composer (f7e4ce8d)
- Messages: the fade ends close above the composer (73101b9b)
- Messages: rows scroll away behind the composer, no fade (dbaec1e5)
- Composer: a short fade behind it for rows passing under (a040dac4)
- Messages: review fixes for the list running behind the composer (3b094ad0)
- Attachments: an image holds its box before it loads (c48c13b5)
- Composer: a send button for everyone, inside the box (16da09d7)
- Composer: review fixes for the send button (73d90d20)
- Direct messages: a conversation with only yourself (e564b61f)
- Reminders: alert everyone in a conversation, whoever set it (384b490e)
- Web: notes to self (28bab6aa)
- Web: review fixes for notes to self (64eecbea)
- Direct messages: read each id as the UUID it spells (1d732f52)
- Web: second round of review fixes for notes to self (b88c64c1)
- Web: fixes from looking at notes to self in a browser (68fbe0cc)
- Web: Your notes is its own button, not a row to pick (7c62da95)
- Web: tighten the line under Your notes, focus stays on search (c349c544)
- Web: the line under Your notes is an eyebrow; review fixes (eab90342)
- Web: your notes carry your own presence dot (fd707891)
- Mobile: notes to self (6d0de0af)
- STOOP-565 Clips 1: clip fields on the server (daa34634)
- STOOP-565 Store a voice clip's MP4 as audio/mp4 (893ad150)
- STOOP-565 Clear clip fields on expiry; hold their bounds in the table (3fee3b17)
- STOOP-566 Clip rules for both apps; a preview words a clip (84a57b1d)
- STOOP-566 Clips 2: record and send a voice clip on web (004c90c6)
- STOOP-566 Review fixes for voice clips (9ec0de5f)
- STOOP-566 A removed upload leaves the queue at once (4a1aec48)
- STOOP-567 Clips 3: voice clip player on web (eb532a3f)
- STOOP-567 Review fixes for the voice clip player (00e14f99)
- STOOP-567 The clip player lets key presses through (52714dcf)
- STOOP-568 Clips 4: camera clip on web (1aa28453)
- STOOPMOBIL-90 Clips: record and send a voice clip on mobile (c3d75214)
- STOOP-568 Review fixes for the camera clip (befe25ef)
- STOOPMOBIL-90 Review fixes for voice clips on mobile (1dd19db4)
- STOOP-568 Closing lets go of a camera still waiting on the microphone (c8510103)
- STOOPMOBIL-90 A stopped clip holds Send until it lands; no start in the background (d4b879d8)
- STOOP-569 Clips 5: screen recording on web and desktop (b4355bb9)
- STOOPMOBIL-90 Fixes from the Pixel: file names, the too-short notice, quiet bars (c96bbf73)
- STOOP-569 Review fixes for the screen recording (88663282)
- STOOP-569 A narrow window keeps the pill working and the thread open (94e89de5)
- STOOP-570 Storage guide: what recorded clips cost (693481a4)
- STOOP-570 Storage guide: clip sizes in the units the settings use (62fb3019)
- STOOPMOBIL-90 The card stays up after a quick Stop on Android (1ed31772)
- STOOPMOBIL-91 Clips: Camera button and clip players on mobile (6c7534b0)
- STOOPMOBIL-91 Review fixes for the Camera button and clip players (dae1e392)
- STOOPMOBIL-91 A voice clip's time gives way at large text (aeac4ef2)
- STOOPMOBIL-91 The camera's return shares the recording's way back to the card (3388e7eb)
- STOOP-566 A chevron beside the recording strip's microphone (52f24d50)
- STOOP-566 Formatting and mention sit by the paperclip, clips after a divider (17e5d6b8)
- STOOP-566 A divider between the paperclip and formatting (9b2b631b)
- STOOP-566 The clip buttons' icons take the row's size (cf242e84)
- STOOP-567 A voice clip's player keeps its bars in a narrow frame (0afd941b)

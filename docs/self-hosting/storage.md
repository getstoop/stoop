# Storage and retention

## File storage

Uploaded files — avatars, space icons, and message attachments (up to
500 MB each by default, ten per message) — are stored on the local
filesystem under `STOOP_STORAGE_DIR`: `./data` for the bare binary, `/data`
on the `stoop-data` volume in the compose file. Stoop serves them itself
at `/files/{id}` with the same sign-in checks as everything else, so
nothing in that directory needs to be reachable by the web.

Files attached to a message are deleted with it. Uploads that were never
sent and attachments of deleted channels and spaces are removed by the
sweep described under [Upload storage](#upload-storage-the-sweep-and-the-quota).

### How large one file can be

One attachment may be up to 500 MB unless you set your own number: the
admin page's Storage tab, **Maximum size per file**. Yours can be lower
or higher than 500 MB, and Stoop adds no maximum of its own. Whatever it
is, it is enforced on every upload.

Saving the Storage tab stores a size per file only when you changed that
field. Releases that had a 100 MB default stored it on every save, so a
server whose Storage tab was ever saved on one of them holds that 100 MB
as your choice, and keeps it until you change **Maximum size per file**
yourself.

Things to weigh before raising it:

- **It bounds one file, not the total.** The total is bounded by the
  **Upload storage limit** on the same tab, which is unlimited until you
  set it. On a server with no storage limit, the size per file is the
  only bound on what a member can put on your disk at a time.
- **Larger files mean larger backups.** Every attachment is in the data
  directory you [back up](backups.md), until its message is deleted or
  it expires under [retention](#retention-deleting-old-messages-and-files).
- **One upload has `STOOP_FILE_SWEEP_GRACE` to finish**, 24 hours by
  default, counted from its start. A file too large for a member's
  connection to send in that time never arrives.

A file larger than 16 MB is uploaded in parts of that size, and an
upload interrupted by a dropped connection carries on from the bytes the
server already has. So a proxy or tunnel that refuses a large request
body (Cloudflare Tunnel's free plan stops at 100 MB) does not bound the
size of a file. It must pass `PUT` and `DELETE` requests to
`/files/uploads/`.

The mobile app sends a file as one request until the version that
uploads in parts, and one request carries 100 MB at most. Until then a
larger file sent from the mobile app is refused, and the same file
uploads from the web app.

### Video and audio

Video and audio attachments play in the message, straight from the
uploaded bytes: the server does no transcoding and makes no thumbnails.
What plays is what the viewer's browser can decode. Safe everywhere: MP4
with H.264 video and AAC audio, WebM with VP8/VP9/AV1, MP3, and M4A. An
iPhone's `.mov` plays where the browser supports its codecs. A clip the
browser can't play shows as a download card.

A video is a file like any other and counts toward
[**Maximum size per file**](#how-large-one-file-can-be). Very long videos
are still best shared as a link.

### Recorded clips

Members can record a voice clip, a camera clip or their screen in the
message box and send it. A clip is an ordinary attachment: it counts
toward **Maximum size per file** and the storage quota, is deleted with
its message, and expires with
[retention](#retention-deleting-old-messages-and-files) like any other
file. The server stores what the member's device recorded and converts
nothing.

About what a clip costs on disk, at the longest a recording runs:

| Clip | Longest | About |
| --- | --- | --- |
| Voice | 10 minutes | 0.3 MB a minute (3.4 MB) |
| Voice from a browser that cannot record MP4 | 10 minutes | 1.8 MB a minute (18 MB) |
| Camera, recorded in the web app | 3 minutes | 18 MB a minute (55 MB) |
| Screen, recorded in the web app | 5 minutes | 11 MB a minute (55 MB) |

A lower **Maximum size per file** shortens these: a recording stops at
the length that fits under it, and the recorder shows that shorter limit
while it runs. The default of 500 MB shortens nothing. A video taken with
a phone's own camera has no length limit of Stoop's; one larger than
**Maximum size per file** fails like any file that is too big.

Clips recorded in the web app are MP4: AAC audio for a voice clip (an
`.m4a` file), H.264 video with AAC audio for camera and screen. A browser
that cannot record MP4 records voice as WAV instead, and is not offered
camera or screen recording. A recording that is made but never sent is
an unsent upload, removed by the sweep described under
[Upload storage](#upload-storage-the-sweep-and-the-quota).

There is no object-storage option: `fs` is the only value `STOOP_STORAGE`
accepts, and the server refuses to start on any other. If you need an
S3-compatible backend, open an issue and say which provider you would
point it at.

## Upload storage: the sweep and the quota

Uploads that are never sent, attachments of deleted channels and spaces,
and replaced avatars and icons are removed by a sweep that runs every
`STOOP_FILE_SWEEP_INTERVAL` (default `6h`; `0` turns the schedule off).
Only files older than `STOOP_FILE_SWEEP_GRACE`
(default `24h`) qualify, so a draft's attachment is never taken from
under it. The admin page's Storage tab shows usage and sets the **Upload storage
limit** on total upload storage (0 = unlimited); past it, uploads are
refused with a message that says how full the server is. Next to it,
**Maximum size per file** caps one attachment, so a single upload cannot
take the whole quota (see [How large one file can be](#how-large-one-file-can-be)). **Clean up disk**
queues the sweep now; Diagnostics → Background work shows it run.

The same schedule also prunes **activity**: mention, reply and DM
items that have been read for longer than `STOOP_ACTIVITY_RETENTION`
(default `720h`, thirty days; `0` keeps them forever) are removed. Unread
ones are never touched.

## Retention: deleting old messages and files

Both settings are off until you set them, on the admin page's Storage
tab, under **Retention**. Leave a field blank to keep things forever.

- **Delete messages after** (1-3650 days): older messages are deleted
  everywhere, direct messages included, with their reactions and files.
  A thread goes by the age of the message it started from: its replies
  are deleted with it, however recent, pinned ones included. Pinning
  that first message keeps the whole thread.
- **Delete attachments after** (1-3650 days): older files are deleted
  with their names. The message stays and shows "Expired attachment" and
  the size. Expired files stop counting towards the storage limit.

Pinned messages and their files are kept, and so are avatars, icons and
link preview images. Both run hourly. Saving a shorter period first shows
how many messages and files it would delete now. Deleted data can't be
brought back except from a [backup](backups.md).

## What a deleted message leaves behind

When someone deletes a message, its text, reactions, files, mentions,
pins and notifications go at once, and nothing in Stoop shows it to
anyone again. The row itself stays in the database, blank, recording who
posted it, in which channel, when, and when it was deleted. That is how
an app that was offline learns the message is gone. The message
retention sweep removes these rows along with everything else past the
period; with **Delete messages after** blank they stay, and they are in
your backups like every other row. If that matters to you, set a
retention period.

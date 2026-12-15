# Files: uploads, storage, and hygiene

`internal/files` owns everything about a stored byte: the `files` table,
the upload endpoints, the download handler, the sweep that removes what
nothing points at, and the quota that stops a disk filling.

The modules that *display* a file keep only a pointer to it
(`users.avatar_file_id`, `spaces.icon_file_id`, `message_attachments`, the
`instance_icon` setting) and expose a setter as a port for files to call. Nothing outside this module
knows how bytes are stored.

## Kinds

| Kind | Cap | Treatment |
| ---- | --- | --------- |
| `avatar` | 2 MB in | Stored as sent, then re-encoded to a 256 px PNG by the `normalise_image` job. |
| `space_icon` | 2 MB in | Stored as sent, then re-encoded to a 512 px PNG by the same job. |
| `instance_icon` | 2 MB in | The server's own icon, treated exactly as a space icon: stored as sent, then re-encoded to a 512 px PNG by the same job. |
| `attachment` | The operator's `max_upload_bytes`, or 500 MB when they set none; 100 MB at most in one multipart request | Stored exactly as uploaded; an image's size is read from its header ([Attachment image sizes](#attachment-image-sizes)). |
| `link_preview` | fetched, bounded at 5 MB | Re-encoded like an icon; an animated GIF frame by frame, kept as a GIF. |
| `attachment_thumbnail` | made by the server | An image attachment scaled to fit 1024 px, by the `thumbnail_attachment` job ([Thumbnails](#thumbnails)). |
| `emoji` | 1 MB in | A custom emoji's image, re-encoded in the request to fit 128 px, a still PNG or an animated GIF of at most 256 KB, and an animation's first frame as a PNG ([Custom emoji](#custom-emoji)). |

Kind decides the size cap, the image treatment, and who may download it.

## Two upload paths, for one reason

**Avatars and icons ride inside the Connect request.** They are small, they
are always images, and the request is already authenticated and typed.
`UploadAvatar`, `UploadSpaceIcon` and `UploadInstanceIcon` take raw bytes
in a proto field. The
request refuses what is cheap to refuse and stores the rest as a *pending*
file for the `normalise_image` job to finish ([Images](#images)).

**Attachments go through `POST /files/upload`**, a multipart form with a
`channel_id` and one file part, plus a clip's optional fields
([Clips](#clips)). Base64 inside a JSON Connect body would
inflate 100 MB by a third and buffer all of it in memory. The multipart
parser keeps 1 MB in RAM and spools the rest to a temp file, so a large
upload does not become a large allocation.

A file too large for one request takes the same path in parts:
[Chunked uploads](#chunked-uploads), below.

The handler authenticates and takes one of the account's three upload
slots before it reads the body. The operator's per-file cap wraps the
body in a `MaxBytesReader` (plus a little room for the multipart
framing), and an upload that sends nothing for 30 seconds is ended with
`408`, which gives its slot back. The channel and the quota are checked once the body is read:
`Spaces.ChannelSpaceToPostIn` decides membership and the
announcement-channel rule through the port — returning a Connect error that is translated to the right HTTP
status, so there is one implementation of "may you post here".

### Attachments are claimed, not pushed

An upload creates an **unclaimed** file: owned by the caller, in the
channel's space, attached to nothing. `SendMessage.attachment_ids` (at most 10)
claims it. Chat verifies each id through its `FileDirectory` port — kind,
owner, space — and links it in `message_attachments` inside the same
transaction as the message.

`message_attachments.file_id` is `UNIQUE`, which makes "this upload is
already attached to another message" **a database fact rather than a
check-then-act race**. Two sends claiming the same upload cannot both win.

`Message.attachments` is a separate proto field. Attachments are never part
of the Markdown content, so nothing has to parse a message to find out what
it carries.

Uploads that are never claimed — a draft abandoned after picking a file —
are simply left. The sweep collects them.

A file is named by its part's filename, or by an optional `name` form
field when one is sent, cleaned the same way (the phone sends it: React
Native percent-encodes the part's filename, and the server never decodes
one, since a real name may hold a literal `%20`).

### Chunked uploads

A file can also arrive as a run of parts into one unfinished file
(`uploads.go`), each part its own request, so a dropped connection costs
one part and no single request is larger than a part. The path is for
files bigger than one part, and the only one for a file over 100 MB
([The quota](#the-quota)); `POST /files/upload` stays for the rest and
for clients that know nothing of this.

| Request | Does | Answers |
| ------- | ---- | ------- |
| `POST /files/uploads`, JSON `{channelId, name, size, clip?, durationMs?, waveform?}` | Starts an upload and reserves `size` against the quota. | `201 {id, received: 0}` |
| `PUT /files/uploads/{id}?offset=N`, the raw bytes | Appends a part at `N`. The part that completes the file finishes it. | `200 {received}`, or `201` with the multipart upload's answer |
| `GET /files/uploads/{id}` | Reports progress, or the finished file. | `200 {received, size, file?}` |
| `DELETE /files/uploads/{id}` | Cancels an unfinished upload: row and bytes go at once. | `204` |

Errors are the multipart upload's: `{"error": "…"}` with `400`, `401`,
`403`, `404`, `408`, `413`, `429`, `507`. One status is new, `409`,
which also carries `received`: the `offset` was not the count the server
holds, another request is writing the upload, or the upload has already
finished (`received` is then its size, and `GET` has the file). The
client reads `received` and carries on from there.

**Each part, status and cancel asks again what the start asked.** The
upload must be the caller's (anyone else's is the same `404`), and the
caller must still be able to post where it is going: in a private
channel, the start's whole check (membership, the credential's bounds
and grant, an announcement channel's rule); in a public channel, whose
id the row does not keep, the grant and bounds for its space and
membership of it; in a direct message, the grant. A token for another
space, one that may not post, and an account no longer in the space are
refused with `403`.

**An unfinished upload is a pending `attachment` row and a partial
blob**, with no table of its own. Starting one inserts the row
(`CreatePendingUpload`) through the quota's lock with the declared size,
the cleaned name, the space, the private channel and the
[clip](#clips) columns, `application/octet-stream` for a type and an
empty hash. Its storage key is the final one, `attachment/{id}`, so
nothing is copied or renamed at the end. A pending file is never served
and cannot be claimed by a message. What the server needs to know about
it is read from what is there, and nothing is written to Postgres per
part:

- **Bytes received** is the blob's size (`Stat`); no blob yet is 0.
- **Last activity** is the blob's modified time, or the row's
  `created_at` before the first byte.

**Starting** checks, in order: the credential; permission to post in
the channel and the credential's grant, exactly as the multipart upload
does (`channelToPostIn`); the size, from 1 byte to the per-file cap
(`413` with the same words); at most ten unfinished uploads for the
account (`429`), the number of files one message carries; then the
quota (`507`). A clip's fields are validated as the form's are, with
`durationMs` a number.

**A part** is checked before a byte of it is read. The upload must be an
unfinished attachment of the caller's: anything else, another account's
included, is the same `404`, since the id is not a capability and every
request is authorised by itself. It takes one of the account's three
upload slots, the same ones the multipart upload uses. It needs a
`Content-Length` from 1 byte to the part size, 16 MiB
(`UploadPartBytes`, published as `GetInstanceStatus.upload_part_bytes`
so no client holds the number; 0 or absent means a server without this
path), and `offset + length` no more than the declared size. Then it
takes the upload's lock without waiting, reads the count, and answers
`409` unless `offset` is that count. The body streams straight into the
blob through `blob.Store.WriteAt`, under a `MaxBytesReader` and the
30-second idle limit: no temp file, each byte written once. The answer's
`received` is read back from the store, never assumed.

A part that breaks mid-body keeps the bytes that reached the disk, and
the client resumes from there and not from the part's start. Parts may
be any size up to the limit; a client that resumes mid-part simply sends
a shorter one.

**The part that brings the blob to the declared size finishes the
file**, in the same request (`upload_finish.go`): the content type is
sniffed from the first 512 bytes, the voice-clip rule applied and an
image measured from its header, by the code the multipart upload runs
(`inspectAttachment`), reading the blob through the store's port; the
row is readied with its type, hash and image size (`FinishUpload`); and
the thumbnail job is queued when the image wants one. From there it is
the unclaimed attachment any upload makes. Finishing is not tied to the
request's context, so a client that leaves at that moment does not
strand a whole file as pending. If the server stops between the last
byte and the row, `GET` finds a pending upload whose blob is whole and
finishes it there. A client that reads `received` equal to `size` with
no `file` asks again: the part that is finishing it holds the lock.

**In memory, per unfinished upload** (`upload_state.go`): a lock and the
running SHA-256 with the count of bytes it has consumed. They are all
the server process keeps, and both can be lost.

- The lock admits one request at a time: a part, a cancel (which waits
  up to ten seconds for a part its client has just abandoned), a
  finishing `GET`, or the reap job. A request re-reads the row once it
  holds the lock, so a part cannot write into an upload that was
  cancelled a moment before.
- The hash is fed the same bytes the blob is, so finishing a large file
  does not read it again. It must describe exactly the bytes in the
  blob: before every part its count is compared with the blob's size,
  and when they differ (a write that failed part-way) or there is no
  hash (a restart), it is rebuilt by reading the blob once. The rebuild
  is not tied to the request: if the client or a proxy gives up, it
  carries on, and the next part waits for it and takes its result. A
  body that fails to arrive is told apart from a store that fails to
  write, and only the second is logged as an error.
- An entry goes when its upload finishes, is cancelled or is reaped,
  and one nobody has locked for an hour is forgotten when the next
  upload starts, which costs a rebuild at most.

**The `reap_uploads` job** (`upload_reap.go`,
[runtime.md](runtime.md#background-work)) runs every 15 minutes. It
lists the pending attachment rows and removes, row then blob, those
whose last activity is over an hour old, logging each with its owner,
the bytes it had reached and its age. It takes the upload's lock without
waiting and skips one that is held. Pending avatars and icons are not
its business. With the job dispatcher in another process
(`STOOP_JOBS=child` or `external`) the lock is not shared, and the hour
of silence is the guard: a part resets the blob's modified time as it
writes, and a part whose row has gone finds that out when it re-reads
the row or finishes, and answers `404`.

[The sweep](#the-sweep) is the backstop. It knows nothing of the lock:
a pending upload older than its 24-hour grace is an unreferenced file
like any other and goes with its blob, in flight or not, so **one upload
has 24 hours from its start to finish**. The part in flight then ends
with `404` and the client starts again.

**The client's side is one loop** (`web/src/core/chunkedUpload.ts`),
shared with the phone app, which is given two functions: read a range of
the file, and make a request. It starts the upload, sends parts in order
and reports the count after each answer. A request that got no answer, a
`408` or a proxy's `5xx` makes it wait (1 s, doubling, 30 s at most),
ask `GET` for the count and carry on. A `409` that names a different
count realigns it without a `GET`. A part the server will not take yet
is waited out the same way: a `409` with the client's own count (another
request holds the upload) or a `429` (the account's upload slots are
taken), either of which may reach the client as a reset, since an early
refusal is answered without the body being read. It gives up after five
failures in a row with no byte gained once the waits have come to 40 s,
because a part whose connection died holds the lock and a slot until the
30-second idle limit ends it. Any other refusal ends it with the
server's words. Aborting it sends `DELETE`, without waiting on it. A failed upload keeps its id, and a retry
starts with `GET` on it, so it carries on from the bytes the server
kept and starts afresh only on `404`.

The web app's `uploadAttachment` (`web/src/api/files.ts`) picks the
path: a file no larger than one part, or a server that reports no part
size, is the multipart request; anything larger is the loop, reading
parts with `file.slice()`. Both hold one of the app's three upload slots
for the whole file. The composer's item shows a bar and a percentage for
a file sent in parts, "reconnecting…" while the loop waits, and Retry on
any failed file it still holds.

The phone app's `uploadAttachment` (`mobile/src/api/files.ts`) picks the
same way, per server: it reads `upload_part_bytes` from each server's
`GetInstanceStatus`, and one that reports none, a server from before
chunked uploads, gets the multipart request for every file. For the loop
it reads a part from the file's local uri into a byte array (a file
handle, its offset set, closed after each part) and sends it with
`fetch`. The server's part size only picks the path: the phone's
requests carry 4 MiB at most, which the server takes as any length up
to its part size. The reason is memory. A part in flight is held
several times over (in JS, and on Android about twice more on a Java
heap that stops at 256 MB), three uploads run at once, and the app's
`fetch` keeps the body of a request already sent until the JS object
behind it is garbage collected, which the engine is slow to do. So the
app also asks the engine to collect, once for every 16 MiB read and
once when the upload has settled; without that the sent parts piled up
until the app ran out of memory. The size the loop is given is the
file's own, measured at its uri, and the picker's only when it can't be
measured. That `fetch` reports no upload progress, so in place of an
idle watchdog each part has a deadline of 90 seconds, which 4 MiB meets
on an uplink of about 450 kbit/s; a part that misses it is a failure
like any other, and the loop asks for the count and carries on. The
same happens to a part the system cut off by suspending the app:
nothing uploads in the background, and the upload carries on when the
app is back. If the hour has passed and the server has removed it, the
loop ends on the `404` and the item fails; pressing Retry starts the
upload again from nothing. The item shows a bar and a percentage,
"Reconnecting…" while the loop waits, and a retry button on any failed
file that went in parts.

## Content types are sniffed, never trusted

The client's declared type and the filename extension are both ignored. The
content type is decided from the bytes, and it is what the download handler
later sends.

Go's `http.DetectContentType` is not quite enough, so `sniffContentType`
walks an ISO base media `ftyp` box first. Go's sniffer only claims an
`ftyp` whose brands start with `mp4`, which means an iPhone `.mov` (major
brand `qt  `) comes back as `application/octet-stream`, and an `.m4a`
— whose compatible brands include `mp42` — comes back as `video/mp4`. The
brand walk gets `.mov`, `.m4v` and `.m4a` right. Pre-`ftyp` QuickTime files
(roughly 2005 and earlier) are not recognised; they begin straight at a
`moov` atom, which is too little to distinguish from other formats.

One declared thing narrows the answer, and only one way. A sound-only
recording in an MP4 container carries the same brands as a video, so a
[voice clip](#clips) whose bytes sniff as `video/mp4` is stored as
`audio/mp4` (`clipFields.contentType`). Any other sniffed type is kept whatever the clip field
says: an image uploaded as a voice clip is still an image, so the field
cannot relabel a file as something its bytes are not. `audio/webm` is
not a type the server stores or plays inline; a WebM recording sniffs
as `video/webm` and stays that.

**Nothing is transcoded.** Whether a given clip actually plays is the
browser's business — an HEVC file plays in Safari and not in Firefox — and
the web app falls back to a download card when playback fails. Transcoding
would mean shipping ffmpeg, which is not something a single static binary
does.

## Clips

A clip is a voice clip, a camera clip or a screen recording made in the
composer. To the server it is an ordinary attachment: recorded and
encoded on the sender's device, uploaded through the same form, stored
as sent, claimed by a message like any file. There is no clip kind of
file, no job and no RPC. **Nothing is transcoded** here either.

What marks it is three optional form fields beside `channel_id` and
`file`, parsed in `clip.go`:

| Field | Value | Stored in |
| ----- | ----- | --------- |
| `clip` | `voice`, `camera` or `screen` | `files.clip` |
| `duration_ms` | whole milliseconds, 1 to 3,600,000 | `files.duration_ms` |
| `waveform` | standard base64 of exactly 64 bytes, one loudness value per bar; only with `clip=voice` | `files.waveform` |

A value outside those is a `400` with the handler's usual JSON error,
before anything is stored. Without `clip` the other two are ignored,
whatever they hold. Each column is NULL when its field was not sent,
and the table's own checks hold the same bounds: a length or a waveform
only on a clip, a waveform of 64 bytes only on a voice clip.
[Retention](#retention) clears all three when the file expires.

**They are display hints, and the sender's device's word.** The server
does not open the media to check that a voice clip holds sound or runs
as long as it says; a client draws the length and the bars before the
file loads and must cope with a file that disagrees. They decide
nothing about who may download a file or how it is served.

They reach other modules on `files.Info` and a message as
`Attachment.clip` (`ClipKind`), `Attachment.duration_ms` (0 when
unknown) and `Attachment.waveform` (empty or 64 bytes). Chat words a
clip's preview from them ([messaging.md](messaging.md#edits-deletions-reactions-replies)): where
a message with no text is named by its first file, a clip reads as its
kind and length ("Voice clip, 0:42", "Screen recording" when the length
is unknown) and not as its file name.

The web app records voice and camera clips in its composer and fills
these fields in ([messaging.md](messaging.md#recording-a-voice-clip),
[camera](messaging.md#recording-a-camera-clip)), and plays a
sent one from them ([messaging.md](messaging.md#playing-a-clip)); the rules
both apps share, the fields' encoding among them, are in
`web/src/core/clips.ts`.

## Images

Avatars and icons are decoded (PNG, JPEG, GIF, WebP), centre-cropped,
resized, and re-encoded as PNG at a fixed size, by the `normalise_image`
job ([runtime.md](runtime.md#background-work)), not in the request.

The request keeps the cheap refusals inline, so a person sees them beside
the picker: empty, over 2 MB, not an image by sniffing, over the bound
(below), an animated WebP (read from the VP8X flags; the decoder reads
still WebP only, where an animated GIF keeps its first frame). It then stores the original bytes as a **pending** file row and
queues the job in a lane per user or space (one lane for the server's
icon), so two uploads for one target
apply in the order the server received them, and returns the file id. The job decodes
and re-encodes, replaces the blob under the same key, readies the row
(`image/png`, the new size and hash), points the account, space or server
at it, deletes the file it replaced, and publishes `member_updated` (chat
publishes `space_updated` from its pointer setter), so clients refetch;
for a bot's avatar the admin who sent it hears it on their own user
topic, since they may share no space with the bot. The server's icon has
no event: clients read it from `GetInstanceStatus`, which carries the new
id from the moment the job has pointed at it and never a pending one.
Until then everyone sees the old image: the pointer moves only when the
job succeeds, and a failure leaves it where it was. A decode that fails is
permanent: the job discards the pending file and is not retried. Anything
else is retried on the kind's ladder, and the last failed attempt
discards the file too, so no pending file outlives its job. The uploader
is told nothing on a failure; the image simply stays as it was.

`RemoveInstanceIcon` is the one removal: it clears the pointer, then
deletes the file, in the request. It does not wait in the upload lane, so
an upload whose job has not run yet still becomes the icon afterwards.

The kind runs one at a time across every dispatcher (`MaxInFlight: 1`),
in the process's one decode slot (`decodeOne`, shared with thumbnails and
link preview images). A 4096×4096 16-bit PNG holds about 195 MiB while
it runs (128 MiB of pixels and a 64 MiB resampling buffer) and peaks at
330 MiB of resident memory over repeated jobs, inside the `jobs` compose
service's 512m limit; two at once reached 650 MiB even under
`GOMEMLIMIT`, which the service sets as insurance. A normalise takes tens
of milliseconds for a typical picture and under half a second for the
largest, so a second upload waits that long.

Link preview images are re-encoded in the request that fetched them
(`preview.go`), fitted within 480 px, and wait for the same slot, so up
to four fetches at once decode one at a time and never beside a job's
decode. The wait comes out of the fetch's own time budget; one that runs
out saves nothing, and the next message with that link fetches again.
Custom emoji take the same path ([Custom emoji](#custom-emoji)), and only
they ask for an animation to be scaled.

### Animations

An animated GIF is decoded and written again frame by frame
(`animation.go`), so frames, delays and the loop count come through and
nothing else does. The caps come first, from a walk of its blocks before
anything is decoded: at most 500 frames and 100 Mi pixels across them (a
byte a pixel when decoded). A link preview's animation is then written
again at its own size, whatever it is: a frame may paint only part of
the canvas, so a small file can hold hundreds of tiny frames, and
scaling would write each of them whole.

Only an emoji's animation is scaled, when it is larger than 128 px. It
is played onto a canvas as a viewer shows it (each frame's disposal
honoured: kept, cleared, or put back as it was before), and each frame
is scaled whole with Catmull-Rom, one scaler for them all, then mapped
onto a palette with a transparent entry for whatever is less than half
opaque and the nearest colour for the rest. When every frame draws from
the animation's global palette, every frame written uses it and the
encoder writes it once, with one nearest-colour cache for all frames.
A palette that must make room for the transparent entry and already
holds 256 colours is cut to 255 by a median cut, which merges the two
nearest, rather than losing whichever came last.
Otherwise a frame that covers the canvas with no transparency keeps its
own palette, all 256 colours of it, since its picture needs no
transparent entry, and any other frame gets a palette spanning its own scaled
picture: its distinct colours, cut to 255 by a median cut when there are
more, so what earlier frames left keeps its colours whatever palette the
newest frame brought. Against the true scaled picture, the average error
per pixel (R+G+B) is about 13 for whole frames and 25 for partial ones
on a many-coloured test picture, and about 5 on the last of 24 sprite
frames over a static background. Every frame written covers
the canvas and clears before the next. The first frame as shown is kept
for the still.

The 256 KB cap stops it early: each frame's compressed size is added up
as it is made, and the work ends once the total passes the cap; the
final encode is cut off there too. So the hostile shape (one noisy frame
and 499 one-pixel ones, 293 KB) is refused in about 55 ms with a 3 MiB
heap, 40 frames of 457×457 noise in about 130 ms, and one noisy frame
followed by 499 one-pixel frames each with a new colour well under a
second.

Scaling holds the decoded frames, the canvas and its copy for a "put
back" frame, the scaler's buffer and what is written. At the most the
caps admit, that stays within the same 288 MiB
(`TestAnimationCostWithinTheBound`), and `TestAnimationPeakWithinItsCost`
samples the heap of real runs, output included, each in a process of
its own, against the same reckoning. The worst an emoji can cost is time
in the decode slot: 500 frames of 457×457 that each compress to almost
nothing (392 KB in, 111 KB out, so never stopped by the cap) took 1.9 s
on a laptop at a 125 MiB peak heap, most of it the decoded frames.

### Custom emoji

`StoreEmojiImage` (`emoji.go`) is chat's `EmojiImages` port. Chat owns
the list ([messaging.md](messaging.md#custom-emoji)); the bytes are
here, as kind `emoji`. Unlike an avatar, the image is processed in the
request rather than by a job, because a person adding an emoji is
looking at a form and needs a refusal there, and an emoji is small
enough to make that cheap: at most 1 MB in, fitted within 128 px. It
waits for the process's one decode slot and passes the same bounds as a
link preview, by the same code (`processImageFit`), so there is one
path with one set of limits.

- **Refused before decoding:** nothing sent ("Choose an image."), over
  1 MB ("That image is over 1 MB."), an animated WebP ("Animated WebP
  isn’t supported. Use a GIF instead.").
- **Refused by the decode:** not a PNG, JPEG, GIF or WebP by its bytes
  ("That isn’t a PNG, JPEG, GIF or WebP image."), over the pixel or
  memory bound ("That image is too large to resize. Try a smaller
  one.").
- **A still image** becomes one PNG, scaled to fit 128×128 with its
  shape and transparency kept, never cropped or scaled up, its EXIF
  orientation applied and its metadata gone.
- **An animated GIF** stays a GIF ([Animations](#animations)), refused
  when it is over 256 KB once written ("That animation is over 256 KB
  once resized. Try a shorter one."), and its first frame is stored
  beside it as a PNG, the still.
- Each file is inserted under the quota, like any upload. If the still
  can't be stored, the image goes again. Every refusal is
  `InvalidArgument` about the `image` field.

The limits are constants together at the top of `emoji.go`
(`MaxEmojiUploadBytes`, `EmojiSize`, `MaxAnimatedEmojiBytes`); the count,
500, is chat's.

Three things fall out of the re-encode:

- **Metadata is stripped.** A person uploading a photo as an avatar does
  not also upload where it was taken. The EXIF orientation is applied
  first, as for thumbnails (one walk of a JPEG's header reads it with
  what the bound needs), so a phone photo stored sideways becomes an
  upright avatar or link preview image, and a preview's width and
  height are the turned ones.
- **The stored bytes are ours**, so a malformed file that survived
  decoding cannot be served back to someone else's parser.
- **The decode is bounded**, before a pixel is decoded, because a 2 MB
  PNG can declare almost any dimensions and a naive decoder would
  happily allocate for them. At most 4096×4096 pixels, and what decoding
  and scaling would hold (`fitCost`: the decoder's reckoning, as for
  [thumbnails](#thumbnails), plus the scaler's buffer, which grows with
  the rows it reads, the crop's for an avatar, the result, and its turned
  copy when the EXIF orientation asks for one)
  within the same 288 MiB as a thumbnail. Pixels alone are not enough: a
  progressive JPEG keeps every coefficient, so a 4096² one holds about
  240 MiB before scaling, and a progressive CMYK one about 380 MiB. The
  bound admits any baseline JPEG, GIF, WebP or non-interlaced PNG up to
  4096², an interlaced 16-bit PNG up to about 15 MP, and progressive
  JPEGs up to about 15 MP (YCbCr), 12 MP (RGB) or 10 MP (CMYK) when
  square, more for an avatar or icon cropped from a long one; an
  avatar or icon over it is refused in the request ("image dimensions
  are too large"), a link preview loses its image. `TestFitCostCoversTheScaling`
  checks the reckoning against what the re-encodes allocate.

### Attachment image sizes

An attachment is never decoded, but a PNG, JPEG, GIF or WebP has its
width and height read from its header at upload (`image.DecodeConfig`
on the spooled part, which decodes no pixels), so a client can lay the
image out before it loads. They go in `files.width` and `files.height`
and reach the message as `Attachment.width` and `Attachment.height`.

The size is the one a person sees: a phone photo is usually stored
sideways with an EXIF Orientation of 6 or 8, which every display honours
and `DecodeConfig` does not, so orientations 5–8 swap the two. Go has no
EXIF reader; `image_size.go` walks just far enough to find the tag (a
JPEG's APP1 segment, or a WebP's `EXIF` chunk when its VP8X flags say
there is one, then the TIFF block's first IFD), checks every length
against what is there, and holds at most 64 KiB. The walk is bounded
too: a JPEG's stops at the frame header, after 64 segments or 256 KiB,
and a WebP's after 32 chunks or at the end of its RIFF size, so a file
of empty segments costs a few reads. Only JPEG and WebP are read for
orientation; a PNG's `eXIf` chunk is ignored.

Measuring never fails an upload: anything else, a header that won't
read, or a file uploaded before the columns existed has no size, and the
proto says 0×0.

### Thumbnails

A photo is drawn in the timeline at most 420 px wide on web and 312 pt
on a phone, and its original is often several megabytes. So a PNG, JPEG
or still WebP attachment larger than 1024 px on a side gets a smaller
copy, made by the `thumbnail_attachment` job (`thumbnail.go`), which the
upload queues once the file is stored. Never for a GIF, an animated WebP
or an APNG (an `acTL` chunk before the image data, or more than 256
chunks before it, which might hide one), whose still would stop the
animation, and none is kept that would be no smaller than its
original. The message carries it as `Attachment.thumbnail_file_id`, and
the clients draw it inline when it is set; the preview, downloads and
the phone's Share use the original.

The job decodes the original as it reads the blob, averages it down to
at most 2048 px on its longer side while converting (`shrinkBy`, a band
of rows at a time), scales that to fit 1024×1024 with Catmull-Rom, turns
it as its EXIF orientation says (the reader above), and encodes a JPEG,
or a PNG when any of it is transparent. The averaging comes first
because the scaler's buffer grows with the source's height (32 bytes per
destination column per source row: 196 MB straight from a 48 MP photo).
The re-encode drops the metadata, a photo's location included. It is
stored as its own `files` row of kind `attachment_thumbnail`, with
`thumbnail_of` naming the original (`ON DELETE CASCADE`, at most one per
original). It is inserted without the quota check, since the upload it
came from passed it, and `StorageUsage` counts it, as does retention's
preview. The cascade takes only the row, so every path that removes an
original takes the thumbnail's blob too: `DeleteFiles` (a deleted
message), the sweep, and retention, below. A failed decode or a
vanished original is permanent; anything else is retried. Nothing is
announced when it lands: a client sees it the next time it fetches the
message. Images uploaded before this have none.

**The shape comes first:** no side over 20,000 px and nothing longer
than 20 to 1, refused from the size alone. A 200,000,000×1 grey PNG is
under 200 KB, and the decode's buffers follow the long side.

**The bound is on what the job holds, not on pixels**, since that
differs by format: a progressive JPEG's decoder keeps every coefficient
as well as the picture, so no pixel count admits 48 MP baseline photos
without also admitting progressive files that exhaust the container.
`thumbnailCost` reckons it from the header alone, before a pixel is
decoded: `decodeCost` (below) plus the band, the averaged image, the
scaler's buffer and the thumbnail, and the job skips anything over
288 MiB. `decodeCost` counts:

- JPEG: 3 bytes a pixel for YCbCr, as if unsubsampled; 7 for one the
  decoder reads as RGB, which it converts into an RGBA image of its
  own; 1 for grey; 8 for CMYK, which the decoder holds as YCbCr and
  converts; and when progressive, 4 more per component for the
  coefficients. Whether three components are RGB is the decoder's
  rule: no JFIF APP0, and an Adobe APP14 with transform 0 or components
  named R, G, B. An APP14 may come after the first scan, where
  `DecodeConfig` has stopped, so `jpegDecodesAsRGB` walks every marker
  to the end of the image (stepping over scan data) and keeps the
  decoder's state; anything it can't follow counts as RGB. A phone
  photo carries EXIF and no JFIF, but no APP14 and components 1, 2, 3,
  so it is YCbCr.
- PNG: 4 bytes a pixel for 8-bit grey, RGB or RGBA and 8 for 16-bit
  (a `tRNS` chunk, which the header doesn't show, turns grey into
  NRGBA), 1 for paletted, doubled when Adam7-interlaced (each pass is
  decoded into an image of its own first).
- WebP: 12 bytes a pixel: the lossless decoder holds two copies, a
  lossy picture with alpha decodes the alpha losslessly beside its
  planes (7.1 bytes a pixel measured), and the header doesn't always
  say which kind it is.

`TestDecodeCostCoversTheDecoders` decodes every PNG colour type with
and without `tRNS` and interlacing, and each kind of JPEG and WebP, and
checks that what was allocated stays within the reckoning. The bound
admits a baseline YCbCr JPEG up to about 75 MP (4:4:4), an RGB one of
about 32 MP, a 48 MP 8-bit PNG, grey with `tRNS` included, an
interlaced one of about 28 MP, a 24 MP CMYK JPEG, a 16 MP WebP, and
progressive JPEGs of about 16 MP (YCbCr) and 12 MP (RGB). A skipped
image is served as it is.

The kind runs one at a time (`MaxInFlight: 1`), shares one decode slot
per process with `normalise_image` and link preview images (the server
runs all three when jobs are embedded), waits for it no longer than the
job's context, gives it back however the decode ends, and hands freed
memory back to the system before and after each decode
(`debug.FreeOSMemory`; the smaller avatar and preview decodes skip it). Measured in a
container limited to 512m with `GOMEMLIMIT=400MiB`, peak resident:

| Image | Peak | Time |
| ----- | ---- | ---- |
| 12 MP JPEG (4032×3024, 4:2:0) | 95 MiB | 0.3 s |
| 24 MP JPEG (5712×4284, 4:2:0) | 109 MiB | 0.5 s |
| 48 MP JPEG (8064×6048, 4:2:0) | 147 MiB | 0.9 s |
| 48 MP JPEG, 4:4:4 | 217 MiB | 1.3 s |
| 75 MP JPEG, 4:4:4 (the largest admitted) | 293 MiB | 2.0 s |
| 16 MP progressive JPEG, 4:4:4 (the largest admitted) | 291 MiB | 0.7 s |
| 48 MP 8-bit PNG, with alpha | 269 MiB | 1.2 s |
| 48 MP grey PNG with `tRNS` | 265 MiB | 0.5 s |
| 28 MP interlaced RGBA PNG (the largest admitted) | 279 MiB | 0.3 s |
| 32 MP RGB JPEG (the largest admitted) | 279 MiB | 1.3 s |
| 12 MP progressive RGB JPEG (the largest admitted) | 295 MiB | 0.8 s |
| 12 of the largest, one after another | 297 MiB | |

Refused ones cost nothing: a 24 MP progressive JPEG, a 48 MP RGB JPEG,
a 14400² grey PNG with `tRNS` and a 200,000,000×1 PNG each peaked at
16 MiB. These are the job's own numbers: with jobs embedded in the
server ([runtime.md](runtime.md#background-work)) the server's heap
shares the limit. Before the
bound counted them, a 24 MP progressive JPEG peaked at 422 MiB, a 48 MP
one was killed at 512m, and the grey 14400² held 829 MB; without
handing memory back, a run of twelve large ones grew to 463 MiB.

## Serving

`GET|HEAD /files/{id}` is plain HTTP so that `<img>`, `<video>` and the
browser's download machinery work.

A **pending** file answers 404 as if it did not exist, before any
authorisation: nothing serves bytes the job has not finished.

**Authorisation is per kind**, decided in one place (`mayDownload`):

| Kind | Visible to |
| ---- | ---------- |
| `avatar` | Any signed-in user, with any credential. The same line drawn for profiles. |
| `link_preview` | Any signed-in user. The bytes are a public page's own preview image, fetched by the server; gating them per message would mean a membership check per card. |
| `emoji` | Any signed-in user, with any credential, as for an avatar: the list is the whole server's. |
| `space_icon` | The space's members, and instance admins. Also anyone not signed in who sends a usable invite to that space as `?invite=`, so the invite page can show it. |
| `instance_icon` | The icon in force (the id the `instance_icon` setting holds): anyone, signed in or not. Any other file of this kind: nobody. |
| `attachment` (space) | The space's members, and instance admins — as chat's `MayReadSpace` decides, which includes the credential's grant and bounds (`messages.read` in that space). |
| `attachment` (private channel) | The uploader and the channel's people — **no admin bypass** — with a credential that covers `messages.read`. The upload records the channel on the file's row (`private_channel_id`), and a message takes such a file only in that channel, so it can't be posted anywhere else. |
| `attachment` (DM) | The uploader and the DM's participants — **no admin bypass** — with a credential that covers `dms.read`. |
| `attachment_thumbnail` | Whoever may download its original: the handler looks the original up and asks the rule above about it, since a DM's readers are found through `message_attachments`, which holds only the original's id. `410` once the original has expired. |

The invite rule gives away nothing the code doesn't already: `LookupInvite`
answers the same code with the space's name, description and icon id. A
wrong code, a spent one, or a file that isn't that space's icon gets the
same 401 as no code at all.

The server's icon is the one file served to someone who is not signed in
and holds no code, because the sign-in page shows it and
`GetInstanceStatus`, which is public, already publishes its id beside the
name and description. The rule (`serveInstanceIcon`) is as narrow as that
use: the id in the path must be the id the `instance_icon` setting holds
now (compared as ids, so any spelling the signed-in path accepts), and the file must be ready and of kind `instance_icon`. The id is
compared with the setting before any file is looked up, so every other id,
whether it is another kind of file, an icon that was replaced, or no file
at all, gets the same 401 it always got. A replaced or removed icon's file
is deleted, and until it is, its id is no longer the one in force.

Both handlers take the session cookie or a bearer credential (a personal
token or a bot token), through the same `SessionVerifier` port as `/ws`,
which alone turns a bot token away. An upload needs
`messages.post` in the channel's space, or `dms.post` for a direct message,
and chat's membership answer honours the credential's bounds.

Downloads are served **through the app rather than by presigned URL**, so
authorisation stays in one place. A presigned URL is a capability that
outlives the check that issued it, which is the wrong shape for a file
whose visibility follows a membership that can change.

Response headers, and why each is there:

- `Content-Type` **from the row** — never re-sniffed at serve time, so the
  type that was authorised is the type that is sent.
- `X-Content-Type-Options: nosniff`.
- `Content-Disposition: inline` for raster images and playable media;
  `attachment` for everything else — so **SVG never renders on the app
  origin**, which would otherwise be a scripting surface.
- `Cache-Control: private, max-age=31536000, immutable` — a file's bytes
  never change under its id, so this is safe, and it matters on a home
  connection. The server's icon keeps `private` although anyone may fetch
  it: a browser still caches it for good, and no shared cache goes on
  serving an icon after it was replaced or removed.
- `ETag` (the id) and `Accept-Ranges: bytes`.

**Range requests are supported** — single ranges, 206/416, `If-Range`
against the ETag — through `blob.Store.OpenRange`. This is not a nicety: it
is what lets a `<video>` element seek, and **iOS Safari will not play a
video at all without it.**

## The blob boundary

`internal/blob` is the only package that touches storage.

```go
type Store interface {
    Put(ctx, key string, r io.Reader, size int64, contentType string) error
    WriteAt(ctx, key string, offset int64, r io.Reader, size int64) error
    Open(ctx, key string) (io.ReadCloser, Stat, error)
    OpenRange(ctx, key string, offset, length int64) (io.ReadCloser, Stat, error)
    Stat(ctx, key string) (Stat, error)
    Walk(ctx, fn func(key string, st Stat) error) error
    Delete(ctx, key string) error
}
```

**Keys are `{kind}/{id}`, both segments `[A-Za-z0-9_-]`, minted by the
server** — never a client filename. The grammar is enforced by a regexp in
`blob`, so **path traversal is impossible by construction** rather than by
a sanitising function somebody has to remember to call. There are no dots
in a key, so `.` and `..` cannot appear at all.

That grammar has a second, useful consequence: the LiveKit key file lives
in the storage directory, and because its name contains a dot, `blob.Walk`
skips it and the sweep cannot touch it.

**`fs` is the only backend.** `STOOP_STORAGE` is validated at
startup, and anything else — `s3` included — is a fatal configuration error
rather than a silent fallback to local disk, which is the failure mode that
loses people's files. The fs backend writes atomically via a temp file and
a rename, so a concurrent `Open` sees either the old blob or the complete
new one, never a partial write.

**`WriteAt` is the one write that is not atomic**, and it is only for a
blob nothing serves yet: a file that arrives in parts
([Chunked uploads](#chunked-uploads)), whose row is still
pending. It appends in place under the blob's final key, so finishing
needs no copy or rename. `offset` must be the blob's current size (a
missing blob has size 0 and a write at 0 creates it); any other offset is
`ErrOffset` and writes nothing. If the reader ends or fails before `size`
bytes, the bytes that arrived stay, the call returns an error, and the
caller reads how far it got from `Stat`. The file is synced either way,
so that size survives a crash. The caller runs one `WriteAt` per key at a
time. A partial blob is an ordinary blob to `Walk`, not a temp file: the
sweep leaves it alone while its row exists.

An object-storage backend, if someone asks for one, would be a second
`blob.Store` selected by that same knob. `app.New` is the only place a
store is constructed, so nothing in `internal/files` would change. None
is built.

`blob` may not import `dbgen`: it is bytes by key, and the metadata that
gives them meaning belongs to the files table.

## Pointer swaps

`users.avatar_file_id` and `spaces.icon_file_id` are `ON DELETE SET NULL`
references. The `normalise_image` job replaces the pointer **first** and
deletes the old row and blob **after** (`files.Avatars` ← auth,
`files.Spaces` ← chat, `files.InstanceIcon` ← instance); the upload request
itself never moves a pointer.

The server's icon is a pointer of the same kind kept as an instance
setting (`instance_icon`, a file id as a JSON string), which no foreign
key guards. Files is its only writer, and deletes an icon's file only
after the setting has moved off it. `SetInstanceIcon` reads the old value
`FOR UPDATE` and writes the new one in one transaction, after inserting an
empty row if there is none for the lock to hold, so each caller learns the
id it replaced.

The ordering matters: if the process dies between the two steps, the result
is an orphaned file — which the sweep collects — rather than a user whose
avatar points at bytes that no longer exist.

## The sweep

A self-hosted disk fills quietly. Things that stop being referenced:

- uploads that were never sent,
- attachments of a deleted message, channel or space,
- a replaced avatar or icon whose delete was interrupted,
- an avatar or icon upload whose job never ran,
- a chunked upload that outlived the [reap job](#chunked-uploads),
- preview images no preview points at,
- a custom emoji's files whose delete was interrupted,
- a blob whose row insert failed.

`internal/files/sweep.go` is the `sweep_files` job kind
([runtime.md](runtime.md#background-work)), scheduled on
`STOOP_FILE_SWEEP_INTERVAL` (default 6 h; 0 disables the schedule).
The admin page's **Clean now** (`SweepFiles`) enqueues one and returns the
job id; the Diagnostics tab shows the pass. It:

1. Pages the `files` table (500 at a time) for rows older than the grace
   period, less thumbnails whose original is live: nothing else points
   at one, and its original takes it when it goes.
2. Asks the owning modules, through ports, **which of these ids do you
   still point at?** — `Spaces.ReferencedFiles` (chat: attachments, preview
   images, icons, custom emoji and their stills), `Avatars.ReferencedFiles` (auth) and
   `InstanceIcon.InstanceIcon` (instance: the one id in force).
3. Deletes the rest, with their blobs and their thumbnails'.
4. Walks the store (`blob.Store.Walk`) for blobs old enough that no row
   names them.

**A file younger than the grace period is never touched**, a pending one
included; a job whose row the sweep took first finds nothing and is
discarded.
`STOOP_FILE_SWEEP_GRACE` defaults to 24 hours, which is longer than any
draft lives between the upload and the send that claims it. That window is
the entire safety mechanism for the claim model: without it, the sweep and
a slow composer would race.

Note that step 2 is a *question*, not a scan. The module boundary forbids
files from querying chat's tables — and the design that constraint forced
is also the better one: a batched question with a bounded answer, where a
future module that starts holding file pointers only has to implement the
same method.

## Retention

`attachment_retention_days` is an instance setting (0 = forever), read
through `files.Policy`. `internal/files/retention.go` runs hourly and
takes attachments older than the period, in batches of 500, less the
files on pinned messages (asked of chat through `Spaces.PinnedFileIDs`)
and less pending ones, which are not finished files yet.
For each it deletes the blob first, then the thumbnail's row and blob,
then sets `files.expired_at`, blanks `files.name` and clears the clip
columns; a pinned file
keeps its thumbnail. A thumbnail whose original expired without it is
the sweep's. The blob goes first because a row already marked
expired is never looked at again, so its blob would leak.

The row stays so the message still says a file was there: deleting it
would cascade `message_attachments` away and leave a message that was
only a photo empty. An expired file:

- carries `Attachment.expired` with no name, for the "Expired attachment"
  placeholder;
- is no longer a [clip](#clips): `clip`, `duration_ms` and `waveform` go
  NULL with the name, so nothing derived from a deleted recording stays
  or is sent;
- answers `410 Gone` on download, after the usual authorisation, so a
  non-member learns nothing;
- can't be claimed by a new message;
- doesn't count towards `StorageUsage`.

Avatars, icons, link preview images and emoji are never expired; the sweep
above removes those once nothing points at them.

## The quota

`storage_quota_bytes` is an instance setting (0 = unlimited), read through
the `files.Policy` port. An upload that would pass it is refused with HTTP
**507** / `ResourceExhausted`, and the message carries the numbers ("4.2 GB
of 5.0 GB used") rather than a bare refusal. The admin page shows current
usage.

`max_upload_bytes` caps a single file. Unset or 0, the cap is
`DefaultMaxAttachmentBytes`, 500 MB. That is a default and not a limit:
the operator's number may be lower or higher, and nothing in the server
bounds it. `GetInstanceStatus.max_upload_bytes` reports the cap in force,
which clients measure a file against before sending it.

The multipart request has a bound of its own, `MaxMultipartBytes`:
`POST /files/upload` takes the cap or 100 MB, whichever is lower, since a
tunnel refuses a larger request body (Cloudflare Tunnel's free plan stops
at 100 MB). Over it the answer is `413`, "file must be 100 MB or
smaller", which is what a client that knows nothing of
[chunked uploads](#chunked-uploads) gets for a file the cap would allow.
A chunked upload is measured against the cap alone.

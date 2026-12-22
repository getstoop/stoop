# Messaging

Everything in this document belongs to `internal/chat` — the largest
module, and the only one whose surface is big enough that its files are
organised by entity rather than by layer (`spaces.go`, `channels.go`,
`messages.go`, `mentions.go`, `mention_tokens.go`, `activity.go`,
`custom_emoji.go`,
`reactions.go`, `invites.go`, `bans.go`, `blocks.go`, `dms.go`,
`links.go`, `permissions.go`, `markdown.go`).

## The container model

**Space → channel → message**, with one twist: a channel does not need a
space.

- A **space** is a community: a name, a description (public, shown to an
  invited stranger), a welcome (Markdown, shown to people who joined), an
  icon, members with roles, and an ordered list of channels.
- A **channel** is `kind` 1 (text), 2 (voice), or 3 (direct message), with
  a position, a topic, and a `last_message_id`. Position is one sequence
  per space, but the sidebar shows text and voice in separate groups, so
  `ReorderChannels` is written as every text channel and then every voice
  one — space settings drags them in two tables and sends both lists.
- A **message** is content, an author, a channel, and optional replies,
  attachments, reactions, mentions and links.

### Channel names

A space channel's name is an identifier, because search addresses a
channel by it (`in:#garden`). `validChannelName` in `chat/channels.go`:

- lowercase ASCII letters, digits, `-` and `_`;
- starts with a letter or a digit;
- 32 characters at most;
- unique within the space, compared case-folded.

The shape is checked in the chat module when a channel is created or
renamed; a name saved before the rule (`General`, `off topic`) stays
until someone renames the channel. Uniqueness is the index
`channels_space_name_uniq` on `(space_id, lower(name))`, and a write it
refuses is the name field's error. A rename that repeats the channel's current name writes no
name at all, so a request built from a stale read cannot put an old name
back.

A refused name comes back as `InvalidArgument` with the rule in one
line, a clash as `AlreadyExists`. The web app shows the rule beside the
field and the server's message on refusal; it does not rewrite what was
typed.

### Space names

A space's name is a community's name (`Maple Street`, `The Workshop`),
not an identifier: nothing addresses a space by it, only by id. So it is
free-form. `cleanSpaceName` in `chat/spaces.go`:

- trims the name and collapses every run of whitespace to one space, and
  saves that;
- refuses a name with no letter, number, punctuation or symbol left, which
  covers whitespace-only and zero-width names;
- refuses control characters;
- 50 characters at most.

Two spaces may share a name. A uniqueness rule would tell a member that
a space they cannot see exists, and free-form text has no good "same
name" test (case, spacing, look-alike letters). The rule is checked when
a space is created or renamed, and a name saved before it stays as it
is.

If a space ever becomes addressable by name (a URL slug, a search
filter), add a unique handle with channel-style rules; the name stays
free-form.

The chat module tells a space channel and a DM apart in exactly **two
places**, and nowhere else:

- **`accessChannel`** loads a channel the caller may read — a member of its
  space, or a participant in the DM. Every message RPC starts there, so
  there is one authorisation check for reading, not one per operation.
- **`publishChannel`** delivers an event to whoever can see the channel:
  the space's `space:<id>` topic for a public channel, or the `user:<id>`
  topic of each person in a DM or a private channel. A private channel's
  events never reach the space's topic, so outgoing webhooks, which listen
  there, carry none of them.

Everything else that hangs off `channel_id` — messages, read markers,
reactions, replies, attachments, link previews, history pages and the
channel log — works on a DM unchanged, because it never asks which kind it
has.

## Sending a message

`SendMessage` is the busiest path in the codebase, and its ordering is
deliberate:

1. **Validate.** Line endings become `\n` first (`\r\n` and a lone `\r`
   alike), so stored content splits into lines the same way in every
   reader. Content is 1–4000 characters, *or* empty with at least one
   attachment. Whitespace alone counts as empty, and a NUL character is
   refused (Postgres text can't hold one). An edit needs text, by the
   same rules.
2. **Authorise** via `writableChannel` — channel membership, plus the block
   rule in a DM — then `requirePostPolicy` for an
   [announcement channel](#announcement-channels).
3. **Claim attachments** — check each id through the `FileDirectory` port
   for kind, owner and space ([files.md](files.md)).
4. **Check mentions**: keep the [tokens](#mentions) that name the
   channel's people or a group of its space.
5. **Resolve the reply parent**, which must be a message in the same
   channel, and the authors the event will carry.
6. **One transaction**, which takes the channel's row first
   ([channel-log.md](channel-log.md)): insert the message, its
   `message_attachments`, `message_links` and mention rows, bump
   `channels.last_message_id`, mark the channel (or for a reply the
   thread) read for the author when they post from the app ([Reads and
   unreads](#reads-and-unreads)), and write the [activity items](#activity) (`recordActivity`): mentions,
   then the reply target, then the people in the thread, then DM
   participants — each step skipping anyone an earlier step already told.
   A failure here — a file already attached to another message, say, or an
   item that can't be written — saves nothing, publishes nothing and
   fails the send.
7. **Publish** the author's `ChannelRead` and `ThreadRead` on their own
   topic when step 6 moved their markers, then `MessageCreated` to the
   channel's audience, then `ThreadChanged` for a reply.
8. **Publish the activity**: an `ActivityItemCreated` to each recipient
   (`publishActivity`), which push also hears.
9. **Queue the unfurl** for any links, which will republish the message as
   `MessageUpdated` when previews land.

After step 6 nothing fails the send: the message and its activity are
saved, and what is left (names for previews, publishing, the unfurl) is
best effort. An edit or a reaction is the same: if the message cannot be
reloaded after the save, the request succeeds with no message and no
event goes out.

## Message format

`messages.content` is a small chat-style Markdown subset, and **the
client renders it — the server never does.**

Rendering goes through a parser (`web/src/core/markdown/`) to a tree, then
to React nodes. Never `innerHTML`. That is why there is no sanitizer in the
codebase and no XSS surface to audit: user content becomes text nodes and
element props, and there is no code path where it becomes markup.

Supported: `**bold**`, `*italic*`, `__underline__`, `~~strike~~`,
`||spoiler||`, `` `code` ``, fenced code blocks, `>` quotes, `- ` and
`1. ` lists, auto-linked URLs, `[words](https://address)` links, and `\`
escapes.

Some deliberate absences and edge rules:

- **`_italic_` is not supported**, so `@user_names` survive intact. This is
  the kind of rule that only shows up once real handles exist.
- A bullet needs a space after it, so a line starting with `*italic*` is
  still italic rather than a broken list. `\-` escapes a literal dash
  and `1\.` a literal number, so the line stays a line.
- Lists parse to a flat row list carrying a depth (two spaces per level,
  three deep, never skipping a level), which the renderer turns into nested
  `<ul>`/`<ol>` with each sub-list inside the `<li>` it belongs to.
- A bare address ends at a space, `<` or `>`, so `<https://address>`,
  as pasted from email, links the address and shows the brackets as text.
- A link's words can be styled but **can't hold an address of their
  own**, so a label never shows one address over another; such text
  stays as typed. The address is http(s) only and shows on hover. A
  preview reads the words, and the link preview is for the address.
- A spoiler renders as a **`<button>`** — a real control, keyboard
  reachable and announced as one — whose content is `visibility: hidden`
  until clicked. A `<span>` with a click handler would be invisible to
  anyone not using a mouse.

### The phone's rows

The phone draws a message natively, from the same parser, with no web
view and no Markdown library: one component,
`mobile/src/components/MessageBody/`, used by the channel rows, the
thread and the message menu's card, and later by search and pins. It
follows web's `MessageBody` rule for rule: marks as text styles, inline
code on the raised fill, links in the accent, a spoiler covered until
tapped, an emoji-only message at twice the size.

- **The paragraph is our own native view** (`mobile/modules/
  stoop-rich-text`, the module that also holds the composer's field):
  TextKit 1 on iOS, a `StaticLayout` on Android. JS turns the parse into
  styled runs (`MessageBody/native.ts`), never Markdown, and the view
  paints web's rounded, padded boxes behind pills, inline code and
  spoilers, which nested React Native `Text` can't (a nested run takes
  no padding or corners). A person's or a group's mention ends with
  web's glyph for it, a run of its own that the view draws in the pill's
  colour (a bot's has the person's for now: the row has no member list
  to tell them apart by). A covered spoiler is drawn clear on its fill
  and never reaches a screen reader. Anything without the module draws
  nested `Text` with the pills flat and no glyph.
- **A custom emoji is a run of its own** (`emoji` in `native.ts`): a
  square web's size (`--md-emoji-scale`, or the text's size among large
  emoji), centred on the body font's line, its image fitted inside. The
  square is known without the image, so a row is measured once and
  nothing moves when the image comes: the view only draws again. It is
  held empty while the emoji list or the image loads, and under a
  spoiler's cover, which is given no image at all. An emoji the loaded
  list does not have, or whose image or whose list would not load, is its
  `:name:` as words; so is every one without the module. Images load once
  for the whole app (`api/emojiImages.ts`: `expo-image` with the session,
  so sign-out's clearing of its disk cache covers them) and are handed to
  the module, which keeps them decoded by address (`EmojiImages`) for any
  view to draw. One that failed is asked for again when the emoji list
  next loads, which every reconnect does, and by the next paragraph that
  shows it.
- **An animated custom emoji plays over the words**, in its place among
  them, so a new frame draws none of them again: a `CALayer` for each on
  iOS, one child view over the paragraph on Android (a drawable in the
  view's overlay would draw the paragraph again each time). The words
  leave its place empty once its first frame can be drawn; until then,
  and for good if the GIF won't load, the still is there. The GIF
  (`emoji.moving` on its run) is loaded after its still, three at a
  time, and retried as a still is (`api/movingEmoji.ts`).
  - *One player each* (`MovingEmoji`, the same on both), shared by every
    place that shows it, so copies are in step. Which frame shows goes
    by the clock, and images change only on ticks 33 ms apart, about 30
    a second, so GIFs of one pace are one redraw and slow ones cost
    nothing in between. Every GIF goes round for as long as it is seen,
    whatever its own loop count says.
  - *Its frames are kept decoded at the size drawn* (the largest place
    in sight as they are decoded), as decoding them again each time
    round cost more than drawing them: at most 2 MB for one GIF, about
    130 frames at a message's size, and 12 MB for all, some twenty of
    forty frames. Past either it is decoded three frames ahead instead.
    Those unseen longest go first to make room, all go on a memory
    warning, and one nobody has seen for 30 seconds goes too, the file
    with it once no paragraph mounted shows it. Sign-out forgets
    everything.
  - *It stops* out of sight, in the background, behind another screen
    and under a spoiler's cover (which is given no GIF, as it is given
    no still; the GIF is loaded as it is revealed), and the clock stops
    with the last one. `EmojiSight` looks at which paragraphs are in
    sight, ten times a second at most while the list scrolls: a list
    keeps rows mounted well past the screen.
  - *Reduce Motion* (Remove animations on Android) leaves the still and
    loads no GIF, as soon as it is switched
    (`hooks/useReduceMotion.ts`).
- **Measured before it is laid out.** The view lays out at a width it is
  given and reports a height, so a row is the right height the first
  time: a synchronous call measures the runs at the window's width less
  the place's inset (`MessageBody/insets.ts`, one entry per place that
  draws a message) and the block's own room. A wrong inset still draws
  right, a frame later, once `onLayout` reports the real width.
- **Blocks are views around paragraphs** (`MessageBody/blocks.ts`): a
  quote is a bar beside a muted paragraph; a list is its rows, each one
  paragraph at its depth's indent behind a marker that is plain `Text`,
  outside and uncapped as a browser draws it, hidden from screen
  readers and read by the row before its words; blocks are spaced as a
  browser collapses their margins. A code block is `Text` in a
  horizontal `ScrollView`, not the native view, since it never wraps
  and the view lays out at a given width; a drag up or down on it
  scrolls the list.
- **Touch.** A tap opens a link, opens a channel pill's channel (when
  it is a public text channel of the space the app has listed; otherwise
  the pill reads as `#name` and takes no tap) or reveals a spoiler for
  as long as the row is on screen. A person or group pill opens nothing:
  a member card is a screen still to design. A long press anywhere,
  links and code included, is the row's and opens the message menu.
- **A screen reader** finds the paragraph as one element read as the
  message (a covered spoiler as "spoiler, double tap to reveal"), after
  a link element for each link and channel pill, so touching a link
  finds it; a code block reads as its text. On Android these are
  `ExploreByTouchHelper` virtual nodes, and the paragraph offers a
  double tap only while something in it is covered.
- **"(edited)"** follows the last words when the message ends in a
  paragraph and is a line of its own after a quote, a list or a code
  block; with files or preview cards under the message it goes after
  them, where web's row puts it.
- **The look is web's, from one place.** The values web's message rules
  use are named in the `--md-*` block at the top of
  `web/src/styles/markdown.css` (code padding, the quote bar, the list
  indent, the pill, the preview card) and carried into
  `mobile/src/theme/generated.ts` by `make mobile-theme`: a number as a
  number, a `var(--x)` as the theme key to look up, an `em` size as a
  scale of the body size. `make lint` fails when the generated file is
  stale, so the two can't drift. The layout itself (a quote is a bar
  beside muted text) is written in each app, and fonts are the
  platform's, so lines break in different places and a long message can
  come out a pixel apart.
- **Not yet**: a tap on a person or group (the member card) and mention
  glyphs; a message link read as who said it and where (STOOP-520; the
  address shows as a link, with no card); right-to-left text (the view
  lays out left to right, so a box's pad can land on its wrong side);
  measuring in a Fabric shadow node, which would do away with the
  insets.

### The composer

The composer and the edit box are a rich-text editor on ProseMirror
(`web/src/components/RichEditor/`). Markers never show: the draft is a
document, and Markdown is what it sends and what it loads to edit.

- **The schema is the message format.** A quote holds lines, a list item
  holds a line and maybe a nested list, a code block holds plain text. The
  editor cannot make something the format cannot write.
- **`RichEditor/markdown.ts` converts both ways**, and its tests hold the round trip:
  Markdown loaded and written back comes out unchanged. A marker character
  typed as text goes out escaped.
- **Typing a marker pair formats it** with the format's meaning: `__` is
  underline and `_` is nothing, whatever other editors do.
- **Pasted plain text is read as Markdown**, so a message's source pastes
  back formatted. Pasted HTML goes through the schema; a paste into a code
  block stays literal.
- **A bare address stays plain text**, styled as a link, because the
  message format links it on its own.
- **The link form refuses what the format can't read back**: an address
  not starting with `http://` or `https://`, one with a space, a `<` or a
  bracket it doesn't close, and link words holding an address of their
  own. A pasted link with such an address pastes as its words.
- **A code span can't hold a backtick**, so a backtick styled as code
  goes out as an escaped backtick beside the code (and in link words, a
  bracket does too).
- **A draft stays in its conversation, and is there on return.**
  Switching channel or thread saves the words under the account and the
  conversation they were typed in and shows that conversation's own
  draft, so unsent text is never sent somewhere else, and a switch, a
  reload or an ended session no longer loses it. Drafts live on the
  device (`localStorage`; the rules in `web/src/core/drafts.ts`, the
  store in `web/src/api/drafts.ts`), signing out deletes them, and one
  untouched for seven days expires. The phone keeps its own the same way
  ([mobile/README.md](../../mobile/README.md)).
- **What a draft is not.** It is the words and their quote: files picked
  and an edit in progress still go with the screen. Each device keeps its
  own, so nothing reaches the server or another device, and no list
  marks the conversations that hold one. Emptying the field is how one
  is discarded. An ended session keeps its drafts until they expire, so
  the words are there after signing in again; the cost, accepted, is
  that "Log out everywhere" from another device leaves them readable on
  this one, and an expired draft is only removed when the app next
  starts, so on a device never opened again it stays. In the desktop
  app a draft sits in its server's partition
  ([desktop.md](desktop.md#sessions)); removing a server there clears
  nothing of its own, and since that partition is never opened again
  nothing sweeps it, so the drafts stay on disk. Accepted. Two smaller ones are accepted too: a send cut off
  after the server took the message brings the words back beside it, and
  a draft whose quoted message is outside what is loaded comes back
  without the quote.

#### Recording a voice clip

The microphone in the composer's row of buttons records a voice clip and
sends it as an ordinary attachment ([files.md](files.md#clips)); a thread's composer
has it too. The rules a clip follows are in `web/src/core/clips.ts`,
shared with the phone: the format, the limits, the 64 bars, the file
name and a preview's wording.

- **One recording at a time, for the whole app.** `stores/recorder.ts`
  holds it (kind, the composer it belongs to, state, time, levels);
  `api/recording.ts` starts and ends it, and `api/recorder.ts` owns the
  microphone. A [camera clip](#recording-a-camera-clip) and a
  [screen recording](#recording-the-screen) are the same one
  recording. The button is not drawn where the browser cannot record,
  and is dimmed, saying why, during a call ("Leave the call to record":
  the call has the microphone) and while another recording runs.
  Joining a voice room while recording stops the recording and keeps
  the clip: `api/recording.ts` watches the voice store for it, once
  for every kind, so the
  voice client knows nothing of clips. A refused or missing microphone
  is one line in the composer, in the words voice rooms use for a
  camera.
- **The microphone is opened directly**, not through the voice room's
  client, and runs through one audio context: source → analyser for the
  level, → a sink that records. Swapping the input replaces the source,
  so the recording goes on across it. The pick is remembered on the
  device (`stoop.clipMic`) and the default input is used when that one
  is gone. An input that cannot be opened is one line in the composer;
  the recording stays on the old one, which stays the remembered one. An input unplugged mid-recording ends the recording and keeps
  what was captured.
- **AAC in MP4 where the browser can encode it, WAV where it cannot.**
  Only the type that names the codec counts (`audio/mp4;codecs=mp4a.40.2`):
  a bare `audio/mp4` would leave the browser to choose what goes
  inside. The first is a `MediaRecorder` on a one-channel destination at 48
  kbit/s, started without a timeslice: one blob at the stop, whose
  header then holds the real length (sliced, it holds zero). The
  destination is mono because at that bitrate the encoder refuses two
  channels. The second is an audio worklet handing PCM to the page,
  written as 16 kHz mono 16-bit WAV: the context is asked for 16 kHz,
  and where the browser will not join the microphone to it the samples
  are low-passed and decimated in code (`api/recorderPcm.ts`). The
  worklet is a file of its own in the build
  (`api/recorderWorklet.js`), loaded from this origin, because the
  page's policy allows no script from a `blob:`.
- **A clip is limited to ten minutes**, or to what fits the server's cap
  on one file at the bitrate, whichever is less; the strip shows the
  limit and counts the last thirty seconds down. At the limit it stops
  and keeps the clip; a WAV is cut at the limit exactly, so it cannot
  outgrow the cap the limit was worked out for.
- **While recording, a strip sits over the words**: the microphone menu
  (drawn with two inputs or more), the time, the live level, the limit,
  Discard and Stop. The words can still be typed; nothing sends until
  the recording ends. Its start and end are spoken through the
  announcer, so the ticking time is not a live region. Focus goes to
  the words after Stop and back to the microphone after Discard.
- **Stop makes the clip a pending file**, uploading at once with the
  upload's clip fields, drawn as the clip player
  ([Playing a clip](#playing-a-clip)) with a remove button, playing from
  the recording still in memory. A clip whose
  upload failed keeps its file and offers "Try again", and a send
  leaves it in the composer and goes without it (a failed file of any
  other kind is dropped by the send, as before). Removing any pending
  file ends its upload.
- **Leaving the conversation discards a recording**, as it drops the
  files picked there (a screen recording is the exception, below).
  While one runs, closing or reloading the tab meets the browser's own
  leave-site prompt, and a tab that goes anyway lets the devices go
  (`pagehide`).

#### Recording a camera clip

The camera after the microphone records a short clip of the camera with
the microphone's sound. It is made in a dialog
(`components/Recorder/CameraClipDialog.tsx`), drawn by the composer it
is for, and it shares the voice clip's store, its one-at-a-time rule and
its pending file; what differs is below.

- **H.264 and AAC in MP4, or no button.** The one type asked for is
  `video/mp4;codecs=avc1.42E01F,mp4a.40.2` (`CLIP_TYPES` in
  `core/clips.ts`), and there is no fallback: where the browser's
  `MediaRecorder` does not write it, `canRecordCamera()` is false and
  the button is not drawn. The camera is asked for 720p at 30 frames a
  second, and for no more than that, since the level named in the type
  holds no bigger picture; it is encoded at 2.5 Mbit/s, and the sound is
  the voice clip's, one channel at 48 kbit/s. `clipLimitMs` counts both
  when it fits the limit to the server's cap.
- **The dialog is the recording, from open to close.** Pressing the
  camera puts a recording of kind `camera` in `stores/recorder.ts`, so
  while the dialog is open no other recording can start, whether or not
  it is recording yet. Its states are the voice clip's and two more:
  `starting` (the browser is asking), `preview` (the devices are open
  and shown, or the reason they are not), `recording`, `stopping`, and
  `review` (the finished clip, held in the store until it is added or
  thrown away). `api/recording.ts` moves between them.
- **`api/cameraRecorder.ts` owns the devices.** It asks for the camera,
  then the microphone, so a failure names the right one, and holds them
  open before it records. The microphone runs through an audio context
  as a voice clip's does (analyser for the level, a one-channel
  destination; the graph is `api/recorderMix.ts`, which a screen
  recording shares), and the `MediaRecorder` is given the camera's video
  track beside that destination's audio track, again with no timeslice.
  One opening makes at most one clip: when the recording ends, however
  it ends, the recorder is told to stop and every track is stopped and
  the context closed at once, before the file is put together, so the
  camera is off while the clip is looked at. A recorder that fails
  hands over what it had, and that is kept. Record again opens the
  devices afresh.
- **Preview:** the camera's picture, mirrored as your own tile is in a
  voice room (the recorded clip is not), with the microphone's level
  over it, and a picker each for the camera and the microphone. A pick
  changes the picture or the sound at once and is remembered on the
  device (`stoop.clipCamera`; the microphone shares `stoop.clipMic`
  with voice clips) once it is the device in use; a remembered device
  that is gone gives way to the default one. The lists are read without
  asking for permission (`hooks/useInputDevices.ts`), so only the
  recorder ever raises the browser's prompt, and before permission is
  given they are empty. A refused, missing or busy device is one line in the
  dialog, in the words voice rooms use, and the dialog stays: another
  device can be picked, or Try again asks once more. A device unplugged
  before recording says so the same way.
- **Recording:** a badge over the picture with a dot and "0:23 of
  3:00", the pickers disabled (a camera clip does not change devices
  midway), Discard and Stop. The limit is three minutes, or what fits
  the server's cap on one file, and its last thirty seconds are counted
  down in the accent colour; at the limit it stops and keeps the clip,
  as it does when a device is unplugged or a voice room is joined.
  Joining one before the recording has started closes the dialog.
- **Review:** the browser's own player on the recording in memory, its
  length, Record again and Add to message. Add hands the clip to the
  composer through the store's `finished`, as a voice clip's stop does,
  and closes the dialog; nothing is uploaded before that, and nothing
  is sent until Send.
- **Closing discards.** The close button, Escape, the scrim, Cancel and
  Discard all end in `discardRecording()`, which lets the devices go at
  any stage; a finished clip closed away is lost without a question.
  Leaving the conversation does the same. Focus is the modal frame's:
  inside on open, on the one main button through Start, Stop and Add,
  and back on the camera button on close. Because the buttons stay
  where they are while their meaning changes, each ignores presses for
  half a second after it changes, so a double click on Start does not
  also Stop. Each stage is spoken through
  the announcer.
- **The pending file** is a still of the clip's first frame under a
  play mark, "Camera clip" and its length, with remove, and the same
  failed state and "Try again" as a voice clip
  (`components/Recorder/PendingClip.tsx` draws both). It uploads with
  `clip=camera` and `duration_ms`, and no bars. Sent, it is an ordinary
  video attachment wearing its length
  ([Playing a clip](#playing-a-clip)).

#### Recording the screen

The screen after the camera records the screen, a window or a tab, with
the microphone talking over it. It is the same one recording, in the
same store, but it is not tied to the conversation on screen: the
member will be looking at something else while it runs. So it is drawn
at the root of the signed-in app
(`components/Recorder/ScreenRecordingHost.tsx`, in `AppShell`), not by
the composer it began in, and that composer neither shows it nor waits
for it: words can be sent from there while it runs.

- **Where a screen can be shared and the clip can be written.** The
  button is drawn when `canShareScreen()` is true (no phone browser has
  `getDisplayMedia`) and the browser's `MediaRecorder` writes
  `video/mp4;codecs=avc1.640028,mp4a.40.2`, the camera's type at the
  H.264 level a 1080p picture needs. Each kind has its own type in
  `CLIP_TYPES`, so one being recordable says nothing of the other. The
  type is what is asked and checked for; the level written in the file
  is the encoder's to choose (Chrome on macOS marks a 1080p recording
  High 4.2).
- **The press brings the browser's picker** (the desktop shell's own,
  [desktop.md](desktop.md#what-needs-no-bridge)), asking for a picture
  of at most 1920×1080 at 15 frames a second and for the shared thing's
  own sound with the constraints a voice room's share uses
  ([voice.md](voice.md#a-shares-own-audio)). Dismissing the picker ends
  it without a word. A system that forbids the capture is a notice
  dialog saying to allow it in system settings: it arrives as the same
  `NotAllowedError` a dismissal does, and `api/screenRefusal.ts` tells
  them apart by the message where a browser gives one (Chrome's
  "Permission denied by system"); a refusal that cannot be told apart
  stays silent. Any other failure is one line in the composer, or a
  notice when that composer is no longer on screen.
  There is no preview: the recording starts when something is picked.
  It is encoded at 1.5 Mbit/s with the voice clip's sound, one file at
  the stop, and limited to five minutes or what fits the server's cap.
- **`api/screenRecorder.ts` owns the capture.** The sound is one mix in
  one audio context (`api/recorderMix.ts`): the shared thing's sound,
  where the browser handed any over, and the microphone, each through a
  gain of its own into a one-channel destination. That destination's
  track is recorded beside the picture whether or not anything feeds
  it, so a recording with no sound at all is the same file with
  silence, and the type asked for never changes. The microphone
  (`stoop.clipMic`, or the default one) is asked for after the
  recording has started, so the recording never waits on the browser's
  question, and joins the mix when it is given; refused, missing or
  unplugged, the recording goes on without it. Every way it ends stops
  the screen's tracks and the microphone's and closes the context, and
  a microphone given after the end is let go at once.
- **While it records, a pill floats over the app**
  (`components/Recorder/ScreenPill.tsx`), centred along the top under
  the shell's title bar, with no scrim: a dot, "Recording your screen",
  "for #general" (the place as `clipPlace` in `core/clips.ts` words it:
  a channel's name, "your conversation with Bea", "your notes", "a
  thread in" any of those), "1:07 of 5:00" with the last thirty seconds
  counted down in the accent colour, the microphone's switch and Stop.
  The switch sets the microphone's gain to nothing or back; the track
  stays open. With no microphone it is dimmed and says so. In a narrow
  window the pill keeps only the dot, the time and the buttons. It
  stays through every move inside the app: another channel, a thread,
  the account pages. `leaveRecording` leaves a screen recording alone.
- **It ends three ways, and each keeps the clip:** Stop, the browser's
  own "Stop sharing" (the picture's track ending), and the limit;
  joining a voice room is a fourth. An encoder that fails keeps what
  it wrote. The clip then goes to review.
- **The review is a dialog wherever the member is**
  (`components/Recorder/ScreenReview.tsx`): the browser's player on the
  recording in memory, "2 minutes 31 seconds, 27 MB", a Download link
  for the file, "Nothing is sent until you press Send in the message.",
  Discard and "Add to message in #general". It closes on Discard or Add
  and on nothing else: the modal frame is drawn not dismissable
  (`dismissable={false}`), so there is no close button and Escape and
  the scrim do nothing, since minutes of work should not go on a stray
  key. A thread's panel behind it stays too, because focus is in the
  dialog and the panel closes on Escape only while focus is inside the
  panel. Its buttons ignore presses for half a second after it appears,
  because it can open under the pointer. A recording bigger than the
  server's cap on one file is not offered to the composer: Add says so
  and the file can still be downloaded.
- **Add goes back to where the recording began** and hands the clip to
  that composer, and to no other. The review offers the clip in the
  store's `finished` and marks itself `adding`; the dialog opens the
  conversation (and its thread, in the side panel) when that is not
  what is on screen; the composer there takes the clip
  (`takeClip`, which gives a clip only to the origin it was made for),
  and only that ends the review. A composer reads `finished` a moment
  after it has settled, so one that has just arrived, and emptied its
  files as every arrival does, keeps the clip. If no composer takes it
  within eight seconds (the channel was deleted or left, posting there
  was closed) the offer is taken back and the review says the place
  could not be opened, still holding the clip to download or discard; a
  conversation already known to be gone says so at once. The three
  moves are pure functions beside the store (`handOver`,
  `takeFinished`, `handOverFailed`). The recording holds one of its
  composer's ten places from its start to the end of its review, so
  files added meanwhile cannot make it an eleventh; a composer that is
  full all the same does not take the clip, and the review says to
  remove a file first.
- **The pending file and the sent message** are the camera clip's,
  named "Screen recording": it uploads with `clip=screen` and
  `duration_ms`.
- **Signing out discards it**, at any stage: the host leaves the page
  with the rest of the signed-in app and lets everything go. The
  leave-site prompt covers a recording, its stopping and its review.

#### Playing a clip

A sent voice clip is drawn by `components/Attachments/VoiceClip.tsx`:
in the renderer's audio branch an attachment whose `clip` is voice gets
it, and every other audio file keeps the browser's own player
(`AudioAttachment.tsx`). `attachmentKind()` does not know about clips.
The player itself is `components/ClipPlayer/`, which the composer's
pending clip draws too; what it works out without touching an audio
element is in `web/src/core/clipPlayer.ts`, shared with the phone.

- **The player is a play button, the bars, "0:15 / 0:42", a speed
  button and, on a sent clip, a download**, driving a hidden `<audio preload="metadata">` on the file,
  so a channel of clips fetches headers only. The length shown is the
  attachment's `duration_ms`; without one it is the file's own once
  loaded, and a length the browser reports as unknown or unbounded is
  never shown.
- **The bars are scaled when drawn.** `waveform` holds loudness as
  measured, so each bar is drawn against the clip's own loudest
  (`normaliseBars`), with a floor so silence is still a line. The
  played ones take the accent colour. A clip with no waveform gets a
  plain track that fills.
- **The bars are the seek control**: a press or a drag seeks there, and
  to assistive tech it is a slider in seconds ("15 seconds of 42") whose
  arrow keys move five seconds and Home and End jump to either end.
  Until the length is known it seeks nowhere. The player keeps its
  clicks to itself, so playing a clip inside a search result does not
  open the result; key presses still reach the window (push to talk,
  shortcuts).
- **The speed is 1x, 1.5x or 2x, one for every player**, kept in
  `stores/clipPlayback.ts` and remembered on the device
  (`stoop.clipSpeed`).
- **One clip plays at a time.** A player that starts takes the turn in
  the same store and the one before is paused. A player taken off the
  page (its row scrolled out of the virtual list, the conversation
  left) stops, and starting a recording pauses the clip that is
  playing (`api/recording.ts`). This does not reach the browser's player on an ordinary
  audio file, a video in the preview, or a voice room.
- **A clip that cannot be played is a download card** worded as a clip:
  its kind and length ("Voice clip, 1:04") in place of the file name,
  and "This device can't play it here." under it. The same wording
  names a clip on a video's caption, whose still also wears the length
  as a badge when the attachment has one (with a screen beside it for a
  screen recording).

### The phone's field

The phone's composer is a native field of our own (`mobile/modules/
stoop-rich-text`: `RichEditorView.swift`, `RichEditorView.kt`), not a
web view: a `UITextView` on TextKit 1 and an `AppCompatEditText`, so the
keyboard, autocorrect, dictation and the selection handles are the
system's. Markers never show, and Markdown stays what is sent and what an
edit loads.

- **Native owns the text; Markdown stays in core.** The text view's
  attributed string (the Editable's spans on Android) is the document:
  each character carries its marks, a link's address, the mention a pill
  names, and its line's block, and a styler draws the look from those.
  Typing never waits on JS. The field reports each change as lines
  (`core/editor/lines.ts`, `EditorLine`: a block, a list level, a code
  group, styled runs), and core turns lines into web's document and
  back (`linesToDoc`, `docToLines`), so `toMarkdown` and `fromMarkdown`
  are shared with web and checked against the server's cases. JS asks
  the field to do things (`format`, `insertMention`, `setLink`,
  `insertLines`, `load`) and the field acts on its own text as it stands.
- **One file per feature, the same on both platforms.** The document
  (lines in and out, the line walking, the order the invariants run in
  after an edit), marks, links, mentions, blocks, the typing shortcuts
  and the clipboard each own one attribute and every rule about it, with
  the same functions in the same order in Swift and Kotlin. Cross-feature
  rules live with the feature that owns the constraint: a code block
  strips marks, links and pills (blocks); a link strips pills (links);
  inline code holds no pill (marks). The platform layer around them (the
  bridge records, the styler, the decorations under the words, the text
  view subclass, the Expo view) is wiring.
- **An empty last line in a block holds a zero-width space, the
  holder.** Neither platform can indent a line with no character, and
  Android's layout ignores paragraph spans on a zero-length last line;
  the holder carries the block, is never shown or sent, never has the
  caret before it, and goes as words are typed beside it. It is put in
  where a line is made or emptied (a Return at a block's end, a block
  given to the empty last line, a block's last line emptied) and the
  field's repair only ever takes a stray one out.
- **Android's keys and spans.** Return and Backspace reach the field
  through its input connection, where it answers them itself at a
  block's edge; no meaning span stretches (all exclusive, re-cut after
  each edit), and marks are put on typed text by the view, which has no
  typing attributes. A word Gboard takes out to put back changed keeps
  its line's block through the holder, and the keyboard is not restarted
  between the two halves. While words are selected the field pads below
  its last line, since the selection handles sit in windows of their own
  over the format row.
- **A custom emoji is a pill drawn as its image.** Its characters stay
  its `:name:`, so every rule a pill has holds for it; the styler marks
  them, and the platform layer draws the image in their place: on iOS
  the first character's glyph is laid out as a space the square's width
  and the rest take no room (`EditorLayoutManager`, a glyph-generation
  delegate), on Android a replacement span over the words (`LookEmoji`).
  On iOS its two colons are held as U+FFFC, the same length, since
  TextKit never breaks a line before a colon: a line then breaks on
  either side of the emoji and never inside it, and wherever it becomes
  words the colons come back. An emoji drawn as its words draws its
  edges as colons, and a U+FFFC in text from outside (a load, a paste,
  typing) is taken out, so the field's own emoji are the only ones. The field is handed the server's list as image
  keys by ID (`useFieldEmoji`) and draws again when an image is kept
  (`EmojiImages`).
- **The row shows what is on at the caret**, the link form is a dialog
  on both platforms (drawn in the screen's own window on Android, so the
  keyboard stays), a spoiler in the field is hatched, Copy and Cut give
  Markdown with pills as their words, and paste reads the clipboard as
  Markdown. Over the limit, Send dims and a line says by how much.
- **Checks.** The feature files import Foundation (`android.text`) only
  and run as unit tests without a device: `swift test` in the module and
  Robolectric on Android (`mobile/README.md` → Tests). A Maestro flow per
  behaviour reads each sent message back over RPC. CI does not compile
  the native code; the hand-run `mobile-native.yml` does.
- **Not yet**: undo of a pill on iOS gives its words back as words;
  styled paste from other apps; images pasted as attachments; a
  character counter; choosing a code block's language; a line of only
  ```` ``` ```` inside a code block; reading the formats at the caret to
  a screen reader.

### The server's one involvement

`plainText` (`internal/chat/markdown.go`) strips markers for reply-quote
and activity previews, including bullets and `||`, so a preview reads
as the words themselves. It is the client's parser ported to Go, not a
second set of rules, and the same test cases run on both sides, from one
file (`web/src/core/markdown/shared-cases.json`, read by vitest and by
`internal/chat/shared_cases_internal_test.go`): a preview never shows an
address or a word the rendered message does not.
The link extractor for previews walks the same parse, and so does the
mention check: a token counts where the parse reads it as a mention,
never by a separate scan for backticks.

Note the consequence: **a spoiler's text does appear in a preview.**
The marker hides it *in the message*; an activity preview of a blank
line would be worse than one that spoils a plot point. This is a choice,
and it is written down here so it is not later "fixed" into a blank
preview.

### Emoji

Stored as Unicode. `:shortcode:` forms are converted in the composer on
send, so nothing downstream — not the database, not the search, not the
activity preview — knows shortcodes exist. Custom emoji are one list for
the whole server, below, and a message or a reaction holds one as a
token.

### Custom emoji

Images uploaded under a `:name:`, one list for the whole server rather
than one per space, so the same emoji work in a direct message and in
every space (`internal/chat/custom_emoji.go`, the table `custom_emoji`).
On the web they are managed in the Emoji window
([web.md](web.md#custom-emoji)).

- **The calls** are `ListCustomEmoji`, `AddCustomEmoji` and
  `RemoveCustomEmoji` on `ChatService`. Anyone signed in lists them, by
  name, a bot included; the answer says whether the caller may add
  (`may_add`) and, for each, whether they may remove it (`may_remove`),
  so a client keeps no copy of the rule. Each carries its `file_id` (a
  PNG, or a GIF when animated) and its `still_file_id`, always set: an
  animation's first frame as a PNG, or the image itself when still, which
  is what a picker loads first; the animated files of those on screen
  follow once those stills have answered ([web.md](web.md#using-custom-emoji),
  `mobile/README.md` → Screens and routes, More reactions).
- **A name** is 2 to 32 of a-z, 0-9 and `_`, lower-cased before it is
  checked, unique on the server (a unique index), and never a standard
  emoji's shortcode. A standard name is refused in the same words as a
  taken one: "There’s already an emoji called :name:." The standard names
  are `internal/chat/standard_emoji_names.txt`, every shortcode
  `web/src/core/shortcodes.ts` makes that a custom name could be; the web
  test `src/api/standardEmojiNames.test.ts` fails when the two differ and
  writes the file again with `STOOP_WRITE_EMOJI_NAMES=1`.
- **At most 500** (`chat.MaxCustomEmoji`). The insert takes an advisory
  lock and counts under it, so two adds at once with one place left land
  one; the name's index decides two adds of one name. The early checks of
  the name and the count before the image is processed are only the cheap
  answer.
- **The image** is the files module's
  ([files.md](files.md#custom-emoji)): re-encoded in the request, so a
  refusal reaches the person beside the form. A refused add, at any step,
  leaves no file behind.
- **Who adds** is the `emoji_creation` setting
  ([permissions.md](permissions.md#instance-settings-instance-instance_settings)):
  server admins (the default), or server admins and the owner or an
  admin of any space (`AdminOfAnySpace`, the check space creation uses).
  Either way the credential must carry `emoji.manage`, which no bot token
  can, so a bot never adds or removes. A server admin removes any emoji;
  anyone else only one they added, and only while they may still add, so
  a space admin who is demoted, or a server that goes back to server
  admins only, stops their removing too.
- **Who added it** stays on the row (`created_by`), and a deleted account
  keeps its row, so the list still names them as a deleted account.
- **`custom_emoji_changed`** goes to every active person's own topic
  after an add or a removal; clients refetch the list. A change of role
  or of the setting sends nothing, so `may_add` can be stale until the
  next fetch; the server still decides.

#### Custom emoji in messages and reactions

**The token** is `<%ID:name>`: the emoji's 36-character ID and its name
(2 to 32 of a-z, 0-9 and `_`), in the family of the
[mention tokens](#mentions) and read by the same code
(`mention_tokens.go`; `core/mentions.ts`, where an emoji is a
`MentionRef` of kind `emoji`). It is not `<:ID:name>`: Postgres's text
search reads `<:` as the start of a markup tag and leaves the whole
token out of `messages.search`, so the message could not be found by the
emoji's name. With `<%` the name is indexed as words (`party_time` as
`party` and `time`), so search finds the message by `party_time`,
`:party_time:` or `party`.

- **Where it is an emoji.** The parse reads it everywhere but code: in
  a spoiler and in a link's words it stays an emoji (`Inline` of type
  `mention`, kind `emoji`), where a mention reads as its words. In code
  it is `:name:`, and an address ends at `<`, so it is never part of one.
  A style's closing marker is never looked for inside a token, so a
  name's `__` (`cool___cat`) closes no underline; mentions gain the same.
  `shared-cases.json` holds both parsers to this (its `tokens` section).
- **On send and edit** `checkMentions` keeps a token whose ID is an
  emoji the server has, rewritten to carry the emoji's own name, and
  saves any other, or one in code, as `:name:` text. The rule is the
  mentions' one, for the same reason: what a message stores can never
  show a name the emoji does not have, and a stale ID does not fail a
  message. An emoji needs no reader of the channel and works in direct
  messages and private channels alike. A delivered
  [reminder](#reminders)'s tokens are checked at delivery like its
  mentions.
- **Length** counts a token as its `:name:`, as a mention counts as its
  handle (`writtenLength`).
- **Plain text** reads a token as `:name:`, from the name saved in it,
  never the raw token: reply quotes, thread-root lines, activity and
  report previews, push notifications (built from those previews) and
  the reminder line all go through `plainText` or `tokensAsText`.
  Content goes out as stored to clients, bots, outgoing webhooks and
  MCP, like a mention token.
- **A removed emoji** leaves its tokens in messages; the apps show
  `:name:` for a token whose ID is not in the list they hold, so no
  message is rewritten. The web draws the rest as images
  ([web.md](web.md#using-custom-emoji)).
- **`/remind`** opens its form with an emoji as its `:name:` words and
  keeps it as picked; Set writes those words back as the token
  (`withTypedMentions`). A picked emoji only ever stands for `:name:`,
  never for a person's or group's `@handle`.
- **The phone's editor** holds an emoji as a pill whose words are its
  `:name:` and draws its still image in their place, at a message's
  emoji size, the place held empty while the list or the image loads
  and its `:name:` shown, still the emoji, when the image or the list
  would not load; it is one unit to
  the caret, a selection and a backspace, as any pill is, and writes its
  token back ([the phone's field](#the-phones-field)). One the loaded
  list no longer has becomes its `:name:` words, as on web. In code and
  in a link's words, where the editor has no pill, it becomes its
  `:name:` words, so an edit keeps the link.
- **Drawn large.** `emojiOnly` (`core/emojiText.ts`) counts a token as
  one emoji, so a message of only standard and custom emoji, up to 23,
  is drawn large.
- **On mobile** the native view draws the image in the line, an animated
  one playing ([the phone's rows](#the-phones-rows)).

**Reactions.** `ToggleReaction`'s `emoji` is one Unicode emoji or a
custom emoji's token, and `Reaction.emoji` carries the same, so a
reaction is one string on every client: grouping, the optimistic toggle
and recent lists work unchanged. The server reads a whole token as a
custom emoji (`reactionEmoji` in `reactions.go`): an ID the server has
no emoji for is `NotFound`, and the stored token carries the emoji's own
name whatever was sent. `message_reactions.custom_emoji_id` (migration
00101) is the ID, a foreign key with `ON DELETE CASCADE`, checked to
match the token, so the primary key, `(message_id, user_id, emoji)`,
still allows one of each emoji per person, and chips still sort by
`emoji` then arrival. Removing an emoji deletes its reactions with it.

- **A toggle racing the removal** ends cleanly: `AddReaction` inserts
  only while the emoji row exists and holds a share lock on it, so the
  delete waits for the toggle and then takes its reaction too, or the
  toggle finds the emoji gone, adds nothing, and answers `NotFound`.
- **Clients holding the message** are not told. The removal does not
  stamp the messages it touched (see
  [channel-log.md](channel-log.md#the-contract-as-built)); the apps hide
  a reaction whose token is not in the emoji list, which they fetch
  again on `custom_emoji_changed` and on reconnect. That cannot leave a
  client wrong for good: an ID is never reused, so a hidden reaction never
  comes back, and the next stamp of the message carries its reactions
  from the database, without it.
- **Both apps** draw a custom emoji's chip as its image, read as
  `:name:`, and hide it by the same rule (`core/customEmoji`
  `shownReactions`); web as in
  [web.md](web.md#using-custom-emoji), mobile in
  `mobile/README.md` (the channel screen's reactions).

### Slash commands

A command is the apps' own: the server never reads a leading `/`, and
every command ends in an ordinary RPC it already checks. The list, and
the two functions that read a draft against it, are
`web/src/core/commands.ts`, shared with mobile; each entry has a name,
an argument hint, a one-line description and where it is offered. Each
app's composer also says which commands it has a form for
(`CommandPlace.opens`): one it cannot open is neither listed nor read
from a send, so its `/name` goes as an ordinary message.

- **The list.** While the whole draft is `/` and letters (the Markdown,
  so code, a quote or a list item never counts), a list of the commands
  offered here opens over the composer, beside the `@`, `#` and `:`
  lists and shut where they are (in code or a link's words). Letters
  filter it, nothing matching shuts it, and after a space it stays on
  the one command so named. On web, arrows move when there is more than
  one entry (with one they stay the caret's), Enter or Tab picks, and
  Escape closes it and keeps the text; it stays shut until the draft
  stops being a command, so a question typed after the name is left
  alone. On mobile it is touch only, drawn over the composer's card as
  the mention list is (`useCommandQuery`, `CommandList.tsx`), with no
  row chosen ahead: a tap picks and Return makes a new line. There is
  nothing to close it with: it is shut while a @handle or #name is
  typed, and otherwise shows until the draft stops being a command or
  the card goes down. The form opens once the keyboard has gone, so its
  sheet rises once, and not at all if the reader has moved on
  meanwhile (a menu, a sheet, the viewer or another screen). A pick
  reads the draft exactly as a send does.
- **On send.** A draft starting with a known name, then a space or the
  end, opens that command's form and posts nothing. The command's words
  leave the field and are not put back if the form is cancelled; files
  and a reply waiting in the composer stay (on mobile Send opens the
  form even while those files upload). The words after the name
  go into the form's first field as one plain line (`plainText`, with
  any run of spaces, tabs, line breaks or control characters made one
  space). For `/remind`, whose text holds mentions, the composer's
  mentions stay their tokens (`plainTextWithMentions`, the command's
  `keepsMentions`), so the form knows which person, group or channel
  each pill named, even where a handle alone would not say; a mention
  the message would show as text (in code, a spoiler or a link's words)
  arrives as its `@handle`. `/poll` and `/when` get plain words. An
  unknown `/word` is an ordinary message, so a path still sends, and so
  is anything formatted as code. A thread's composer offers no command
  and sends one as typed; editing a message never runs one.
- **`/poll [question]`** opens the poll form ([Polls](#polls)) where
  Create a poll shows in the menu of the plus inside the composer's
  field (on mobile, Poll in the attach sheet), with the question filled
  and cut to its limit.
- **`/when [question]`** ("Find a time") opens the time poll form
  ([Polls](#polls)) in the same places, with the question filled and
  cut to its limit; on web Find a time in the plus's menu opens it too,
  on mobile Find a time in the attach sheet, between Poll and Reminder.
- **`/event [title]`** ("Create an event") opens the event form
  ([Events](#events)) with the title filled and cut to its limit, only
  in a space's text channel (`CommandPlace.spaceTextChannel`): not in a
  conversation, a voice room's chat or a thread. On web Create an event
  in the plus's menu opens it too, between Find a time and Set a
  reminder here; on mobile Event in the attach sheet, between Find a
  time and Reminder.
- **`/remind [what]`** ("Set a reminder here") opens the reminder form
  ([Reminders](#reminders)) in the same places, with the text filled and
  cut to its limit. On web Set a reminder here in the plus's menu opens
  it too; on mobile Reminder in the attach sheet, under Find a time.

Built: web and mobile.

## Mentions

**Only a token mentions anyone.** `<@u:ID:handle>` names a person and
`<@g:ID:handle>` a group; `@channel` and `@here` are the two exceptions,
typed as words. Plain `@casey` is text, from a person or a bot,
so a person and a group may share a handle without either being
mistaken for the other. The web composer writes the tokens: picking from
the picker, or typing a handle in full that only one person or group
has, makes a pill. The phone's field makes the pill as the handle's
word ends (`typedMentionEnding` in `core/mentions.ts`, the editor's
rule for a handle typed in full) and writes the token for any still
words on send and save (`withTypedMentions`). Web's reminder form
holds a plain field: a pick from the composer's picker reads as its
`@handle`, and on Set `withTypedMentions` writes the tokens, the latest
mention picked with a handle winning over anyone else's
([web.md](web.md) → Reminders). Bots write them directly
([integrations.md](integrations.md#mentions)).

`mention_tokens.go` checks every token on send and edit:

- A person token is kept if its ID can read the channel: the space's
  members in a public channel, its people in a private one, a DM's
  participants. A group token is kept if its ID is a group of the
  channel's space and the channel is public.
- A kept token's handle is rewritten to the current one, whatever the
  sender put there. It is what readers show for a person or group they
  can't find, and what search indexes, so a message is found by the
  handle it was written with.
- A token the message shows as text is saved as `@handle` text and
  reaches nobody: one in code, inline or in a block, in a spoiler, or in
  a link's words. Code shows what was written, and a spoiler and a link
  are controls of their own. The parse decides (The server's one
  involvement), so the people told are the pills the message shows. The
  composer writes text there already.
- Any other token is saved as `@handle` text and reaches nobody. **A
  mention is an address, not a permission**: one for someone outside the
  channel doesn't error, because a stale ID shouldn't fail a message.
- The 4000-character limit counts each token as its handle (an emoji's
  as its `:name:`), and each
  character (code point) once. Clients read it as `MAX_MESSAGE_LENGTH`
  in `core/mentions.ts`; the shared cases hold the two to one number.
- An edit checks its tokens but tells nobody new.
- A [reminder](#reminders)'s tokens wait as they were sent and are
  checked when it is delivered, by these same rules as they stand then.
  It is the one row whose mentions do not leave its author out.

`content` carries the tokens as stored, to clients, bots and outgoing
webhooks alike. Clients draw a pill from the ID with the names they
already hold. Previews are text: reply quotes, thread-root lines and
activity items read each token as its current `@handle`, or its saved
one when the person or group is gone. The handle goes in after the
markup is read, as on the web, so a handle's `__` is never underline.
One users call and one groups query cover a page.

`@channel` and `@here` are reserved usernames (auth refuses to register
them) and require the `messages.notify_entire_channel` permission. Without it the
word is plain text — not an error, just words. `@channel` wins if both
appear. `@channel` reaches the people who can read the channel: the space's
members in a public channel, its listed people in a private one.
In a DM both are plain text, since addressing "everyone" in a conversation
with one other person is meaningless.

They count where the client marks them: as words of the message's text,
read off the same parse as tokens. In code or inside an address they are
text; in a spoiler or a link's words they count, since the client marks
them there too.

`@here` resolves through the `PresenceLister` port to the members who have
a live connection right now. It is the only place chat consults the
gateway.

**Recipients are materialised** into `message_mentions` at send time, even
for `@channel`, less deactivated accounts ([Activity](#activity)). Activity delivery then has one shape regardless of how
the mention was written, and a later membership change doesn't retroactively
rewrite who was addressed.

Open tabs refetch messages when a group changes (`groups_changed`) and
when a username does: auth calls chat's `AnnounceMemberUpdated` (its
`MemberAnnouncer` port) for a rename on the profile page, by an admin
or of a bot, and chat sends `member_updated` to each of the person's
spaces, their own devices, and, by their own topic, the people in a
conversation with them who share no space with them. Deactivating and
reactivating an account go through the same port
([identity.md](identity.md#accounts)).

**The phone's list** (`mobile/src/screens/Channel/MentionList.tsx`,
`useMentionQuery.tsx`) is web's picker over the composer's card: it
floats above the card, in the card's surface, as tall as its rows up to
four and a half, while the caret ends a `@` or `#` query that has a
candidate (`mentionQueryAt`, `channelQueryAt`, `mentionCandidates`:
`@channel` and `@here`, then groups, then people, eight at most). No row
is chosen ahead, since Return makes a new line: only a tap picks, and a
pick puts the pill in the field. An @ button after Aa types `@` at the
caret, after a space when a letter or digit is before it, which opens
the list the same way. The dock draws the list through a context
(`composerAbove.ts`), not the card's own view, outside whose bounds
Android delivers no taps. Opening it announces how many suggestions
there are. The names come with the channel's header
(`core/channelHeader.ts` `headerMentionNames`): the space's members, a
private channel's own people (only those are offered there, which web
doesn't do yet), its groups in a public channel, and the linkable
channels; member and group events carry only IDs, so the header is
loaded again for them (`changesMentionNames`), once per burst.

### Groups

A group is a set of a space's members with a name ("Garden crew") and a
handle, made by those with `members.manage`. A handle is unique only
within its space, may match a username, and `channel` and `here` are
refused.

A deactivated account stays in its groups but `ListGroups` leaves it
out of each group's `user_ids`, as `ListMembers` leaves it out of the
members. Saving a group (`UpdateGroup`) keeps a deactivated person who
is in it already, whatever `user_ids` says, so a client that sends back
the people it was shown does not drop them; a deactivated person is
never added anew (`FailedPrecondition` on `user_ids`). The 100-person
limit counts the people sent, so it is the people the group shows.

A group works in public channels only. In a private channel or a DM a
group token is saved as text and reaches nobody. Every member of the
space can read a public channel, so the group's people are reached as
they are, minus the author, and materialised into `message_mentions`
with everyone else. When `@channel` or `@here` applies it decides alone.

### Channel links

`<#ID:name>` links a channel. It rides the mention machinery in
`mention_tokens.go` (the parse, the checks, previews) but tells nobody:
it is an address for the reader to follow, not a mention.

- A link is kept only from a public channel to a public text channel of
  the same space. Everyone who reads the message can open it, so a
  private channel's ID never reaches someone outside it. Any other link
  (to a private, voice or deleted channel, one in another space, or from
  a private channel or a DM) is saved as `#name` text. A private channel
  stays private for its whole life, so a kept link can't later point at
  one.
- The name follows the channel-name rule (`[a-z0-9_-]`, up to 32), and a
  kept link's name is rewritten to the current one. A channel whose name
  is from before the rule can't be linked until it is renamed.
- Writing a link as text can join it to what is around it into a new
  token (`<` + `#name` + `…:x>`), so the stored form is written again
  until it settles, and no token is stored that wasn't checked.
- As for mentions: one in code, a spoiler or a link's words is text, the
  limit counts it as `#name`, and previews read it as the current
  `#name`, or the saved one once the channel is gone. Previews look up
  public text channels only: a message saved before links were checked
  can hold any channel's ID as plain text.

The web client draws a kept link as a pill that opens the channel, from
the channel list it already holds; one whose channel it can't find reads
as `#name` text. In the composer, on web and on the phone, `#` opens a
picker of the space's public text channels, and a name typed in full
becomes a link, as a handle does. Neither is offered in a private
channel or a DM.

## Activity

The activity feed is the record of what happened to you: every mention,
reply and direct message, newest first, with a read state. *Notification*
means only the ways Stoop asks for attention about it — desktop banners,
bold channel names, badges — and those are the reader's to turn off. The
feed's own flags and the Activity dot on the rail are the feed's, and
so are the red counts on channels and spaces: they count its unread
mentions and replies ([Alert counts](#alert-counts)).

One setting filters the feed: a mute. Nothing is written for a person
about a message in a channel, space or thread they have muted, whatever
its kind ([Mutes](#mutes)), and unmuting brings back nothing that
arrived meanwhile. Everything else addressed to them is there.

A deactivated account, a deleted one included, is written nothing
either: no mention row and no item of any kind, whether @channel, a
group, its own name, a reply, a thread, a conversation, a reminder, an
event's line or a report. Nobody reads those while the account is off,
so they would only pile up. The check is one place, `resolvedRecipients`
(`internal/chat/deactivated_recipients.go`). Every path resolves the
people it may tell in one directory call **before** its transaction
opens: a send with its authors, the people it mentions, a
conversation's participants and a thread's people as they stand; a
reminder with the people it mentions and a conversation's; a poll and
its closing row with a conversation's people; an event's start and
change lines with the people going. Inside the transaction
`writeActivity` and each `InsertMessageMentions` only read that answer:
nobody is looked up under the channel row, since the directory's read
takes a second pool connection. Someone the write meets that was not
resolved beforehand (they joined the thread in between) is kept, so at
worst a person deactivated in that instant gets one item. A mention token of a deactivated
person stays in the message and renders as any mention does; it is just
not in `mention_user_ids`. What was written before stays, and nothing
is backfilled on reactivation: from then on the person hears of new
messages again. Their read markers did not move meanwhile, so channels
that moved while they were away show unread, with no red count for the
time away, and conversations show no number for it. A space's report items go only to
moderators who are not deactivated (`ReportModerators`), and a person
report's to active server admins, as before. The pill
on the rail shows a dot, red or white, rather than a count. It is read
from the three badge flags `ListActivityCards` and `MarkActivityRead`
answer with ([below](#one-item-per-message)), not from a count of cards
or items.
Retention sweeps *read* items (below).

Five kinds: `mention`, `reply`, `dm`, `thread_reply`, `report`. The first
four point at where it happened
(space, channel, message) so the client can navigate there, and carry the
actor and a 140-character preview. A `report` is a moderator's item for
a reported message: it names the space and nothing in it, and has its
own rules ([Report activity](#report-activity)). What follows is about
the four that are about a message the reader can read. An item goes read when the feed marks
it read, or when the read marker of the timeline its message is in passes
it: the channel's for a message the channel shows, the thread's for a
reply, and in a space only the thread's for a `thread_reply`; in a
direct message the conversation's marker reads a `thread_reply` too
when its reply was also sent to the conversation
([Reads and unreads](#reads-and-unreads), where only the app moves a
marker).

**A message's items are saved with the message**, in the transaction that
posts it, on every path that posts one with alerts: `SendMessage`, a
poll's creation and close, a delivered reminder, and an event's start,
change and cancel. That transaction holds the channel's row and a read
takes it too, so an item is there for any read that can pass its message,
and an alert can't be lost behind a message that was posted: if an item
can't be written the request fails, or the job's run leaves the reminder
or the start for its next one. `ActivityItemCreated` goes out after the
commit, behind `MessageCreated`. It carries the item as written, so if a
client answers the message's event with a read before then, the item is
already read when it arrives; push asks again before it sends
([push-payload.md](push-payload.md)).

**On the web Activity is a sidebar of cards** (`routes/Activity/`),
in the slot a space's channel list takes, with what a card opened beside
it (`/activity/s/<space>/c/<channel>` or `/activity/dm/<channel>`). Three
tabs, For you, Threads (`?tab=threads`) and Reactions
(`?tab=reactions`). For you holds Direct
messages, then Mentions and replies, each with a button by its heading
that marks that section read; Threads holds New; both end in Seen, with
"You're all caught up!" above it when nothing is new. A card is a
conversation, a thread, or the mentions and replies from one person in
one channel; one with more than one item is a stack that expands in
place to the five items it carries and a link to its place. A card with
no space is in a conversation: the conversation's own card on For you,
titled by who it is with, or a thread's card there on Threads, titled
by its root with "Direct message · " and who it is with for its place,
as a reaction's card names one. A thread's card opens its channel or
conversation with the thread in the side panel at its first unread
reply. The tabs and
the rail show a dot, not a count: red when `for_you_alert` (For you) or
`threads_alert` (Threads; either on the rail), white when only
`threads_unread`. Mark all read reads the open tab's items alone, and
the red counts on channels and spaces clear with them. The web
holds each tab's answer from `ListActivityCards` and fetches it again,
debounced, on the events that can change it; it merges nothing itself.
Muted places and reports are not in it.
Reactions keeps no read state: it shows `ListReactionCards`, one card
per message of the reader's that others reacted to, with the six most
used emoji and a "+N" for the rest, and opens a card as a mention card
opens. It has no dot, no Mark all read and no sections, and feeds no
badge; it is fetched when the tab opens and when the window regains
focus, never on an event.

**Each message raises at most one activity item per person.** The ordering
in `SendMessage` enforces it: mentions first, then the reply target unless
they were mentioned, then, for a reply in a thread, the people in the
thread, then DM participants, each step skipping anyone an
earlier one told. Being mentioned in a reply in a DM is one entry, not
three. A reply sent only to a thread in a direct message is the thread's,
as in a space: it tells the thread's people and whoever it mentions or
answers, and no other member gets a `dm` item. In a one-to-one
conversation both people are in every thread there ([Threads](#threads)),
so the other person is always told, with a `thread_reply`. A reply also
sent to the conversation tells every member, as any message there does.

**Blocked people raise nothing, and nobody is told about a room they're
no longer in or have muted.** `writeActivity` filters every recipient list
through `withoutBlockers`, then `ChannelMembersAmong`, then `MutedAmong`
(the recipient's own mute of the channel, its space or the message's
thread), so all three apply once, next to the write and under the
channel's row, rather than in each record path. A message row outlives its author's leave, kick or
ban, and a quote of it would otherwise hand them the new message's text.
A muted recipient gets no item and no `ActivityItemCreated`: an item
there would never be listed as new or read, and an unread item is never
swept, so they would pile up. Someone an earlier step would have told
but for their mute is not told by a later one either: the steps skip
whoever an earlier one named, and each goes through the same filter.

**The writes are batched.** Every step goes through `writeActivity`,
which filters blockers, readers and mutes and writes every remaining
recipient's item in one query each, so a `@channel` costs the same
handful of queries in any size of space. The insert itself grows with the
recipients, and the channel's row is held for it: other sends and reads
in that channel wait for a large `@channel` to finish.

### One item per message

Every kind is **one activity item per message per recipient**, a direct
message's and a thread reply's as much as a mention's
(`CreateActivityItems`): five messages in a conversation are five `dm`
items for each other participant, and five replies in a thread are five
`thread_reply` items for each person in it. An item keeps its id, its
message and its time for as long as it exists, so an id a client or a
queued push holds stays good, and a later message never changes or
replaces an earlier one's item, read or unread. The unread items in a
place are its new messages, with no marker arithmetic.

**Grouping happens when the list is read, not when an item is written.**
Activity shows one card per conversation, one per thread, and one per
person per channel for mentions and replies, made from these rows by
the place each is in. Writing one row per place instead would have to
find and rewrite the place's row on every message, and a reply in a
thread that names someone is a `mention` item, not a `thread_reply`,
which a row per thread would miss and grouping by the message's thread
does not.

**`ListActivityCards` does the grouping**, one query per tab
(`activity_cards.sql`). An item's card is its place:

- When its message is in a thread, the thread: a `thread` card, for a
  `mention`, `reply` or `thread_reply` item, in a space or a direct
  message alike. A `dm` item is never a thread's: it is written only
  for someone outside the thread, about a reply also sent to the
  conversation, which to them is a message of the conversation's, so it
  is on the conversation's card. A `mention` or
  `reply` item among its unread ones sets the card's `at_you`, and in a
  direct message any unread item does, since everything there is
  addressed to the reader. `first_unread_message_id` is the oldest unread
  reply, by message id, where the thread opens.
- Else in a direct message, the conversation: a `dm` card for its
  timeline, a mention there and every `dm` item included.
- Else the channel and the person who wrote: a `mentions` card, with
  unread and read items on separate cards, so a new mention from someone
  never revives their read one.

For you lists the `dm` and `mentions` cards, Threads the `thread` cards.
A tab is every unread card (up to 1,000, a guard on the response), then
the newest 50 read ones from the last 7 days, newest first in each
half. A card carries at most its 5 newest items, unread ones while it
holds any and read ones after, with `new_count` (its unread items) and
`item_count` (those and its read items from the 7 days) for what was
left off. Left out of the cards and the badges alike: items from a
channel the person can no longer read, items from a channel, space or
thread they have since muted, and `report` and `user_report` items,
which have no message.

**The badges are three flags, not counts**, on `ListActivityCards` and
`MarkActivityRead` (`ActivityAlerts`), for both tabs whichever was asked
for and true past the 1,000-card guard: `for_you_alert`, an unread For
you card; `threads_unread`, an unread thread card; and `threads_alert`,
an unread mention or reply inside a thread, or any unread item in a
direct message's thread, which is the difference between a thread that
moved and one that asks for the person.

**The Reactions tab keeps no read state.** Reactions write no activity
items ([Edits, deletions, reactions,
replies](#edits-deletions-reactions-replies)), so `ListReactionCards`
(`reaction_cards.sql`) reads `message_reactions` as they stand: the
caller's messages that someone else reacted to in the last 30 days, at
most 50, the newest reaction first, one card per message. A card holds
every reaction on its message by others, old ones too, one entry per
emoji, the most-used first (ties: the most recently added); its three
newest reactors; and how many people reacted. The caller's own
reactions never count. Left out, as on the other tabs: a channel the
caller can no longer read and a channel, space or thread they muted.
Someone the caller blocked is left out as Activity leaves them out:
their reactions count for nothing (no card, reactor or entry of
theirs), and a direct message they are in, hidden from the caller's
list, has no cards. Unblocking brings them back, since nothing was
deleted. A deleted message has no reactions left to list. Nothing on
it moves a badge, a marker or push.

**Mark all read** takes a tab, and on For you a section (direct
messages, or mentions and replies). Like every read, only the app may
ask ([Reads and unreads](#reads-and-unreads)). `MarkActivityRead` with `all` reads
that tab's or section's unread items, and with no tab everything,
reports included. A space's channels keep their read markers, so a
channel stays bold, but its red count goes with the mentions and
replies read ([Alert counts](#alert-counts)).

**A read stops where the list did.** `up_to_item_id` names the newest
item the client's list held, and a read of everything, a tab, a section
or cards then reads only the unread items at or before it. Item ids are
UUIDv7, so the bound is the time an item's id was made, inside its
send's transaction, not when it was saved: a mention made after the
cutoff stays unread and the badges still show it, but one made just
before it and saved after the list was read, a send's length later at
most, is read with the rest. A read by `ids`
is exact already and ignores it. It is optional for now, and without it
a read takes whatever is unread when the request arrives; a value that
is not an id is refused.

The mobile app's Activity screen sends it on every read but one by `ids` (a
tapped notification): Mark all read and a section's button name the
newest item the tab's list on screen holds, and a card read as it is
opened or swiped the newest that card holds; a list that holds no items
reads nothing. Mark all read and the sections' buttons show only over
the tab's current list, cards from a load that landed since the tab was
shown and since the app last came back from the background, never over
the spinner, the notice that the server couldn't be reached, or the
copy held from before while the tab loads again; they go as the app
goes to the background, whose closed socket owes a load, and come back
when that load lands after the return (`mobile/src/activity/feed.ts`
`showsCurrentList`). A swipe on a
conversation's or a thread's card moves its marker rather than reading
items, up to the newest message among the card's items
(`MarkChannelRead`'s `message_id`, `MarkThreadRead`'s `reply_id`), so
what came after the card was drawn stays unread.

Neither tab's read takes the other's items as such: Mark all read on
For you reads no thread's card, and on Threads no conversation's
timeline. But a For you read moves each conversation's marker, and that
marker reads what it passes, as every move of it does: an item on a
thread's card about a reply also sent to the conversation, with the
thread's marker carried across the replies the timeline showed (below).
So five unread in a conversation's timeline (`dm` items) and three in
one of its threads kept there (`thread_reply`, `mention` or `reply`
items) show 8 on Messages; Mark all read on For you leaves 3, fewer
when some of those replies were also sent to the conversation, and on
Threads none. A `dm` item about a reply also sent to a group,
written for a member outside the thread, is the conversation's, on For
you.

**In a conversation the markers follow the read; in a space they never
move.** A space's channel and thread markers say what is bold and
what the thread line counts, so a read in Activity leaves them. A
conversation's count is its items ([Alert counts](#alert-counts)), and
its markers say only where it opens and where its New line sits, so a
read in Activity moves them to what it read. Reading the direct
messages (everything, For you, or its Direct messages section) moves
the conversations' markers; reading the Threads tab moves the markers
of the conversations' threads. A read of everything, with no tab,
moves only the conversations' markers. In one transaction,
holding the conversations' channel rows in id order against their
other writers and readers (`LockChannelNoKey`, `seq.go`), so a send or
a `MarkChannelRead` there waits for it, each conversation with an
unread item Activity lists moves its marker to the newest message of its timeline whose item the request
read. A moved marker reads what it passed, as every move of a
conversation's marker does (`readBehindChannelMarker`, in the same
transaction, [below](#reads-and-unreads)), so a For you read can also
read an item on a thread's card about a reply also sent to the
conversation, and move that thread's marker across it: the reader was
shown it in the timeline. Those items' ids come back in `read_ids`. No
newest message is looked up, so a message that arrives after the
request stays unread, and with `up_to_item_id` so does one whose item
came after the client's list: the marker follows the items read. A
marker never moves back, a muted conversation keeps its marker, a
reply from a muted thread moves none, and the moved markers go out as
`ChannelRead`, and `ThreadRead` for each thread that moved with one, on
the person's topic after the commit.

Reading Threads moves each thread's marker in a conversation the same
way, holding the same rows first: to the newest reply whose item on
the thread's card (any kind but `dm`) the request read
(`ConversationThreadReadTargets`), so with `up_to_item_id` it aims at
the cutoff's reply, and never back. It moves it with the step every
move of a thread's marker takes (`markThreadRead`): on across the
replies the timeline already showed (`ContinueShownThreadRead`), so the
thread line does not count a reply the conversation's marker passed,
then reading what the marker passed (`MarkThreadActivityRead`), and it
goes out as `ThreadRead`. A muted conversation or thread keeps its
marker. A thread's marker and its items are what a `MarkThreadRead`
writes too, after the channel's row it shares; holding that row first
is what keeps the two from deadlocking, though Mark all read takes the
items before the marker.

**A card is read by its key.** A card carries five items, so reading
it by their ids would leave the rest: `MarkActivityRead` with
`card_keys` reads every unread item on the cards named (`dm:<channel>`,
the conversation's timeline alone; `thread:<root>`, in a space or a
conversation; `mentions:<channel>:<actor>:unread`), alongside any
`ids`, up to `up_to_item_id` when it is given. A key that names none of
the caller's cards reads nothing. A `thread:<root>` key in a
conversation moves that thread's marker as reading Threads does, after
taking the conversation's row; the other keys, a `dm:<channel>`
included, move no marker, and neither does a read by `ids`.

**`ActivityRead` tells the person's other tabs and devices.** A
`MarkActivityRead` that was asked to read something (by id, by card, or
all) publishes it on the caller's personal topic with the three flags
as they now stand, and clients fetch Activity again. A call that only
asks for the flags publishes nothing, and a read marker that reads
activity says so with its own `ChannelRead` or `ThreadRead`.

The cost is more rows: a conversation's message makes one per other
participant and a thread's reply one per person in it. Nothing is
written for a muted recipient, read items are swept
([Retention](#retention)), and an item a marker has passed is read.

The event goes out for every item, so a desktop banner fires per message
unless that conversation is on screen and focused, and a push is queued
per message, which the device shows as one notification per conversation
or thread; a delivery whose item has a newer unread one for the same
place sends nothing ([push-payload.md](push-payload.md)). That split is
intentional: the *list* is the places needing attention, while a
*banner* is a real-time interruption, and collapsing the second would
lose messages a person was meant to see arrive.

### Retention

Read activity items older than `STOOP_ACTIVITY_RETENTION` are removed by
the `sweep_activity` job, on the file sweep's interval
([runtime.md](runtime.md#background-work)). Unread ones are never swept.

## Reads and unreads

`channel_reads` holds one row per (user, channel): the newest message id
they have seen. It only moves forward.

**Only the app reads.** A read marker, a channel's or a thread's, moves
only for a sign-in session, and moving one always reads the activity it
passes. `MarkChannelRead`, `MarkThreadRead` and `MarkActivityRead`
refuse a token, a personal one or a bot's, whatever it holds ("marking
read needs the app, not a token"), and a post moves its author's
markers only when it comes from a session (`markChannelRead` and
`markThreadRead` in `internal/chat` check, for every kind of post). A
post through a personal token leaves its author's markers and items as
they were: the channel goes unread for them until they open it. In a
direct message it counts nothing on Messages, since nobody has an item
about their own message. A bot reads
nothing, so its markers never move. This is the one rule the badges
rest on: what is unread is what the person has not read in the app, and
a red count is their unread items ([Alert counts](#alert-counts)).

Because ids are UUIDv7 and therefore ordered, **"unread" is an id
comparison** — `channels.last_message_id > channel_reads.last_read_message_id`
— not a count and not a scan. The space rail's dot, the channel's bold, and
the "anything new?" query are all that one comparison. A quiet
[system message](#system-messages) is never the channel's last message
and is left out of `unread_count`, so it changes none of them. In a
direct message that comparison is all the marker drives: the New line
and where the conversation opens. Its count is items
([Alert counts](#alert-counts)).

`ChannelRead` is published to the reader's own `user:` topic so their other
devices stay in step. A post that moved its author's marker publishes
`ChannelRead` (and for a reply `ThreadRead`) there after it commits and
before its `MessageCreated` and `ThreadChanged`, so every device holds
the marker by the time the post lands and shows it read by the marker,
not by who wrote it. A token's post publishes neither.

**A read marker reads the activity it passes.** When a marker moves,
the same transaction marks read the person's activity items about
messages at or before the stored marker in that timeline:

| Kind | Channel marker clears it | Thread marker clears it |
| --- | --- | --- |
| `mention`, `reply`, `dm` | when its message is in the timeline (`in_channel`: top-level, or a reply also sent there) | when its message is a reply in the thread |
| `thread_reply` | in a space never; in a direct message when the reply is in the timeline | when the reply it points at is passed |

The channel's marker moves with `MarkChannelRead`, with Mark all read on
the direct messages ([Activity](#activity)), and with the author's own
post from the app: a message, a poll, a poll's close, an event, an
event's change or cancel (`MarkChannelActivityRead`); a thread's with
`MarkThreadRead`, the author's own reply, and in a direct message the
conversation's marker (below) (`MarkThreadActivityRead`). In a space a
`thread_reply` item is about a reply, read in its thread, so only the
thread's marker reads it, even when the reply was also sent to the
channel. An item of any other kind about a reply
kept in its thread waits for the thread's marker too: the timeline never
showed it. So opening a conversation, or sending there, leaves a
mention in one of its threads unread until the thread is read.

**In a direct message, seeing a reply in the timeline reads it.** There
the conversation's marker also reads a `thread_reply` about a reply
also sent to the conversation, and moves each thread's marker across
the replies it showed (`AdvanceShownThreadReads`, then
`MarkThreadActivityRead`, published as `ThreadRead`): to the newest
reply passed in the timeline, as long as every reply between the
thread's marker and it was shown there too. The thread's marker crosses
that leading run and stops before the first reply sent only to the
thread, so it never reads a reply nobody showed; past that reply the
items about shown replies are read and the line still counts them
until the thread is read. A tombstone and the reader's own reply do not
break the run, since the line's count leaves them out; a reply kept in
the thread by someone the reader has since blocked does, as the line
still counts it. Every move of a conversation's marker does this
(`readBehindChannelMarker`): opening it, the reader's own post, and
Mark all read. A run the conversation's marker passed while a reply
kept in the thread was unread is closed from the thread's side: when
the thread's marker moves in a conversation (`MarkThreadRead`, the
reader's own reply), it goes on across the run of shown replies after
it, up to the conversation's marker, by the same rule
(`ContinueShownThreadRead`). A space differs because a
`thread_reply` there is for someone who follows the thread among many
other readers of the channel, and is read in the thread; in a
conversation every reply is addressed to the reader, and the timeline
is where they saw it.

Every read takes its rows in one order: the channel's row, then
`channel_reads`, then `thread_reads`, then `activity_items`. A
conversation's read and a thread's read by the same person share the
channel's row and run at once, and both write a thread's marker and
its reply's item; in one order one waits for the other instead of
both failing on a deadlock.

The stored marker is the bound, not the request's target: the marker
only moves forward. A read and a message's posting take turns on the
channel's row (`ShareChannel`, `seq.go`), so a read either finds a
message's items and reads them, or comes first and leaves its marker
before the message. So a mention clears when its message is read,
however far down the feed it sits; `MarkActivityRead` remains for the
feed itself. Clients learn of it from the `ChannelRead` or `ThreadRead`
event, and refetch the feed when it holds an unread item there or the
server counts unread items past the cached page.

**A channel or thread is read only while its list is at the bottom,
following new messages.** The apps use the one signal the list already
uses to bring a new message into view, so the two cannot disagree: a
message the app did not bring into view is not marked read. At the
bottom, an arrival scrolls into view and is read. Scrolled up, with
every row loaded, it arrives off screen and stays unread (a space's
channel bold, a mention badged, a conversation's count up, its
Activity item unread) until the reader is
back at the bottom, by scrolling, the jump to the latest or their own
send; reaching the bottom reads everything up to the newest message,
with no tracking of which messages passed through the view. While newer
rows are not loaded (a view opened around an older message, or pruned
at its newest end) nothing is read. So a channel that opens at its New
messages line with a long run of unread below stays unread until the
reader reaches the bottom.

Each read names the newest thing its list draws, never "the newest that
exists", and the marker goes no further: the channel's timeline sends
`MarkChannelRead` with the newest row it draws that is not quiet, or
the channel's last message when every row after it is quiet and the
log holds them; an open thread sends `MarkThreadRead` with `reply_id`,
the newest reply it draws; Activity sends `up_to_item_id`, the newest
item of the cards being read as they are drawn. A channel record or a
root's summary that answered before the rows (a wake from sleep, a
reconnect) never decides it, so a mention that landed meanwhile stays
unread, and badged, until its row is drawn. A row by someone the reader
blocked counts as drawn: its placeholder holds its place. A deleted
reply is not drawn, and is not counted either.

On web the list's reading of its bottom (within 120px, held on the
view's status once the list has landed) is what decides whether an
arrival follows, whether the "Jump to latest" pill shows and counts it,
whether the realtime client shows it read as it lands, and whether
`useMarkChannelRead` and `useMarkThreadRead` send (`isFollowing`,
`web/src/core/unreads.ts`; [web.md](web.md#the-message-list)).

The mobile app keeps the same rule for what arrives after a screen
opens; opening still reads up to the newest row the screen draws,
wherever its list lands (its New messages line, a focused reply), which
is to change under STOOPMOBIL-167. Its lists are drawn upside down, so
the bottom is a scroll offset within 80 points of the newest edge, the
distance from which the list follows a new row and past which the jump
back shows (`AT_LATEST`, `mobile/src/screens/Channel/markable.ts`), by
the list's last scroll event and at it before any
(`mobile/src/screens/Channel/newestEdge.ts`). A newer page of history
landing at that edge (after a link to an old message) is not an
arrival: its rows are neither followed nor read until the reader has
left the edge and come back, or a message arrives after them
(`followArrival`). Its channel screen marks
the newest row `newestToRead` (`web/src/core/unreads.ts`) names while
the list follows: at that edge, and its range reaching the channel's
newest (`markable` over `isFollowing`); when to send is
`mobile/src/screens/Channel/readPass.ts`. Its thread screen sends
`MarkThreadRead` with `reply_id`, the newest reply it draws, again for
each newer one drawn, while it is on screen with the app open and its
list follows, and again, naming the same
reply, when the root's unread count is above nothing once more (a page
read on the server before the read landed after it); the count after a
read comes with the `ThreadRead` that follows
(`mobile/src/screens/Thread/threadReadDue.ts`). Both take the id from
`mobile/src/screens/Channel/markable.ts`, which is also how far a place
on screen clears its notifications, so nothing is marked or cleared
while the list is not following. So coming back to the app on a thread
whose socket closed meanwhile, or a read retried after a failure before
the catch-up lands, reads only what was on screen, and a mention among
the replies still to come stays unread. Its Activity screen sends
`up_to_item_id` ([Activity](#activity)).

### Alert counts

The badge on a channel row, and the one on a space pill, show
`Channel.alert_count` and `Space.alert_count`: **the reader's unread
`mention` and `reply` activity items**, what is addressed to them and
not yet dealt with, counted by `CountAlerts`
(`internal/db/queries/chat/alerts.sql`) whenever a channel list or a
space list is answered. An item counts when every one of these holds:

- it is unread, and its kind is `mention` or `reply`: a `thread_reply`
  never counts;
- it is in a channel of a space, text or voice, that the reader can
  read (`channel_readers`): a voice room's chat badges exactly like a
  text channel, except while the room is hidden because voice is off for
  the instance or the space ([voice.md](voice.md#turning-voice-off)),
  when it counts nothing, as it lights no dot; a direct message counts
  nothing here;
- they have not muted the channel, its space, or, for a reply in a
  thread, the thread.

What makes an item is [Activity](#activity)'s rules: one per message per
person, written for a mention (a `message_mentions` row, which is how
`@channel` and `@here` reach people, and names the author only on a
delivered [reminder](#reminders) that mentions them, `kind = 9`, and
the start line of an [event](#events) they planned and are going to,
`kind = 11`) or a reply to a message of theirs, never for an author
they have blocked. Blocking deletes the items the blocked person
caused, and deleting a message deletes its items, a placeholder root
with a living thread included. So an unmute brings back only what was
written before the mute and is still unread, and an unblock brings back
nothing.

Items are the one source: reading the place in the app moves the marker
past the message, which reads the item ([Reads and
unreads](#reads-and-unreads): only the app moves a marker, and moving
one always reads what it passes), and reading it in Activity, by id, by
card or with Mark all read, reads it there. A post through the person's
own token reads nothing, so a mention waiting for them stays red until
they open the place or read it in Activity. Every device follows: the
web fetches the lists again on `ChannelRead`, `ThreadRead` and
`ActivityRead`, and the mobile app's badges reload on them and on
`ActivityItemCreated`, the conversations' list on those too, a
conversation's own, and on a thread of one muted (`touchesAlerts`,
`touchesConversations`).

A direct message's `alert_count` is always 0. Every message there is
addressed to the reader, so its number is `unread_count`, and in a
conversation that is the reader's unread activity items in it, about
its timeline and its threads alike (`ListDMChannelsByUser`): a reply
kept in a thread counts for whoever it told, the other person in a
pair, the thread's people and whoever it names in a group. The same
rules as Activity's apply: nothing while the conversation is muted,
nothing from a thread of it that is muted, and nothing from a
conversation holding someone the reader blocked, which is not listed.
The Messages badge sums it; the app icon (`WaitingTotal`) and the
desktop shell's dock badge count one per open conversation with any. A space's count
is the sum of its channels'. Both are the caller's own, like
`unread_count` and `muted`, and never set on broadcast events. In a
space, bold, the white dots, `unread_count` and `has_unread` stay on
the read markers; in a conversation the marker drives only the New
line and where it opens.

Counting items rather than messages past the marker has consequences,
all intended. A person's own post, through a token or the MCP tools as
from the app, never counts for them, and their notes count only the
reminders delivered there. Unmuting brings back nothing that arrived
during the mute, since nothing was written. A reply in a muted thread
also sent to the conversation does not count, nor does a deleted
message kept as its thread's placeholder, whose items went with it.

Both counts read the person's unread items
(`activity_items_user_unread_idx`), so their cost follows what is
waiting for them, not the length of any channel. A space channel's
`unread_count` in `ListChannelsBySpace` is the marker's and is kept
apart from them on purpose.

### Mutes

`SetChannelMuted` works on any channel the user can read, DMs included.
`SetSpaceMuted` works on any space the user belongs to and silences every
channel in it: a channel is *effectively muted* when it has its own mute
or its space is muted, and with two states a channel cannot be louder
than its space. Both are preferences, so membership or read access is the
only gate. A mute owns every attention surface, the activity feed
included: no item is written for a message in a place its recipient has
muted ([Activity](#activity)). `SetThreadMuted` is the third mute, on a
thread ([Threads](#threads)).

| Surface | Unmuted | Muted |
| --- | --- | --- |
| Desktop banner for a mention, reply or DM there | fires | silent |
| Channel name bold when unread | yes | no |
| Text channel's row in the sidebar (its own mute) | shown | left out |
| Alert count badge on the channel row (`alert_count`) | yes | no |
| Space pill unread dot | yes | no |
| Space pill alert count badge (`alert_count`) | yes | no |
| DMs pill dot and badge (for a muted DM) | yes | no |
| Activity item written (channel, space or thread mute) | yes | no |
| Activity pill count | counts it | nothing to count |
| Space header's mute button (space mute) | plain bell | red crossed-out bell |
| Mark-read on open, jump from the feed | works | works |

Mute means "don't tell me about the room": a mention there is still in
the room when the person opens it, but it raises no activity item, and
none appears for it on unmuting. An item written before the mute stays,
but Activity does not list it while the mute holds.

The controls sit where the thing is — the channel row's menu, the mute
button in the space's sidebar header — and Profile → Muted lists every mute with an
Unmute beside it, so a room silenced months ago is still findable.
Profile → Notifications holds the desktop banner permission; the activity
page is only the feed. Inside a muted space the channel menu's mute item reads
"Muted by space" and is disabled, and the space name carries a red muted
bell, so the dimmed rows explain themselves.

A text channel the person muted themselves leaves the sidebar, so muting
is also how a long channel list gets shorter. While they have any in a
space, a "Muted channels" bar sits on top of the members list and opens
the list in the side panel (`components/MutedChannels`), where a name
opens the channel and Unmute puts its row back. The channel being read
has a row, dimmed and last in the list so no other row moves, until the
reader goes elsewhere. A muted space hides nothing: only a channel's own
mute does (`sidebarTextChannels` in `mutes.ts`). A thread from a muted
channel shows its own mute button as muted and disabled, with a tooltip
saying the channel is why. Muting or unmuting a text channel is
announced to screen readers, since the row's move is only visible. Voice channels and conversations stay
listed, dimmed, a voice room's row with the muted bell.

Two neighbouring mechanisms are not mutes. **Do not disturb** is a
choice on the account that holds every banner, on every device, on top of mutes
([realtime.md](realtime.md)): it is about the person, mutes are about
rooms. **Blocks** are unrelated: a blocked person raises no activity at
all, filtered at delivery before any of this.

Which half derives where. `Channel.muted` and `Space.muted` each carry
the caller's own row and nothing derived, and neither is set on broadcast
events; the client combines them, including the space-over-channel rule,
in `web/src/api/mutes.ts` ([web.md](web.md#the-api-layer)) for the
surfaces that are about a room — the bold name, the row's dot, the space
pill. `has_unread` is the server's contribution there: it skips muted
channels and does not know about space mutes. The badges are the server's
alone: `Channel.alert_count` and `Space.alert_count` already apply all
three mutes ([Alert counts](#alert-counts)).

The surfaces that are about a single event do not derive at all.
The server applies the mute when it writes: no item, and so no
`ActivityItemCreated`, for a recipient who has muted where the message
is, so a banner or a push never has to work a mute out. That closes a
gap the client cannot: a space's channel list only loads when the space
is opened, so a fresh tab cannot see a channel mute in a space it has
never visited. `ActivityItem.muted` is the recipient's effective mute
for where an item happened, stamped from the mute tables. Nothing is
written for a muted recipient, so it is never true on an
`ActivityItemCreated`, and `ListActivityCards` leaves muted places out,
so it is never true on a card's item either. It is true only for an
item whose place was muted after it arrived, where the item is still
read one at a time: in `ListActivity`, and when push asks again before
each attempt (`GetPendingActivityItem`). Clients fetch Activity again
when a mute changes, since a card appears or goes with it.

`ChannelMuted` and `SpaceMuted` go to the personal topic, like the read
marker, so the setting follows the person across devices.

Two states, muted or not, is a deliberate floor. What the two mute
tables leave room for, none of it started:

- **Levels.** A `level` column with a default on both tables — all,
  mentions, muted — lets a channel row override its space in either
  direction, the one thing the two-state model rules out. The derivation
  stays in `mutes.ts` and the item stamp.
- **Push.** The server already applies the effective mute to every
  item; the tables hold what a push sender needs.
- **Suppressing `@channel` separately** is a candidate level, not a new
  table.

## History

`ListMessages` pages three ways, mutually exclusive, with a default page of
50 and a maximum of 100:

| Parameter | Meaning | `has_older` / `has_newer` |
| --------- | ------- | ------------------------- |
| *(none)* | The newest page. | `len == limit` / `false` |
| `before_id` | The page older than this message. | `len == limit` / `true` |
| `after_id` | The page newer than this message, oldest-first internally then reversed. | `true` / `len == limit` |
| `around_id` | A page centred on one message: `limit/2` older, the rest newer including the target. | measured per half |

`around_id` exists so that reply quotes, activity rows and `?m=<id>` links
open at the right place **in one round trip**, rather than fetching the
newest page and then paging backwards until the message appears.

Combining parameters is an `InvalidArgument`, and `around_id` on a message
in another channel is a `NotFound` — the same answer as a message that
doesn't exist, so an id can't be probed for existence.

`channel_seq` on the response is the channel's `seq`, read before the page
query, so anything that commits after it has a higher seq and reaches the
client as a change; each row carries the `seq` it was last stamped with
([data.md](data.md#chat), [channel-log.md](channel-log.md)).

### Catching up: `ListChanges`

`ListChanges(channel_id, since_seq, limit)` is the channel log from a
position: every row of the channel with a `seq` above `since_seq`, in
`seq` order, a default page of 100 and a maximum of 200, under the same
gate as `ListMessages` (`internal/chat/changes.go`). It is the one read
that applies no shown filter (`ListMessageChanges` in
`queries/chat/messages.sql`): a tombstone comes back as a `Message` with
`deleted` set, no content and nothing attached, exactly as a placeholder
does, and a thread reply comes back with `in_channel` false and its
`thread_root_id`. A row is in the log once, at its latest position, so a
message sent and then edited is one row with the edit's seq. The response
carries `channel_seq`, read with the channel row before the rows query,
and `has_more`, true when the page was full. `channel_seq` becomes the
client's position only once `has_more` is false: a full page says nothing
about what lies between its last row and the counter, so while `has_more`
is true the client asks again from the last row's seq and its position
does not move.

The client rule is one comparison: a held row is replaced by one that
arrives with a higher seq. A live event whose seq is exactly the next is
applied; any other gap, and every reconnect, is one `ListChanges` from the
seq held, repeated while `has_more`.

**The retention floor.** Both `ListMessages` and `ListChanges` answer
with `retention_floor_id`: the message id below which the sweep removes
top-level messages, computed as the sweep computes its cutoff
(`retentionFloor`, shared with `SweepMessages` so the two can never
disagree), empty when retention is off. The sweep keeps a pinned root and
its thread, so the client's rule follows it: on any load, drop a held row
whose id is below the floor unless it is pinned (`Message.pinned` is on
the row), and drop a reply whose root's id is below the floor unless the
root is pinned (the root row carries the flag). That is how the sweep's
hard deletes, which publish nothing and leave no tombstone, reach a
client that holds the rows. The floor is advisory: a setting that cannot be read is logged and the answer
carries none, and the next successful answer carries it.

The client's side of this — one log per channel merged by seq, views as
ranges over it, the liveness rule and the 2,000-row cap — is in
[realtime.md](realtime.md#the-channel-log-on-the-client).

## Message retention

`message_retention_days` is an instance setting (0 = forever), read
through chat's `InstancePolicy`. `internal/chat/retention_sweep.go` runs
hourly and deletes messages older than the period, pinned ones excepted,
DMs included. The card of an [event](#events) that is not over is
excepted too, until it is. A thread goes by its root's age: an expired root takes
every reply under it, however recent, since half a thread makes no sense
on its own, and nothing is kept past the period. A pinned root keeps its
thread. Replies are never swept on their own age. Message ids are UUIDv7, so "older than" is a primary-key
range below the smallest id for the cutoff instant (`cutoffID`), with no
extra index.

Each batch of 1000 lists the attachment files of the messages and their
replies, then takes the channels touched one at a time, in id order: one
transaction per channel that locks the channel row first (the rule every
message write follows, [data.md](data.md#chat)), hard-deletes the
batch's roots there and the replies under them — tombstones included,
since a deleted row past the cutoff is just a row — and recomputes
`last_message_id`. The files go through the port once the
batch is done. Foreign keys do the rest: a reply's
`reply_to_message_id` and a system message's `reference_message_id` go
`NULL`, and the thread summary, mutes and read markers cascade. A
[report](#report-retention) of a swept message keeps its case and has
its copy of the text and file names emptied in the same transaction. Read markers have no foreign key and compare by
id, so unread counts stay right with the marker's message gone.

No events are published. A swept message is old enough to be off almost
every screen, and it is gone on the next load. The history head says
"messages older than N days are deleted" when the setting is on, since
the status carrying it is public.

## Search

`SearchMessages` finds messages by their words within one space the
caller belongs to, newest first, 25 per page (max 50) with a `before_id`
cursor. What the code does:

- **Storage.** `messages.search` is a stored generated column,
  `to_tsvector('simple', content)`, with a GIN index (migration 00029).
  Postgres maintains it on every insert and update; a delete blanks the
  content, and the query skips tombstones besides, so nothing stale is
  found. `simple` means whole lowercased words, no
  stemming, in any language. The column is for this query's `WHERE`
  and nothing reads it back: it runs larger than the content it indexes.
  A message reaches a client through the `message_with_reply` view
  (migration 00051), which is every other column plus the reply quote,
  so listing, search, pins and resent messages share one generated row
  type. A new `messages` column goes in the view and in the few queries
  that read `messages` directly. Only what someone wrote is searched,
  a message (`kind = 0`), a [poll](#polls) by its question
  (`kind = 7`), a delivered [reminder](#reminders) by its text
  (`kind = 9`) and an [event](#events)'s card by its title
  (`kind = 10`): any other [system message](#system-messages) has no
  text, and a query of nothing but negations matches exactly that.
- **Parsing** (`search_query.go`). `from:@handle`, `in:#channel`,
  `before:YYYY-MM-DD` and `after:YYYY-MM-DD` come out as filters
  (quoted values allowed, `in:"front steps"`); the rest is websearch
  syntax — words, `"phrases"`, `-excluded`, `OR`. The last bare word of
  three or more characters becomes a prefix match, so `restart` finds
  `restarted`. A query with no words left is `InvalidArgument`; a
  channel or handle that is not in the space is `NotFound`. `in:`
  matches a name case-folded, preferring an exact match and then the
  first by position, which covers names from before the naming rule.
- **The query** (`queries/chat/search.sql`) filters by the space's
  channels first, then the text match, then the date and cursor bounds,
  and stops after the page. No ranking: recency is the order. Rows come
  from the view, joined back to `messages` for the vector, and hydrate
  through the same path as history.
- **Guards.** Per-user rate limit (`STOOP_SEARCH_RATE_LIMIT`, 30 a minute,
  `ResourceExhausted` with `Retry-After`) and a 2 s statement timeout
  in a read-only transaction (`DeadlineExceeded`). The client words both.

## Pins

A channel keeps up to 50 messages, most recently pinned first. What
the code does:

- **Storage.** `channel_pins` (migration 00030) is `message_id` (the key),
  `channel_id`, `pinned_by` and `pinned_at`. Cascades do the cleanup:
  deleting the message, the channel or the pinner's account drops the pin,
  so there is no sweep and no dangling row.
- **Permission.** `SetMessagePinned` needs `manage_channels` in the
  channel's space; every member reads `ListPinnedMessages`. Setting the
  state a message already has is a no-op and broadcasts nothing.
  Direct messages have no pins yet (`InvalidArgument`).
- **The cap.** 50 per channel, which is what makes the list one query with
  no paging. The count and the insert are one statement
  (`queries/chat/pins.sql`), so a pin cannot act on a stale count; at the
  cap a pin is `FailedPrecondition` rather than evicting the oldest.
  Concurrent pins into a nearly-full channel can overshoot by a row or
  two under `READ COMMITTED`; nothing downstream cares, and an unpin
  corrects it.
- **Reading.** `ListChannelPins` reads the same view as
  `ListMessagesBefore` and hydrates through the same path;
  `PinnedMessageIDs` stamps `Message.pinned` on each page of history, so
  the timeline marks a kept message without a join.
- **Realtime.** `MessagePinned` carries the change — ids, the flag, who
  and when — not the list, which can be fifty full messages. Clients mark
  the message and refetch the list only if they are showing it.
- **In the timeline.** A pin also records a system row, "pinned a
  message", that goes to the message ([System messages](#system-messages)
  → Pins). Unpinning records nothing: the row says something was pinned,
  not what is pinned now. Deleting the message removes its rows.

## Announcement channels

A text channel's `post_policy` is `everyone` (the default) or `admins`,
which the UI calls an announcement channel. There, only the space's
admins and owner (instance admins inherit admin) post, and bots whose
credential carries `messages.post_announcements` beside
`messages.post`; everyone else reads, reacts, and deletes their own
messages.
Changed with `UpdateChannel` under `manage_channels`, and carried to
clients by the ordinary `ChannelUpdated`.

A channel can also start as one: `CreateChannelRequest.post_policy`,
under the same `manage_channels` that creating needs, written in the
insert, so there is no moment in which everyone can post. Left out, it
is `everyone`, and naming `everyone` is the same as leaving it out, for
a voice channel too. The `ChannelCreated` event (and the `channel.created`
webhook made from it) carries the policy, and nothing is recorded in the
channel: a `post_policy_changed` row says the mode was switched, and
here nothing was.

A private channel can't be an announcement channel: `UpdateChannel` and
`CreateChannel` refuse `admins` for one (`postPolicyFor`), and the app
doesn't offer it. In the New channel dialog either switch, once on,
disables the other and says why.

`requirePostPolicy` checks a person's role, not their credential: the
credential was already checked for `messages.post`, so an admin's token
that grants only that still posts. For a bot it checks the credential
for `messages.post_announcements` in that channel, and refuses with
"this token isn't allowed to post in announcement channels"
([permissions.md](permissions.md#actions-asked-of-bots-alone)). It
guards `SendMessage` (replies included), `EditMessage`, `CreatePoll`,
`CreateEvent` and `UpdateEvent`, `CreateReminder` and a reminder's
delivery ([Reminders](#reminders)), and the upload handler through
`ChannelSpaceToPostIn`, so a file that could never be sent isn't stored.
Every other path that puts a row in a channel holds a bot, and only a
bot, to the same grant and to `messages.post` beside it
(`requireBotPostPolicy`): `ClosePoll` and `CancelEvent` (a person closes
or cancels their own there as before), `SetMessagePinned` when it pins,
and `UpdateChannel` when it renames, changes the topic or changes the
policy of a channel that is, or is being made, an announcement channel.
`UpdateChannel` decides that under the channel's lock, on the values it
is about to write, so an edit that lands first cannot turn a bot's
change that recorded nothing into one that records a row; `ClosePoll`,
`CancelEvent` and a pin ask again under their lock, on the policy as it
reads then (`requireBotPostPolicyHeld`), so a channel made an
announcement channel while a bot's request waited is judged as one.
The posting paths (`SendMessage`, `EditMessage`, `CreatePoll`,
`CreateEvent`, `UpdateEvent`, `CreateReminder`, uploads) check before
their transaction, for people and bots alike: a request in flight when
the policy changes was allowed when it was made. An event's start line, posted
later with no caller, asks the bot's recorded token ([Events](#events)).
Nothing else a caller does writes a row into a channel that can be an
announcement channel, but for the welcome an invite join records
([System messages](#system-messages) → Welcomes), which is the
server's and goes in whatever the policy: the people rows of a private
channel are in private channels, which never are, and a delete or a
dismissed preview writes no new row.
It stays out of `writableChannel` because reactions go through that too.

Voice channels and DMs are always `everyone`.

## System messages

A system message is a row in `messages` that records something that
happened in its channel: members added to a private channel, a member
gone from one, the channel renamed, its topic changed, a message pinned,
announcement mode switched. It is a message row so that paging, the
channel log, live delivery and retention carry it with no second stream
to merge. `UpdateChannel` records the three channel changes, a private
channel's membership calls record who was added and who left, every way
of leaving a space records "left" in its private channels, `pin`
records a pin, and joining a space through an invite records a welcome
in its landing channel. A [poll](#polls), its closing row, a delivered
[reminder](#reminders) and an [event](#events)'s card and the two lines
about it are system messages too, and the kinds that differ from the
rest: they carry words someone wrote and they are not quiet.

| Kind | Name | Records | `quiet` | `pinnable` | `authorDeletes` | `content` |
| ---- | ---- | ------- | ------- | ---------- | --------------- | --------- |
| 1 | `members_added` | people added to a private channel | yes | no | no | empty |
| 2 | `member_left` | someone gone from a private channel | yes | no | no | empty |
| 3 | `channel_renamed` | the channel's old and new name | yes | no | no | empty |
| 4 | `topic_changed` | the new topic | yes | no | no | empty |
| 5 | `message_pinned` | a pin, the message in `reference_message_id` | yes | no | no | empty |
| 6 | `post_policy_changed` | announcement mode on or off | yes | no | no | empty |
| 7 | `poll` | a [poll](#polls) | no | yes | yes | the question |
| 8 | `poll_closed` | a poll's close and its outcome | no | no | no | the question |
| 9 | `reminder` | a [reminder](#reminders) whose time came | no | no | yes | the text |
| 10 | `scheduled_event` | an [event](#events)'s card | no | yes | yes | the title |
| 11 | `event_started` | an event reaching its start | no | no | no | the title |
| 12 | `event_changed` | an event moved, its place changed, or cancelled | no | no | no | the title |
| 13 | `member_welcomed` | someone joined the space through an invite | yes | no | no | empty |

- **The row.** `kind` is 0 for a message someone wrote and the kind's
  number otherwise; `data` is the kind's own values as JSON (user ids,
  old and new names, the topic), `'{}'` for a kind that carries nothing
  and `NULL` only on kind 0. `author_id` is who did it, or who left.
  `content` is empty, except on a poll and its closing row, which keep
  the question there, on a reminder, which keeps its text there and
  nothing in `data`, and on an event's card and its lines, which keep
  the title there (the card with nothing in `data`: the rest is in
  `scheduled_events`); `reply_to_message_id` is null and the row is
  top-level. `reference_message_id` is the message the row is about (the
  pinned one), `ON DELETE SET NULL`. Two checks hold the columns
  together ([data.md](data.md#chat)).
- **Quiet.** `quiet` says the row marks nothing unread. It is written
  once at insert, from the kind, and stored so that SQL and both clients
  filter on it without knowing the list of kinds; a row keeps the
  behaviour it was written with. The seven kinds that record housekeeping
  are quiet; the two [poll](#polls) kinds, a
  [reminder](#reminders) and the three [event](#events) kinds are not,
  and count as a message does. A quiet row is
  left out of `unread_count` (`ListChannelsBySpace`; in a conversation
  it writes no item, which is what `ListDMChannelsByUser` counts) and
  never becomes `channels.last_message_id`
  (`recordEvent` does not set it, `RecomputeChannelLastMessage` skips
  it), which is what the space's `has_unread` and a conversation's
  preview read. So `MarkChannelRead` with no id lands on the last
  message, below any quiet rows after it, and that is everything read.
  A server rolled back past this change knows none of it and can point
  a channel's last message at a quiet row; back on this version the
  space then shows unread beside a count of zero until someone posts
  there or marks the channel read.
  Alert counts, activity and push need nothing: they come from mentions,
  replies and activity items, and a quiet row has none.
- **Writing one** (`internal/chat/system_messages.go`). The registry
  `systemKinds` lists each kind's number, whether it is quiet, and
  whether it can be pinned (a poll and an event's card) and deleted by
  its author (those two and a reminder);
  each kind has an event type whose JSON is the row's `data`, and which
  says what goes in `content` (nothing, but for the poll kinds and a
  reminder).
  `recordEvent(ctx, qtx, channel, actorID, event)` runs inside the
  transaction of the action it records, so the two succeed or fail
  together: it takes the channel's next seq, inserts the row, sets the
  channel's last message only when the row is not quiet, and returns the
  row. The caller takes the channel row before any other row it writes
  (`LockChannel`, `LockChannelNoKey` on the membership paths, or a
  `NextChannelSeq` that is the transaction's first statement, as `pin`
  does; the rule in `seq.go`, whose one exception is a departure from
  the space taking the person's membership row first) and publishes
  `MessageCreated` after its commit, in seq order with anything else it
  publishes. The
  message it publishes is `loadMessage` of the row, which is the row as
  `ListMessages` returns it; `toProtoMessage` alone fills neither the
  event nor the reference.
  `recordEvent` marks nothing read, records no activity, writes no
  mentions, and is not subject to the channel's post policy; a caller
  whose row is not quiet does those itself (`CreatePoll`, `ClosePoll`,
  `deliverReminder`). The row's two mention flags are the event's to
  say (`everyone`), and only a reminder sets them.
  It refuses an event with nothing in it to store: a pin with no
  message, a message that is not shown in the same channel, a member
  that is not a user id, a closing row about anything but a closed poll
  (the event's `checkAbout`).
  The view joins a reference only within the row's own channel besides.
  A pin's message id lives in `reference_message_id` and not in `data`,
  so a pin event decoded from a row does not carry it.
- **On the wire.** `Message.event` is a `SystemEvent`, a `oneof` with a
  case per kind; `Message.quiet` is the flag; `Message.reference` is a
  `ReplyRef`, the type a reply's quote uses. The server sends no wording
  for the row: every word a client draws in it is the client's, built
  from `event` (a poll's question and options are in its event as they
  were typed). The one-line previews of a poll and its closing row are
  the exception, worded on the server ([Polls](#polls) → Previews).
  People in an event are
  stored as ids and sent as `MessageAuthor`, resolved when the row is
  read like any author, so a renamed or deleted account shows as it is
  now. The reference's excerpt reads mentions as current handles and
  falls back to the first attachment's name (a clip's kind and length),
  as a quote does, and reads
  "Poll: " and the question when the message is a poll (the view's
  `reference_kind` says so); a row
  whose message is deleted is sent its id alone (the pin rows go with
  the message, so only a row from before that is), and once the
  retention sweep has removed it there is no reference (the foreign key
  clears the column, with no new seq). A kind the server does not know,
  written by a newer one before a rollback, is sent as an event with no
  case set.
- **Readers.** History, `ListChanges`, pins and resent messages carry
  the new columns through the `message_with_reply` view. Search matches
  only kind 0, a poll (kind 7, by its question), a reminder (kind 9,
  by its text) and an event's card (kind 10, by its title): any other
  system row
  has no text, but a query of nothing but negations matches a row with
  no text. The retention sweep takes system
  rows with the messages around them. No code may assume a system row's
  `content` is empty: a server rolled back past this change lets the
  author edit one.
- **What a system row refuses.** Everything that assumes a person wrote
  the message: editing it, reacting to it, starting or replying in a
  thread under it (`threadRootFor`), quoting or replying to it
  (`checkQuote`, one path for both), muting or reading its thread
  (`readableRoot`), `DeleteThread` and `DismissLinkPreview`.
  Each asks `refuseSystemRow`, which tests `kind <> 0` rather than a list
  of kinds, so a new kind is refused all of them with nothing to add. The
  answer is `FailedPrecondition`, as for a placeholder. Pinning one is
  refused the same way unless the registry marks its kind `pinnable`
  (`refuseUnpinnable`), which only a poll is.
- **Deleting one** is moderation alone, unless the registry marks its
  kind `authorDeletes`, which a poll and a reminder are: that row is
  deleted as a message is, by its author or a moderator. For every other kind
  `messages.moderate` covers it,
  as it covers other people's messages, and inside a private channel
  only for someone in it, as for any message. Being the row's author
  grants nothing: without `messages.moderate` nobody deletes the record
  of their own action, and with it anyone deletes any row, one they
  caused included. A direct message has no moderator, so nobody deletes
  one there. The reason to delete one is usually the
  text it holds (a topic, a channel name), so the tombstone keeps the
  row's kind but not its event: `data` becomes `'{}'` and
  `reference_message_id` is cleared. Like any tombstone it is shown in no
  history afterwards, and `ListChanges` carries it as `deleted` with the
  kind's event empty.
- **Outgoing webhooks** never deliver a system row
  ([integrations.md](integrations.md#outgoing)).

- **Channel changes** (`UpdateChannel`, `channels.go`). One transaction
  locks the channel row, reads the values it holds, writes the update,
  and records a row for each value that actually changed, in the order
  name, topic, post policy: a rename (old and new name), a topic (the
  new one, `""` when cleared), announcement mode (the new
  `post_policy`). Saving a value the channel already has records
  nothing; a refused update (a name already taken) records nothing,
  since the rows go in its transaction. After the commit the channel's
  `channel_updated` goes out, then each row's `message_created` in seq
  order, to whoever may read the channel.
- **Membership** (`channel_members.go`, private channels only; a public
  channel holds everyone in the space, so nobody joins or leaves it).
  `addMembers`, behind `AddChannelMembers`, holds the channel row first, inserts the people, and
  records one "added" row by the caller naming only those it put in:
  someone already in is left out, and a call that puts nobody in
  records nothing. An admin outside the channel who adds only
  themself is the row's author and its one member, which reads
  "joined". After the commit each new member is sent the channel
  (`channel_created`) and the join, and only then does the row go to
  everyone in it, so a new member's client has the channel when the row
  arrives. `removeFromChannel`, behind `LeaveChannel` and
  `RemoveChannelMember`, holds the channel
  row before it deletes the member and their activity (a send by the
  same person takes the channel row and then marks their activity read,
  so the other order deadlocks), and records a "left" row whose author
  is the person who went. Both hold it `FOR NO KEY UPDATE`
  (`LockChannelNoKey`), as a departure from the space does: a message
  being posted there, alerts included, waits for the removal, while a
  foreign-key check on the channel goes through. A removal records exactly what a leave does:
  nothing stores or shows who removed them. The people who remain, read
  in the same transaction, get `channel_member_left` and then the row;
  the person who went gets only `channel_deleted`. Making a
  private channel records nothing, as its maker is in it from the
  start.
- **Departures from the space** (`removeMember`, `members.go`). Leaving
  the space, a kick, a ban, a bot's removal and an account deletion
  (`RemovePerson`, once per space) all end there, and each records one
  "left" row (`memberLeft`, no data) in every private channel of the
  space the person was in, text or voice, with the person as its
  author. Nothing on the row says why they went or who removed them; a
  public channel records nothing. The one transaction first holds the
  person's own membership row (`LockSpaceMember`), so nobody can add
  them to a private channel meanwhile: an add checks that row (the
  `channel_members` foreign key), so it either finished first and is
  listed, or waits and is then refused as not a member. Then it lists
  their private channels (`ListPrivateChannelsOfMember`), since deleting
  the membership cascades their `channel_members` rows away, and
  locks them in id order, the order every transaction holding more than
  one channel row takes them in (`seq.go`; `ReorderChannels` writes its
  positions in id order for this), so two removals sharing channels, or
  a removal and a reorder, never wait on each other in a circle. The
  channels are held `FOR NO KEY UPDATE` (`LockChannelNoKey`): every
  other writer of the channel waits, a message and its alerts included,
  but a foreign-key check does not, so a row that only points at the
  channel (a mute, a reminder) goes through.
  Taking the membership row before the channel rows is the one
  exception to `seq.go`'s rule. After its locks the removal waits only
  on rows its own statements and cascade take (the person's alerts,
  channel memberships and group memberships), and nothing holding one
  of those then waits on a departing person's membership: saving a
  group (`UpdateGroup`), the one writer of them that also checks
  memberships, writes only the difference, never touching a member who
  stays, and adds its new members before it deletes any row, so it
  holds none while it waits. A space delete waits
  behind a removal: its cascade reaches the membership before the
  channels. It reads the list again under the locks, dropping a channel
  deleted or left meanwhile. Then it deletes the activity and the
  membership and records the rows. A removal that fails takes its rows
  back with it; a ban writes the ban first, in its own statement, and
  the rows go in the removal's transaction. After the commit, the people
  who remain in each channel get `channel_member_left` and then the
  row's `message_created`: membership before the row, as a removal from
  the one channel sends it and as an add sends the join before its row.
  Then the space gets `member_removed`. The person who left is sent none
  of it. An account deletion publishes the rows before the account is
  marked deleted, so they go out with the old name; the web client
  corrects it when `member_removed` has it refetch the profile (the
  mobile app shows the row's name as it was sent),
  and history reads the author as deleted from then on. Every "added"
  row naming someone who then leaves the space is followed by their
  "left" row.
  Accepted, each failing one transaction whole with a deadlock error
  (`seq.go` lists them): the person taken out of a listed channel and
  added straight back before the removal locks it (a window that
  includes waiting on lower-id channels); a space delete against
  anything that holds a channel or group row and then checks a
  membership, or holds channels in another order (a reorder, an add to
  a private channel, a group save), since the delete's cascade takes
  them in its own order; and a ban whose removal is the one that fails, which leaves the
  person banned but still a member until the ban is made again.
- **Welcomes** (`joinWithCode`, `invites.go`). Joining a space through
  an invite, `JoinSpace` with a code or signing up with one
  (`RedeemInvite`), records a `member_welcomed` row by the new member,
  which the clients read as "Welcome, Name!". It goes in the space's
  landing channel: `default_channel_id` while that is a public text
  channel, otherwise the first public text channel in the order the
  clients list them (position, then age), as `landingChannel` in
  `web/src/api/channels.ts` picks it for someone who can see only public
  channels. A space with `welcome_new_members` off (`UpdateSpace`,
  under `space.manage`; on by default) or with no such channel records
  nothing. The join's transaction holds that channel first
  (`LockWelcomeChannel`, `FOR NO KEY UPDATE`), before the invite and
  the membership rows; following the link again as a member, and the
  second of two joins at once that finds the membership already there,
  record nothing, and neither does the server admin's invite-free join
  (`joinAsInstanceAdmin`). After the commit `member_joined` goes out,
  then the row's `message_created`, to the space. The row is quiet, so
  it marks nothing unread and alerts nobody, and the channel's post
  policy does not apply: an announcement channel takes it too.
- **Pins** (`pin`, `pins.go`). One transaction stamps the pinned message
  (its seq, the first statement, takes the channel row), creates the pin
  and records a row by the
  pinner whose reference is the message. The message is stamped first,
  so after the commit `message_pinned` goes out before the row's
  `message_created`, the two seqs one after the other. Pinning a message
  already pinned, a refused pin and unpinning record nothing. The row
  outlives the pin, but not the message: deleting it (Delete, Delete
  thread, or a root kept as a placeholder) tombstones its pin rows in
  the same transaction, each stamped after the message, as a
  moderator's delete of a system row does (`removeRowsAbout` in
  `tombstones.go`, which takes a poll's closing row the same way), and
  after the commit each row's `message_deleted` follows the message's
  own event. Quiet, they leave the channel's
  last message and unread counts as the message's delete leaves them.
  A client holding the rows drops them as the message's deletion lands
  (`withQuotesBlanked` in `core/channelLog/tombstone.ts`), and the
  deleter's own view at once (`withOwnDelete`). A pin row whose
  reference has no author, which is how the wire says the message is
  gone (from before this, or left by the retention sweep), is hidden
  (`isHiddenSystemRow`); a live message's reference always names its
  author, since its excerpt can be empty (an empty code block), and
  that row reads "pinned a message" with View. The sweep removing the message clears the
  reference with no seq, so a client already holding the row keeps the
  excerpt until it reloads
  ([channel-log.md](channel-log.md#known-and-left-as-is)).
- **The wording** is the clients', from one place both share:
  `web/src/core/systemMessages.ts` turns a row into a glyph name and a
  list of parts (plain text, a person, a channel name, the excerpt of
  the message a row is about, and "N others" holding the people a long
  list leaves out), and `systemText` reads the parts as one line of
  words. A list of people names up to three and otherwise the first two
  and a count, as a group conversation's title does; one person added
  who is the row's author reads "joined". The count unfolds:
  `systemLine(message, true)` names everyone, and the line's `fold`
  says whether it has a long list and which way it is drawn, so each
  client offers "N others" to unfold it and "Show fewer" to fold it. A
  pin row whose message is gone shows nothing, and a kind the client does not
  know shows nothing when the row is quiet (`withoutHiddenSystemRows`,
  applied where each client builds its list, before grouping, and not
  in the channel log's `isShown`, which range edges and the cap count
  on) and otherwise one line asking the reader to update Stoop.
- **In a list** a system row never continues a message nor is continued
  by one (`continues` in `core/grouping.ts`), and the "New messages"
  line skips quiet rows, so it sits above the first unread message
  someone wrote. A quiet row arriving beyond a range that stops short
  of the newest is not counted on the pill (`placed` in
  `core/channelLog/views.ts`), and the web's own arrival count skips one
  too. Code that asks "is the newest row mine" (following the bottom on
  my own send, ArrowUp to edit my last message) skips system rows.
- **Delete** is offered to someone with `messages.moderate` alone,
  with its own confirm, on web (the row's toolbar) and on mobile (a
  long press opens a menu with Delete only, `mobile/README.md`); being
  the row's author grants nothing on either.
- **A pin row goes to its message**: on web its View uses the message
  list's in-list jump, the one a quote uses, which loads the page around
  a message the list does not hold; on mobile tapping the excerpt (or
  View after it, or the row's View message action for a screen reader)
  uses the channel engine's `jumpTo` with the handling opening at a
  message has (one the server no longer has is said over the composer).
  Once the message is deleted the row is gone with it.

Adding a kind: a case in `SystemEvent`, an entry in `systemKinds` with
its event type, a `recordEvent` call in the action's transaction, and
its wording and glyph in `core/systemMessages.ts`.

## Polls

A poll is a question with 2 to 10 options that the people in a
conversation vote on by name. It is built on
[system messages](#system-messages): the poll is a row of kind 7
(`poll`) by whoever asked, and its closing row is kind 8 (`poll_closed`)
by whoever closed it, referring to the poll. Neither kind is quiet, so
unread counts, the "New messages" line and a channel's last message
treat both as a message, with no code of their own. The code is
`internal/chat/polls.go` and `queries/chat/polls.sql`.

Built: the server side, web and mobile. A poll is created, read with
its votes, voted on, closed, pinned and deleted over the API. Web
creates one from the composer's plus menu, draws it as a card that
votes, closes and deletes, and draws the closing row as a system line
([web.md](web.md) → The message list). Mobile creates one from Poll in
the composer's attach sheet, draws it as a card that votes, with a
votes sheet, and closes, pins and deletes it from its long-press menu
([mobile/README.md](../../mobile/README.md) → Realtime). Both apps share
what is not drawing: `core/polls.ts` (reading a poll, the selection a
press sends, the results and who may do what), `core/pollForm.ts` (the
form's rules) and the closing row's wording (`systemLine`). The mobile
app needed a server of 0.24.0 or newer for time polls (since raised for
events, below). Time polls are built on the server, web and mobile: web creates
one from Find a time in the plus's menu or `/when`, mobile from Find a time in
the attach sheet or `/when`, each picking times on its own pickers (web's
DateTimeField, mobile's system pickers), and both cards word each time
in the reader's zone. Both apps share the time poll form's rules
(`core/timePollForm.ts`), the wording of a time (`slotLabel` and
`slotPhrase` in `core/dates.ts`), `isTimePoll` and the results' `at`,
`label` and `passed` (`core/polls.ts`), and the closing line, which
names a winning time with `slotPhrase` ("Thu 26 Nov at 7:00 PM", no
comma of its own, so "A, B and C" still reads), so mobile's closing
line words it already.

- **The poll row.** `data` is the definition, which never changes, and
  the closed state: `{question, options: [{id, text}], multiple,
  closed_at, closed_by}`, the last two `null` while it is open. An
  option's `id` is 1 to 10, given in order at creation and never reused;
  it is what a vote names. `content` holds the question as well, as
  plain text: the search column is generated from `content`, and a
  preview needs no `data`.
- **A time poll** is a poll whose options are instants, and not a kind
  of its own: the same two kinds, votes, close and delete. Its options
  are `{id, text: "", at}`, where `at` is an instant in UTC on a whole
  minute, as RFC 3339; nothing about a zone is stored, and each app
  shows the instant in its reader's zone. A poll is all text or all
  times. A text option has no `at` key at all, so a text poll's row is
  what it was before time polls. On the wire `at` is `PollOption.at`,
  and a client tells a time poll by it being set. A server older than
  time polls reads such a row as options with no text, and closing the
  poll there writes its `data` back without the times.
- **The closing row.** `data` is a snapshot of the outcome,
  `{question, winners: [{text, votes}], voters}`, so the row draws with
  no read of the poll and cannot drift. A time poll's winner carries its
  option's `at` as well (`PollWinner.at`); a text winner has no such
  key. `reference_message_id` is the poll and `content` the question.
- **Votes** are `poll_votes (message_id, user_id, option_id)`, one row
  per person and option, and not in the row's `data`: they change often
  and are per person, as reactions are. `hydrateMessages` reads them
  with one query for the live polls on a page, and none when the page
  holds no poll (`addPollVotes`), so every path that hands a message to
  a client carries them. They are sent as `PollOption.voters`: people
  (`MessageAuthor`), resolved on the server like any author, in the
  order they voted. A client holds only a space's current members, so
  ids alone would lose the name of someone who left; a vote stays
  counted and named when its voter leaves the channel or the space or
  deletes their account. `Poll.voter_count` is distinct people, which
  in a poll of several choices is fewer than the votes. Deleting the
  poll deletes its votes (`TombstoneMessage`), and the retention sweep's
  hard delete takes them by cascade.
- **Creating one** (`CreatePoll`). The checks are `SendMessage`'s:
  `writableChannel`, then the post policy, so whoever may post here may
  ask. The question is 1 to 200 characters and each option 1 to 80,
  trimmed, with at least one visible character and no control
  character (a line break, a tab, a NUL) or text direction override;
  empty options are dropped, 2 to 10 must remain, and no two may be the
  same ignoring case, normalisation form and invisible format
  characters. Validation runs before access is known, so it stops at
  the first option past ten and its work does not grow with the
  request. A time poll sends `times` in place of `options`, and a
  request with both is refused. The times are checked in this order
  (`newTimePoll`, `poll_times.go`): 2 to 10 of them, counted before any
  is read; each a valid timestamp; each rounded down to the whole
  minute, then after now by the server's clock, with no lead asked, and
  at most one calendar year ahead, the reminder's bound; no two on the
  same minute. They are stored earliest first, whatever order they came
  in, with ids in that order. Every refusal is `InvalidArgument`. The
  app turns a local time into the instant; the server judges only that
  it is ahead. One
  transaction locks the channel row, records the row (`recordEvent`,
  which makes it the channel's last message), moves the author's
  read marker to it (`markChannelRead`) and, in a direct message or
  group conversation, writes the other participants the `dm` activity
  item a message would give them (`recordActivity`, whose conversation
  step is the only one with anything to do). After the commit a closed
  conversation is put back on its lists (`reopenDM`), the row goes out
  as `message_created`, and the items go out after it. In a channel a poll marks unread and alerts
  nobody. An `@name` in a question is plain text and mentions no one.
- **Voting** (`SetPollVote`, `poll_votes.go`). The request is the
  caller's whole selection, as option ids: it replaces what they chose
  before, and an empty one takes the vote back, so a swap on a poll of
  one choice is one write and a repeat changes nothing. The access check
  is `writableChannel` alone, what a reaction asks, and not the post
  policy, so a member of an announcement channel votes. A request naming
  more than ten options is refused before anything is read. After the
  access check the row must be a live, open poll (`FailedPrecondition`
  for a closed poll, a message or any other system row; a deleted poll
  is not found, like any tombstone), and the selection must be one the
  poll takes (`InvalidArgument` for an id it does not have, an id twice,
  or more than one on a poll of one choice). One transaction stamps the
  poll, which takes the channel row, reads the row again and refuses a
  poll closed or deleted meanwhile, deletes the caller's votes that are
  not in the selection and inserts the ones that are new. A vote that
  changes nothing returns `errUnchanged` from inside the transaction, so
  the stamp rolls back: no seq is spent and nothing is published, and
  the answer is the poll as it stands. Otherwise the poll goes out whole
  as `message_updated`, reloaded after the commit but carrying the seq
  this vote's transaction took, as `reactions_changed` does: two votes
  that overlap each publish their own seq, where the reloaded row's seq
  would send the newer one twice and the older never, and every client
  into a catch-up. The answer is the same row. A vote marks nothing
  unread, records no activity, alerts nobody, reopens no conversation
  and leaves the channel's last message alone. A new vote's
  `created_at` is the clock's time at the insert, under the channel
  lock, so an option's voters are listed in the order they were let in
  (`created_at`, then user id); an option someone keeps across a change
  keeps its place.
- **Closing** (`ClosePoll`, `poll_close.go`). `writableChannel` comes
  first, since authorship is not access: an author removed from a
  private channel, or behind a block in a direct message, closes
  nothing. Then the caller must be the poll's author or, in a space,
  hold `messages.moderate`; a conversation has no moderator, so there it
  is the author alone. The post policy is not asked: a member closes
  their own poll in what has since become an announcement channel, as
  they may delete it. One transaction locks the channel row, reads the
  live row and refuses one that is not an open poll (a second close is
  `FailedPrecondition`, and nothing reopens a poll), counts the votes,
  writes `closed_at` and `closed_by` into the poll's `data` (the
  `ClosePoll` query, which takes only a live row of kind 7), stamps the
  poll, records the closing row (`recordEvent`, the next seq), moves
  the closer's read marker to it and writes its activity items. Under the lock no vote lands between
  the count and the close, so a racing vote is either in the outcome or
  refused. The outcome is every option with the most votes when that is
  at least one, in the poll's order, each with that count and, on a
  time poll, its time, and the number of distinct people who voted; with
  no votes `winners` is an empty list. Tied times are each named, and
  nothing picks one. A time that has passed stays an option and takes
  votes: the server watches for none. After the commit a closed conversation is put back on its
  lists, the poll goes out as `message_updated` and then the closing row
  as `message_created`, each at the seq the transaction gave it, and in a direct message or group conversation
  the other participants get a `dm` activity item for the closing row,
  as for a new poll. In a channel a close marks unread and alerts
  nobody. `recordEvent` refuses a closing row about anything but a
  live, closed poll in the same channel (`checkAbout`), so nothing but
  this transaction can write one.
- **Deleting.** A poll is deleted through `DeleteMessage`, and takes its
  votes, its pin, and every row about it with it: its pin rows and its
  closing row, tombstoned in the same transaction, oldest first, each on
  the seq after the last (`removeRowsAbout` in `tombstones.go`, over
  `ListLiveRowsAbout` with both kinds). After the commit
  `message_deleted` goes out for the poll and then for each of those
  rows in that order. A closing row is not quiet, so the channel's last
  message is read again once they are gone. Deleting the closing row
  alone is moderation's, as for any system row, and nobody's in a
  conversation; the poll stays closed and takes no vote or second
  close. The retention sweep removes an old poll and leaves its closing
  row with no reference, as it leaves a pin row.
- **Previews.** Wherever a row is shown as one line, a poll reads
  "Poll: " and its question and a closing row "Poll closed: " and the
  question, built from the row's `kind` and `content` (`previewOf`): the
  Activity cards (`ListActivityCards`) and what push sends
  (`GetPendingActivityItem`), the live `activity_item_created`, a conversation's line in the list
  (`ListDMLastMessages`), and the excerpt of the message a system row is
  about (a pinned poll's pin row). The question is shown exactly as
  typed: it is not Markdown, so it skips `plainText`, and a token-like
  run in it is not renamed (`typedAsIs`).
- **Search** matches a poll by its question and returns it with its
  votes. Options are not searched, a time poll's times included, nor
  the closing row, which only repeats the question. A preview carries
  no time either: the server words it and does not know the reader's
  zone.
- **What the rows take.** Both refuse what every system row refuses
  (edit, reaction, thread, quote, link preview). The registry's two
  flags set them apart:

  | Kind | `quiet` | `pinnable` | `authorDeletes` |
  | ---- | ------- | ---------- | --------------- |
  | the six housekeeping kinds | yes | no | no |
  | `poll` | no | yes | yes |
  | `poll_closed` | no | no | no |
  | `reminder` ([Reminders](#reminders)) | no | no | yes |

  A poll is pinned by whoever may pin a message, open or closed, in a
  space channel only, and deleted by its author or with
  `messages.moderate`; in a conversation only by its author. A closing
  row is deleted as any system row is. A refused write on a poll says it
  is a poll (`errPollRow`), where every other kind says the row records
  something that happened.

## Reminders

A reminder is a line of text someone asks the server to post in a
channel or conversation at a later time. It waits in its own table,
`reminders`, where nobody else sees it, and at its time a job posts it
as a [system message](#system-messages) of kind 9 (`reminder`) by the
person who set it and deletes the waiting row. The code is
`internal/chat/reminders.go` and `queries/chat/reminders.sql`.

Built: the server side, web ([web.md](web.md) → The message list →
Reminders) and mobile ([mobile/README.md](../../mobile/README.md) →
Screens and routes): `/remind` and its form, the notice with Undo, and
the row. The form's rules (`core/reminderForm.ts`), who may delete a
delivered one (`core/reminders.ts`), the wording of a future time
(`futureTime` in `core/dates.ts`) and a reminder's place among a
channel's rows (`groupedRows` in `core/grouping.ts`, kind `reminder`)
are shared by the two apps.

- **Setting one** (`CreateReminder`). The checks are `CreatePoll`'s, in
  its order: the text and the time first, which cost nothing, then
  `writableChannel`, then the post policy, so whoever may post here may
  set one and nobody else learns the channel exists. The text is one
  line of 1 to 200 characters under a poll question's rules
  (`pollLine`): trimmed, at least one visible character, no control
  character or text direction override. It may hold the tokens a
  message holds ([Mentions](#mentions), [Channel links](#channel-links)),
  as the composer writes them. The 200 counts each token as the
  `@handle` or `#name` a reader sees (`writtenLength`, the message
  limit's count), and the text as sent, with its tokens written out,
  may be at most 4000 characters, a bound that 200 read characters
  reach only as about a hundred links to channels with one-letter names
  (`reminderLine`). Both bound what waits and neither bounds the
  delivered row: a kept token takes its current handle or name at
  delivery, so a text of many tokens whose people or channels were
  renamed to longer names since is stored longer than either, as a
  message's is when its tokens are rewritten. Nothing in a token is
  looked up or checked here: it waits in the `reminders` row as it was
  sent, and who it names is decided when the reminder is delivered.
  One thing is recorded of the credential, because delivery cannot ask
  it: a reminder is delivered under the person's identity with no
  credential, which covers every grant. So whether the caller's
  credential covers `messages.notify_entire_channel` in the channel,
  grant and bounds, is stored on the waiting row
  (`reminders.may_notify_entire_channel`): true for a session, and for
  a token only one that holds the grant and reaches the channel.
  **The grant is judged when the reminder is set and the role when it
  fires.** Nothing is refused for it: a token without the grant sets a
  reminder that says `@channel`, as it sends a message that does, and
  the words stay words. A token narrowed or revoked after it set a
  reminder leaves that reminder what it had, as it leaves it the right
  to post. It is the only grant the mention checks ask for: a person,
  group or channel token needs none, in a
  message or a reminder. **A bot's reminder records its token
  instead** (`reminders.credential_id`, the bot token that set it;
  null for a person's, however they set it) and is checked against that
  token when it is due, below. Revoking the token deletes the reminders
  it set, by the foreign key's cascade; so does replacing it, which is a
  new token and the old one revoked. A person has at most 50
  waiting, across every
  channel: the count and the insert run in one transaction under a
  per-person advisory lock (`LockReminderOwner`), so two requests
  cannot both take the last place. Messages have no rate limit, so this
  cap is the table's only bound. The answer is the reminder's id and
  the instant as stored (`remind_at`). Nothing is posted, published or
  marked, and there is no thread field: a reminder is always top-level.
- **When** (`reminder_time.go`). The request says what time is meant
  and the server works out the instant from its own clock; a client
  never sends an instant. A device whose clock is wrong, by minutes or
  by a day, then still sets the reminder its person asked for, and
  "at least a minute ahead" is judged by the one clock that will
  deliver it. The request carries exactly one of:
  - `preset`: `IN_20_MINUTES`, `IN_1_HOUR` or `IN_3_HOURS`, which are
    the server's now plus that wait (a span, so a clock change in
    between moves the reading and not the wait), or `TOMORROW_AT_9`,
    which is 09:00 on the day after today in `time_zone`, today being
    the server's now read in that zone;
  - `local_time`: a reading of the clock in `time_zone` with no offset,
    `2026-12-02T09:00`, as a date-and-time field holds it. Seconds may
    follow and are ignored. It must be at least one minute and at most
    one calendar year ahead by the server's clock.

  `time_zone` is an IANA name (`America/New_York`). `TOMORROW_AT_9` and
  `local_time` need it; the three waits do not use it, but one that is
  sent must still name a zone. `Local` is refused: it would mean the
  server's zone. Where the zone's clock changes there is one rule
  (`wallClock`), the one a browser's `Date` follows, so the web form
  and the server agree: a time the clock skips is read as the clock
  shows it after the change (02:30 on a morning that goes from 02:00 to
  03:00 is 03:30), and a time it shows twice is the first of the two.
  Go's `time.Date` promises neither, so the rule is written out and
  tested. The instant is stored rounded down to the whole minute, as a
  `timestamptz`; neither the zone nor the preset is stored, so a
  reminder does not move if the zone's rules change later. The zone
  database is in the binary (`time/tzdata`), so a host with none still
  knows every zone.

  | Refused | Code |
  | ------- | ---- |
  | no text, too long, a line break, a control character, a direction override, nothing visible | `InvalidArgument` |
  | neither `preset` nor `local_time`, or both; a preset the server does not know | `InvalidArgument` |
  | no `time_zone` where one is needed; a zone the server does not know | `InvalidArgument` |
  | a `local_time` that is not `YYYY-MM-DDTHH:MM`, or names no real date and time | `InvalidArgument` |
  | a `local_time` less than a minute ahead, or more than a year ahead | `InvalidArgument` |
  | 50 already waiting | `ResourceExhausted` |
  | not in the space, an announcement channel, a block in a direct message, a token without the grant or out of bounds | `PermissionDenied` |
  | a private channel the caller is not in, a hidden voice channel, no such channel | `NotFound` |

- **Taking one back** (`DeleteReminder(id)`). It deletes a waiting
  reminder of the caller's own and nothing else: someone else's, an id
  that names none and one already posted are all `NotFound`, and so is
  one in a channel a bounded token does not reach. It asks nothing of
  the channel, so someone who has since left it still takes theirs
  back. There is no list of waiting reminders (`ListReminders` does not
  exist): the app's notice with Undo is the one way to it, and the
  table keeps what a list would need. A reminder already posted is
  deleted as a message is.
- **Delivery** (`DeliverReminders`, the `deliver_reminders` job every
  minute on the minute, [runtime.md](runtime.md#background-work)). A run reads the
  reminders due now without locking them, oldest first and at most 500,
  and takes each in turn:
  1. The person is looked up through `UserDirectory`, and an identity
     is built for them as a session of theirs would carry it, so that
     `writableChannel` and `requirePostPolicy` read them as the caller
     with nothing changed: space membership, private channels,
     conversations, blocks, announcement mode and bots are the checks a
     send meets. A job has no caller of its own. An account that is
     gone, deleted or deactivated posts nothing; a deleted person stays
     a participant of their conversations, and a deactivated one a
     member of their spaces, so neither is caught by the other checks.
     The text's mentions are then checked as a sent message's are
     (`checkMentions`, `resolveMentions`), under that same identity and
     as things stand now, whatever was true when it was set: a token
     for someone who can no longer read the channel, or a group or
     channel link where a message would not keep one, becomes
     `@handle` or `#name` text; a kept token takes its current handle
     or name; `@channel` and `@here` count only if the person holds
     `messages.notify_entire_channel` now, and `@here` is whoever is
     online now. A bot's reminder (one that records a token) is not
     judged in this step: it is only prepared, under the bot with the
     token it recorded as that token reads now, or with no grant once
     the token is gone (`botPoster`, through `BotTokens.BotToken`), so
     its mentions are checked as that token would have them and
     `@channel` and `@here` count only if it carries
     `messages.notify_entire_channel`. Whether it posts is decided once,
     in step 3 (below). A person's reminder whose row says
     the credential that set it did not cover that grant
     (`may_notify_entire_channel` false)
     addresses nobody through the two words, whoever the person is:
     `deliverReminder` clears them from what `checkMentions` read off
     the text as it will be stored, after every token was rewritten,
     so no arrangement of tokens that comes to read `@channel` once
     some are kept and some are text gets past it. The words stay in
     the text, the row's two flags stay false, and the people and
     groups it names are still reached. A failure here is a passing
     one, and the reminder stays for the next run.
  2. One transaction locks the channel row and only then claims the
     reminder with `DELETE ... RETURNING` (`ClaimReminder`). The order
     is `seq.go`'s rule and matters here: a channel delete holds the
     channel and cascades into `reminders`, so taking the reminder
     first would deadlock with it. No channel means its delete took the
     reminder with it; no row back means an Undo or another dispatcher
     got there first. Either way there is nothing to do.
  3. A bot's reminder is decided here, under the lock
     (`botMayPostNow`, below); refused, it is dropped. A person's
     reminder refused in step 1 is dropped: the claim commits and
     nothing is posted. Otherwise, for a person, the transaction asks
     once more, under the lock, that they can still read the channel
     (one statement, for a removal that landed since step 1); then it
     reads the channel's people, and records the row (`recordEvent`)
     with the checked text, its two mention flags and its
     `message_mentions` rows, as `SendMessage` stores a message's. The
     people it mentions get the `mention` activity item a message would
     give them, and in a direct message or group conversation everyone
     else in it gets the `dm` item (`recordReminderActivity`), in the same
     transaction: an item that can't be written leaves the reminder for
     the next run.
  4. After the commit a closed conversation is put back on its lists
     (`reopenDM`), the row goes out as `message_created`, and its
     activity items go out after it.

  Step 1 runs before the transaction, as a request's checks do, because
  it reads through the pool and the ports: a transaction that held the
  channel row while it waited for a second connection would stall
  behind the senders waiting for that row. So a removal between step 1
  and the lock is caught only by step 3's one question; for a person a
  change of announcement mode or a block in that window still posts. A
  bot's reminder is not judged in step 1 at all: step 1 only prepares
  it (its text and mentions, under the bot with the token it recorded
  as that token reads then), and it is decided once, in step 3's
  transaction under the lock, on everything as it reads then
  (`botMayPostNow`, shared with an event's start line). The token it
  records is read through auth's port in that same transaction
  (`BotTokens.RunningBotTokenIn`), found only while the bot and its
  creator are active; then the channel must exist and not be a voice
  channel's chat while voice is off, the bot must be able to read it,
  the token's bound must reach it, and the token must carry
  `messages.post` and, if the channel is an announcement channel then,
  `messages.post_announcements`: the rules a post by the bot meets.
  Refused, the reminder is dropped; allowed, it is posted. Only a failed
  read leaves it for the next run, so no disagreement between two checks
  can keep one waiting. Otherwise a
  block in that window still posts, and someone
  who left in it keeps the token that names them, though `writeActivity` asks
  again who can read the channel before it writes their alert.
- **Dropped or kept.** A reminder is dropped, with no word to anyone,
  only when the refusal is the person's standing: `NotFound`,
  `PermissionDenied` or `FailedPrecondition` from the checks above
  (left or removed, a private channel they are no longer in, an
  announcement channel, a block, the account deleted or deactivated, a
  bot stopped because its creator is deactivated
  ([identity.md](identity.md#a-bots-creator)), a bot's token that no
  longer carries what the post needs or reaches the space, a voice channel's chat
  while voice is off). A stopped bot's reminder is dropped like the
  rest, not held for the creator's return. Any other error is taken to
  be passing: the transaction rolls back, the reminder stays and the
  next run takes it again. A failure is logged and the run goes on to
  the next reminder, then ends in an error naming how many failed, so
  it shows on the Diagnostics tab. Someone removed and added back
  before the time gets their reminder.
- **Timing.** A reminder is never early. Normally it is posted within a
  fraction of a second of its minute beginning: the delivery job runs on
  the minute, started by the dispatcher's timer for the next schedule
  due. Four cases are later. If every worker is busy as the minute
  begins, or the minute before's run is still going, the run starts
  when the dispatcher's poll next finds room, `STOOP_JOBS_POLL` (2
  seconds) at most after there is some. On a fresh
  install the job's first run is two minutes after the server first
  started, since a new schedule row is due then. If the dispatcher was
  not running at the time (the server down, or `STOOP_JOBS=external`
  with no `stoop jobs`), it is posted once one runs. And if the
  dispatcher is killed in the middle of a run, no new run starts until
  that run's lease lapses, 10 minutes by default
  ([runtime.md](runtime.md#background-work)). A run that finds more
  than 500 due leaves the rest for the next.
- **Who is told.** In a channel it is the channel's last message and is
  unread for everyone. The people it mentions are alerted as a
  message's mention alerts them: the `mention` item, the live event and
  the push, less anyone who blocked the person who set it, and quietly
  for anyone who muted the place (`writeActivity`, with nothing of its own).
  Nobody else is alerted. **A reminder's mentions do not leave its
  author out.** A message's do, since its author is at the keyboard;
  the person who set a reminder is not, so one that names them alerts
  them, and `@channel` and `@here` reach them with everyone else
  (`resolveMentions` is passed no author). Their `message_mentions` row
  is the one case of an author in that table, and `CountAlerts` counts
  it for them, on kind 9 alone. In a conversation it reopens
  it and alerts everyone in it once, the person who set it included:
  someone it mentions with the `mention` item, everyone else with the
  `dm` item, live event and push a message there brings (`recordDM`,
  which is handed the people already told, as for a message); in their
  own notes that is only them. `@channel` and `@here` are plain text
  there, and a group or channel token is text, as in a message.
  Nobody's read marker moves, the person's
  own included: they are not at the keyboard, and marking the channel
  read for them would pass over messages they have not seen. So the row
  is unread for the person who set it as it is for anyone, and both apps
  agree with the server, which sends no `ChannelRead` for it: a row is
  read on arrival only when the reader's marker is already at it
  ([Reads and unreads](#reads-and-unreads)). The "New messages" line
  does skip the reader's own posts, but not this one (`isOwnSend` in
  `core/unreads.ts`; an [event](#events)'s start line is the other such
  row). Live, it counts as unread for them and leaves their
  marker alone unless they are looking at the channel, in which case it
  is read as it lands and the server is told, as for anyone's row; the
  "New messages" line can sit above it; and it reads none of their
  activity. In a channel, unless it mentions them, that unread mark is
  all the notice they get: no activity item is written for them and
  nothing is pushed. In a conversation the unread
  conversation counts once on their badge total, as any unread
  conversation does, beside the alert. The list
  does not follow it to the bottom as it follows their send
  (`isOwnPost`).
- **The row.** `content` is the text as its mentions were checked at
  delivery and `data` is `{}`: the event type keeps the text out of its
  JSON (`json:"-"`) and hands it to `content`, as a pin keeps its
  message in `reference_message_id`. On the wire the event is
  `Reminder {}`; a client reads the text from `Message.content` and the
  person from `Message.author`. The text is not Markdown and its markup
  is shown as typed. A token still in it is a mention or a channel link
  to draw, since anything that was not kept is already text, and
  `mention_user_ids`, `mentions_entire_channel` and `mentions_here` are
  filled as a message's are. Because the tokens are checked by the
  message's parse, one written inside what Markdown would show as code,
  a spoiler or a link's words is saved as text and reaches nobody, and
  `@channel` or `@here` in code does not count. A row delivered before
  mentions were checked holds its text as typed and no mention rows.
- **Previews** read "Reminder: " and the text with its markup as typed
  (`previewOf`, `typedAsIs`) and each token as its current `@handle` or
  `#name`, or the saved one once its person, group or channel is gone
  (`holdsTokens`, `mentionNames.current`), wherever a poll's are
  worded: the Activity feed and push, the live `activity_item_created`
  and a conversation's line in the list.
- **Search** finds a delivered reminder by its text, a token by the
  handle or name it was stored with, as in a message.
- **What the row takes.** It refuses what every system row refuses
  (edit, reaction, thread, quote, link preview) and cannot be pinned.
  Its author deletes it, and so does `messages.moderate` in a space; in
  a conversation its author alone.
- **Deleting the channel** deletes its waiting reminders (the foreign
  key cascades). Leaving a space or a channel deletes none: they are
  dropped at their time unless the person is back by then.
- **Rollback.** A server rolled back past this leaves kind 9 rows in
  `messages`, which it sends as an event with no case, and both apps
  ask the reader to update. Migration 00079's Down takes the waiting
  reminders with the table. 00081's column is additive: a server from
  before it names its columns and never reads this one, and a reminder
  it stores gets false.

## Events

An event is a planned gathering that a member posts into a space's text
channel: a title, a start, an optional end, a place and optional
details. People answer Going or Can't go. It is built on
[system messages](#system-messages): the event's card is a row of kind
10 (`scheduled_event`) by whoever planned it, the line posted at its
start is kind 11 (`event_started`) and the line about a change or a
cancel kind 12 (`event_changed`), each referring to the card. None is
quiet. "Event" already means a system message's event in the server
code and `internal/events` is the bus, so the code says scheduled
event: `internal/chat/scheduled_events.go` and the files beside it
(`scheduled_event_create.go`, `scheduled_event_responses.go`,
`scheduled_event_list.go`, `scheduled_event_starts.go`,
`scheduled_event_update.go`, `scheduled_event_cancel.go`,
`scheduled_event_changes.go`, `scheduled_event_rooms.go`),
`queries/chat/scheduled_events.sql` and
`scheduled_event_responses.sql`.

Built: the server side of creating an event, answering it, editing it,
cancelling it and listing a space's events, with the card read, pinned,
searched, reported and deleted over the API, and the line and notices
at its start; on web, the card, the form and `/event`, editing,
cancelling, deleting, reporting a card and Add to calendar
([web.md](web.md#the-message-list), Events), and the Events page; on
mobile, the card, creating, editing and cancelling (below), and the
Events screen, which groups and words its rows with the Events page's
own rules (`core/eventList`). Both apps draw the start, change and
cancel lines at a delivered reminder's size (`core/eventLines`
`eventLine`: "Event starting", "Event changed by Ana" or "Event
cancelled by Ana" on the head line, the event under it, View event), the
start line with Join while the event is happening in a voice room the
reader can join (`startLineLive`: the card when the list holds it, else
the line's own times as the change lines posted after it leave them, a
cancel or a move ending it and the last new time the window); a pin row, a
search result and a preview keep the one-line wording (`systemLine`),
and a build from before this shows "Update Stoop to see this message." Hiding a blocked person's card is shared core
(`isByBlocked`), so mobile already shows their card as a blocked
placeholder, as it does their messages.

Mobile draws the card ([mobile/README.md](../../mobile/README.md) →
Realtime): answering, Join or Open link while it is happening, Add to
calendar through the device's own new-event screen, and a long-press
menu with Edit event and Cancel event (`eventPermissions` in
`core/scheduledEvents.ts`, as web's); Event in the attach sheet and
`/event` open its form, a bottom sheet that creates or edits one. Its
rules shared with web (the live
window, where an event stands, the reader's answer) are
`core/scheduledEvents.ts`. The mobile app needs a server of 0.31.0 or
newer, the release that carries events.

- **The card row.** `content` is the title, as plain text, so the search
  column and a preview need nothing else; `data` is `'{}'`. Everything
  else is one row in `scheduled_events`, keyed by the card's message id
  ([data.md](data.md#chat)): the details, `starts_at` and `ends_at` as
  instants on a whole minute, the place, `cancelled_at` and
  `cancelled_by`, `started_at` (when the start line was posted or
  deliberately skipped, which is not what makes an event "happening")
  and `revision`, which counts the edits and the cancel so a calendar
  entry made from a later one replaces an earlier. The creator is the
  row's author and the channel's privacy is read from the channel each
  time, never copied.
- **The place** is at most one of a voice channel of the same space
  (`voice_channel_id`), an in-person place as text (`address`) and a web
  link (`link`); a check holds that. Creating an event needs exactly
  one. It is none once the voice room is deleted (below). On the wire it
  is `EventPlace`, a `oneof`; a voice room is sent
  as its id alone, so a reader who cannot see the room is not told its
  name.
- **The live window** is from the start to the end, or to one hour
  after the start when there is no end (`eventEnd`). An event is
  upcoming before it, happening during it and over after it. The server
  uses it wherever it asks whether an event is over; each app works out
  "happening now" from the same rule and its own clock, and the server
  sends nothing at the start for that.
- **Answers** are `scheduled_event_responses (message_id, user_id,
  going)`, one row a person. `hydrateMessages` reads the event row and
  the answers for the live cards on a page (`addEventState`, beside
  `addPollVotes`), two queries, and none when the page holds no card, so
  every path that hands a message to a client carries them: history,
  `ListChanges`, pins, search, a resent message and `ListEvents`. They
  are sent as `ScheduledEvent.going` and `not_going`: people
  (`MessageAuthor`), each list in the order its answers were given, and
  a client finds its reader in them. The read keeps only the people who
  may read the channel now, through `channel_readers`: someone who
  leaves a private channel or the space is no longer listed, their row
  stays, and it is back in its place if they return. Everyone who can
  see the event sees both lists.
- **Creating one** (`CreateEvent`). The request is checked before the
  caller's access is known, and each refusal names its field
  ([contracts.md](contracts.md#a-refusal-that-is-about-one-field)): the
  title is 1 to 80 characters on one line under a poll question's rules
  (`title`); the details are up to 500 characters, trimmed, line breaks
  kept (`details`); the start is rounded down to the whole minute, then
  after now by the server's clock and at most one calendar year ahead
  (`starts_at`); an end, when given, is rounded the same way, after
  the start and at most 7 days after it (`ends_at`); the place has one kind set (`place`): a voice
  channel id, an address of 1 to 120 characters on one line
  (`place.address`), or a link of up to 500 characters that starts
  `http://` or `https://`, names a host and holds no space, control
  character or invisible format character such as a direction override
  or a zero-width space (`place.link`). Then the checks are `SendMessage`'s,
  `writableChannel` and the post policy, and the channel must be a
  space's text channel: a direct message, a group conversation and a
  voice channel's chat are `FailedPrecondition`. A voice room
  (`place.voice_channel_id`, `eventRoom`) must be one the caller can
  enter (`accessChannel`, so a private room they are not in and a room
  hidden with voice turned off are not found), a voice channel, in the
  same space, and public when the event's channel is public, since
  everyone who sees the event is offered the room. One transaction locks
  the channel row, counts the channel's events that are not over and not
  cancelled and refuses a 51st (`ResourceExhausted`; the lock makes the
  count and the insert one step), records the card (`recordEvent`),
  inserts the event, marks the creator Going and moves their read marker
  to the card. After the commit the card goes out as `message_created`.
  It marks the channel unread as a message does and alerts nobody. An
  `@name` in a title is plain text and mentions no one.
- **Answering** (`SetEventResponse`). The request is Going, Can't go or
  unspecified, which takes the answer back. The access check is
  `writableChannel` alone, what a reaction asks, so a member of an
  announcement channel answers. The row must be a live card
  (`FailedPrecondition` for a message or any other system row; a deleted
  card is not found, like any tombstone). One transaction stamps the
  card, which takes the channel row, reads the row and the event again,
  refuses an event that was cancelled or is over (`FailedPrecondition`;
  one that is happening still takes answers), and writes the answer. An
  answer that changes nothing returns `errUnchanged` from inside the
  transaction, so the stamp rolls back: no seq is spent and nothing is
  published. Otherwise the card goes out whole as `message_updated`,
  reloaded after the commit and carrying the seq this answer took, as a
  poll's vote does. An answer marks nothing unread, records no activity
  and leaves the channel's last message alone. A changed answer takes
  the clock's time, so it goes to the end of its new list.
- **Listing** (`ListEvents`). Any member of the space asks, with a
  credential that reaches the whole space, as `SearchMessages` asks. The
  answer is the cards of the space's events that are not over and not
  cancelled, in the channels the caller may read (`channel_readers`),
  earliest start first, at most 100. Each is the card as `ListMessages`
  returns it.
- **The start** (`DeliverEventStarts`, the `deliver_event_starts` job
  every minute on the minute, [runtime.md](runtime.md#background-work)). A run
  reads the events whose start has come, with `started_at` empty, not
  cancelled and with a live card, without locking them, earliest first
  and at most 500 (`ListDueEventStarts`, on the `scheduled_events_due`
  index), and takes each in its own transaction:
  1. It locks the channel row and only then claims the event by setting
     `started_at` (`ClaimEventStart`), the order `seq.go` asks for: a
     channel delete holds the channel and cascades into
     `scheduled_events`. No channel means its delete took the event; no
     row back means another run, or a cancel, got there first. Either
     way there is nothing to do.
  2. If the live window has already passed at the run's time (the
     dispatcher was down over the whole event), it stops there: the
     claim commits and nothing is posted, so no later run takes the
     event again. A run that is late but inside the window delivers.
  3. It reads who is going among the people who may read the channel
     now (`ListEventGoers`, through `channel_readers`) and records the
     start line (`recordEvent`) by the event's creator, with the title
     from the card's `content` and the place as it is now, about the
     card. Each person going gets a `message_mentions` row on it. The
     channel lock holds a private channel's membership still for that
     read. Leaving a space locks no public channel's row, so in a
     public channel someone going can leave between the read and the
     commit and keep their `message_mentions` row; `writeActivity` asks
     again who can read the channel, so they get no item and no push.
     Everyone else going gets the `mention` activity item a message's
     mention would give them (`recordMentions`), in the same transaction.
  4. After the commit the line goes out as `message_created`, then the
     live event for each item, and the push that follows it.

  Nothing asks what a person who created it may do: the line is posted
  in their name even if they have left the space or may no longer post
  in the channel. **A bot's event answers to its token.** Creating or
  changing an event with a bot token records that token on the event
  (`scheduled_events.credential_id`; the last change's token replaces
  the first's), and the line is decided once, in the claiming
  transaction under the channel's lock, on everything as it reads then
  and with the token the event records then (`botMayPostNow`, as for a
  [reminder](#reminders)): the bot runs (not deactivated, its creator
  not deactivated), the token still exists and is the bot's, the
  channel is not a voice channel's chat while voice is off, the bot
  can read it and the token's bound still reaches it, it carries
  `messages.post`, and `messages.post_announcements` if the channel is
  an announcement channel then. Refused, the event is claimed with no
  line and nobody is told; the card stays as it is. Revoking the token
  clears the column (`ON DELETE SET NULL`, since people have answered
  the card), and a bot's event with no token recorded posts no line:
  that includes every event a bot made before this was recorded. Only a
  failed read (auth's port, the database) leaves the event for the next
  run.
  Unlike a reminder there is nothing to drop. A failure rolls
  the one event's transaction back, claim included, is logged, and the
  run goes on to the next and ends in an error naming how many failed,
  so it shows on the Diagnostics tab; the event is taken again at the
  next run. The job's counters are `event_starts_delivered`,
  `event_starts_skipped` and `event_starts_failed`. Timing is a
  reminder's ([Reminders](#reminders) → Timing): never early, normally
  within a fraction of a second of the start.
- **Who is told at the start.** The line is the channel's last message
  and is unread for everyone, its creator included: nobody's read
  marker moves, since nobody was at the keyboard, so no `ChannelRead`
  goes before it and both apps show it unread
  (`isPostedForAuthor` in `core/unreads.ts`, which `isOwnSend` asks for
  the "New messages" line).
  The notice is a mention and nothing else, so there is no activity
  kind, push subscription or notification setting of its own: the item
  sits with mentions, its actor is the creator and its preview is
  "Event starting: " and the title; a muted channel or space holds the
  alert and the push back, and do not disturb and "active elsewhere"
  apply as they do to any mention. Someone going raises the channel's
  [alert count](#alert-counts); the creator, when going, is among them,
  which is why the line writes them an item and `addressesMe` lets a
  start line count for its own author. Someone who is not going, or did not answer, gets
  the unread mark alone. Blocks follow the line's author: someone going
  who has blocked the creator gets no item, no push and no count
  (`writeActivity`, `CountAlerts`), which is accepted. Someone who answered
  and has since left the channel or the space is not named.
- **Editing** (`UpdateEvent`). Only the creator edits, where they may
  still post (`writableChannel` and the post policy, as `EditMessage`
  asks: a member whose channel has since become an announcement channel
  edits nothing, though they can still cancel; a moderator who is not
  the creator is `PermissionDenied` like anyone else), and only while
  the event is not cancelled and not
  over (`FailedPrecondition`). The request is the whole event as it
  should read afterwards, every field but the channel, checked as
  `CreateEvent` checks it and refused on the same fields, with two
  allowances (`editedEvent`). A start that is not being moved may have
  passed, so an event that is happening can still have its title,
  details, end and place changed; a start that is being moved must be
  after now, and is refused once the event's own start has come or the
  start job has claimed it (`started_at` set; `FailedPrecondition` on
  `starts_at`). And an event whose voice room was deleted may go on
  having no place. One rule is the edit's own: an end that changes must
  leave the event not yet over (`InvalidArgument` on `ends_at`), since
  ending an event early is a cancel, which tells the people going. A voice room is checked
  (`eventRoom`) only when the edit chooses it, not while it is kept.
  One transaction takes the channel rows (below), stamps the card,
  reads the card and the event again and judges the edit a second time
  on the rows it holds, by a clock read under the lock. An edit that changes nothing returns
  `errUnchanged`, so nothing is written, no seq is spent and nothing is
  published. Otherwise the title is written to the card's `content` by
  a query that leaves `edited_at` alone (`SetEventTitle`: the card is
  not an edited message), the event row is written and `revision` goes
  up by one. `started_at` is not touched: a start only moves while it
  is still null, so the start job reads the new time. Answers are kept.
  The card goes out whole as `message_updated` at the seq the edit
  took.
- **The change line.** An edit that changes the start, the end or the
  place posts exactly one `event_changed` row by the creator, after the
  card's stamp: the title, `time_changed` with the new start and end,
  `place_changed` with the new place, both when one edit changed both.
  A changed title or details posts none. Everyone who is Going and may
  read the channel now (`ListEventGoers`, read under the channel lock),
  except whoever made the change, is written to `message_mentions` for
  the line and gets what a mention gives: an Activity item, saved with
  the line (`recordMentions`), the badge and a push, with
  the preview "Event changed: " and the title, less anyone who blocked
  the line's author. The line marks the channel unread like any row
  that is not quiet, and its author's read marker moves to it
  (`postEventChange`, `publishEventChange`).
- **Cancelling** (`CancelEvent`). The creator cancels, or someone with
  `messages.moderate`, gated as `ClosePoll` is, and either only where
  they may still write. An event that is over, or cancelled already, is
  `FailedPrecondition`; one that is happening can be cancelled. One
  transaction locks the channel, reads the card and the event again,
  sets `cancelled_at` and `cancelled_by`, raises `revision`, stamps the
  card and posts a change line marked `cancelled` by the canceller,
  with the same mentions and the preview "Event cancelled: ". The card
  stays and goes out as `message_updated`; a cancelled event takes no
  answer and no edit and leaves `ListEvents`.
- **The two lines.** A start line (`eventStarted`) stores the title,
  the place and the start and end as they were (a line posted before
  the times were recorded has none, and never shows Join); a change line (`eventChanged`) stores the
  title, whether it is a cancel, whether the time and whether the place
  changed, and the new times and place. Both keep the title in `content`
  as well and the card in `reference_message_id`, and `recordEvent`
  refuses either about anything but a live card (`checkAbout`). A line
  is a snapshot, so it draws with no read of the card.
- **Deleting.** A card is deleted through `DeleteMessage`, by its
  creator or with `messages.moderate`. Its creator is refused while the
  event is upcoming or happening (`FailedPrecondition`,
  `eventCardDeletable`): they cancel it instead, which tells the people
  going. Once it is cancelled or over they delete it like any message.
  Someone with `messages.moderate` is never refused, the creator
  included when they hold it, and a card whose event row is missing
  deletes like any message. A delete takes the event, its answers
  (`TombstoneMessage` deletes the `scheduled_events` row, and the
  answers cascade from it), its pin and every row about it: its pin
  rows, its start line and its change lines (`kindsGoneWithMessage`),
  tombstoned in the same transaction as a poll's closing row is. Nobody
  is notified. Deleting the event's channel cascades through both
  tables, and nobody is notified of that either.
- **A deleted voice room.** `DeleteChannel` on a voice channel leaves
  the events that named it with no place and tells nobody. It reads
  which channels hold such events, and its transaction locks those
  channels and the room in id order, clears `voice_channel_id` on each
  event (`ClearEventRoom`), stamps each card with its own channel's
  next seq and deletes the room (`lockChannelForDelete`). After the
  commit each card goes out as `message_updated` to its own channel.
  `revision` does not change. An event that came to name the room in a
  channel the delete had not locked starts the delete over, up to three
  times; after that the foreign key (`ON DELETE SET NULL`) clears it
  with no stamp, and a client sees it on its next load.
- **Lock order.** `CreateEvent` and `UpdateEvent` with a voice room hold
  two channel rows: the event's channel, and the room `FOR KEY SHARE`,
  which is what the foreign key would take when the event row is
  written. They take them in id order (`lockEventChannels`), as the
  room's delete takes its rows, so neither holds one row while waiting
  on another the other holds (`seq.go`). A write that reaches a room
  after its delete is `NotFound` on `place.voice_channel_id`.
- **Retention.** The [retention sweep](#message-retention) leaves the
  card of an event that is not over, however long ago it was posted
  (`ListExpiredMessages` and `CountExpiredMessages`), and takes it with
  the rest once it is. The lines about it go by their own age.
- **Previews.** Wherever a row is shown as one line, a card reads
  "Event: " and its title, a start line "Event starting: " and the
  title, and a change line "Event changed: " or, when its data records a
  cancel, "Event cancelled: " (`previewOf`, which reads the row's `data`
  for that one kind; `ListActivityCards` and `GetPendingActivityItem`
  carry it as `message_data`). The title is shown exactly as typed
  (`typedAsIs`), and the Activity row highlights no handle in one
  (`splitPreview`).
- **Search** matches a card by its title and returns it with its
  answers. The details are not searched, nor the lines, which only
  repeat the title.
- **Reports.** A card is [reported](#reports) like a message. The case's
  copy is the title with the details under it (`eventReportText`), and
  `current_text` compares against the same joining of the two as they
  read now. A line is not reportable.
- **What the rows take.** All three refuse what every system row refuses
  (edit, reaction, thread, quote, link preview). The card is `pinnable`
  and `authorDeletes`, as a poll is; the two lines are neither, so only
  moderation deletes one. A refused write on a card says it is an event
  (`errEventRow`).
- **On web.** `/event` and Create an event in the composer's plus menu
  are a [slash command](#slash-commands) offered only in a space's text
  channel (`CommandPlace.spaceTextChannel`), never in a conversation, a
  voice room's chat or a thread; the words after it are the title. The
  form checks what the server checks before it sends
  (`core/eventForm.ts`), and lands a refusal that names a field on that
  field. The card works out its state (upcoming, happening now, ended,
  cancelled) from the times and the app's minute clock
  (`core/scheduledEvents.ts`, shared with mobile), offers Going and
  Can't go, and while live Join or Open link. Its creator edits it in
  the same form (Edit event; once it has started the start is locked)
  and cancels it; while it is upcoming or live they have no Delete,
  which the server refuses them. Whoever holds `messages.moderate`
  cancels and deletes anyone's; the delete confirmation says nobody is
  told. Whoever may report a message may report a card. Add to calendar
  (while upcoming or live) offers Google Calendar and Outlook, each a
  prefilled new-event page in a new tab, and a calendar file built in
  the browser, all from `core/eventCalendar.ts` (shared core, no server
  endpoint): the title, the start, the end (an hour after the start with
  none), the place and the details. A voice room is placed by its link
  in Stoop (the channel's share link), with "In the … voice room" at the
  top of the description; a room the reader cannot see is not placed.
  The file's UID comes from the card's id and its SEQUENCE from the
  event's `revision`, so a second download after an edit replaces the
  first entry in most calendars. Neither link format is a documented
  contract. A blocked person's card is hidden as their messages are; the
  two lines stay. The drawing is [web.md](web.md#the-message-list)'s.

## Reports

A member reports a channel message to the people who moderate its
space, the holders of `messages.moderate`, who remove the message or
dismiss the report. The code is `internal/chat/reports.go`,
`reports_sweep.go` and `queries/chat/reports.sql`
([permissions.md](permissions.md#reports) has who sees what).

Built: the server side; on web, reporting a message with an "Also block"
checkbox in the form, the Reports queue
in Space settings; on mobile, reporting a message
with the same checkbox in the form,
the Reports screen of a space's open cases (reached from the Reports
button under the space's name), the Activity row, the in-app
banner and the push ([mobile/README.md](../../mobile/README.md#reports)).
Closed cases are shown on web alone.

- **One case per message.** `message_reports` is the case and
  `message_report_filings` one row per person who reported it
  ([data.md](data.md#chat)). A partial unique index allows one *open*
  case per message, so a second person's report loses to the index and
  adds a filing to the first case; a report after a case closed opens a
  new one. The case keeps a copy of the message as first reported: its
  text and the names of its files, not the files. For an event's card
  the text is the title with the details under it.
- **Reporting.** `ReportMessage` takes a message id, a reason from a
  closed list of five and a note of up to 500 characters. It needs
  `messages.read` and the channel being one the caller reads, nothing
  more for a person; a bot's credential must carry `messages.report`
  too ([permissions.md](permissions.md#actions-asked-of-bots-alone)).
  It is refused for the caller's own message, a direct message
  (blocking is the answer there), a [system message](#system-messages)
  other than a [poll](#polls) or an [event](#events)'s card, and a
  deleted message. The same person
  reporting the same message again succeeds and changes nothing, and the
  answer is the same whether or not a case existed, so a reporter cannot
  learn that others reported it. The case and the filing are written in
  one transaction that takes the channel row first, which orders a
  report against a delete of the message: it lands before the delete or
  finds the message gone. Ten reports an hour per person
  (`internal/ratelimit`), then `ResourceExhausted`.
- **A block asked for with a report.** On web and mobile, both report
  forms have an "Also block {name}" checkbox, off by default
  ([web.md](web.md) → Reporting a message). Send report sends the
  report first and blocks only after it succeeds. It is the client's
  ordinary `BlockUser`, asked for by the reporter: the server ties nothing
  between a report and a block, and the report stands whether or not
  the block is taken. The wording and the rule for when to show the box
  (`reportOffersBlock`) are in `web/src/core/reports.ts`, for mobile
  to share.
- **The queue.** `ListMessageReports` pages a space's open or closed
  cases, newest first, each with its filings (who, which reason, the
  note, when), the copy, the author, the channel's name and, once
  closed, who closed it and how. `current_text` is set only while the
  message exists and its text differs from the copy: the author edited
  it since. `message_id` is sent only while the message exists and the
  caller can read its channel.
- **Closing.** `ResolveMessageReport` dismisses the case, or removes the
  message: the close and the [tombstone](#edits-deletions-reactions-replies)
  are one transaction under the channel row, and the channel hears the
  ordinary `MessageDeleted` (or `MessageUpdated` for a root kept as a
  placeholder). Closing a closed case succeeds and changes nothing, so
  two moderators acting at once both get an answer. Deleting a reported
  message in its channel, by its author or a moderator, or with its
  thread, closes its open case as removed by whoever deleted it, in the
  delete's own transaction.
- **The count.** `Space.open_report_count` is the space's open cases as
  the caller would list them, so without the cases about their own
  messages, for a caller whose `my_permissions` holds
  `messages.moderate`; it is zero for everyone else. `ListSpaces` and
  `GetSpace` fill it, as they do the caller's other counts; a broadcast
  and the answer to a change leave it zero.
- **Realtime.** `ReportsChanged` carries the space's id and nothing
  else, to the own topic of each member who moderates the space
  (`ReportModerators`: its admins, its owner and a server admin who
  joined, never a bot), when a case opens, gains a filing or closes
  ([realtime.md](realtime.md#serverevent)). Whoever wrote the reported
  message is left out ([permissions.md](permissions.md#reports)). It is
  published after the commit, and not at all for a call that changed
  nothing. Deleting a channel takes its cases by cascade and publishes
  it when open ones went, so the count is asked again. Clients refetch
  their spaces for the count and the list if it is on screen.
- **Account deletion** changes nothing here: the reports a person filed
  stay, their reporter shown as a deleted account. A
  kick, a ban or leaving changes nothing: a filing and an author
  outlive membership, as authorship does. Deleting the channel or the
  space takes its cases by cascade.

### Report activity

A report reaches each moderator through the [Activity](#activity) feed,
as the fifth kind, `report` (`report_activity.go`,
`ActivityKind.REPORT`), and so through the activity dot and push.

- **What the item is.** One `activity_items` row per open case per
  moderator (a deactivated one is not a moderator), pointing at the case (`report_id`) and the space. It
  carries the reporter as its actor and a 140-character preview made
  from the case's copy of the message (its text, else its first file's
  name), so an edit since does not show and a moderator outside a
  private channel reads only what was reported. `channel_id`,
  `message_id` and `thread_root_id` are empty on the wire and the row
  has no channel: a moderator outside a private channel gets no pointer
  into it. The live `ActivityItemCreated` is rendered from the same
  copy, read in the report's transaction, so a filing that joins a case
  after an edit still sends what was first reported. Once the retention
  sweep has emptied the copy
  ([Report retention](#report-retention)) the preview is empty.
- **Who gets one.** `ReportModerators`, the same people
  `ReportsChanged` goes to (the space's admins, its owner, a server
  admin who joined), less the person filing and less the message's
  author. A server admin who has not joined gets none. Someone who
  becomes a moderator later gets an item at the case's next filing, not
  for the cases already open; the count shows them those.
- **Its own path, not `writeActivity`.** `writeActivity`'s rules are about reading a
  channel, and none of them apply: a moderator who blocked the reporter
  still gets the item (and a later block leaves it:
  `DeleteActivityForBlocked` skips reports), channel membership is not
  required, and the item is never `muted`, whatever the moderator muted.
  Do not disturb holds the banner and the push as it does for any item.
  There is no setting for it. The item is written in the report's own
  transaction, under the channel row, so it is ordered against another
  filing and against the case closing.
- **A later filing refreshes, and does not announce.** The first filing
  a moderator hears of creates their item and publishes
  `ActivityItemCreated`, which is what push hears. Another person's
  filing on the same case updates the item while it is unread: the
  newest reporter and time, **under the same id** (unlike a
  conversation's or a thread's entry, which takes a new one), so a
  client's copy, `MarkActivityRead` and a push still waiting to be sent
  all keep pointing at it, and it keeps its place in the feed. No
  `ActivityItemCreated` is published for it, so nothing is pushed or
  bannered twice. An item the moderator already read is left exactly as
  it is, and stays read. A moderator who files a report themselves gets
  no item for it and keeps, untouched, the one an earlier filing gave
  them. The same person reporting again changes nothing.
- **Closing deletes it.** Every moderator's item for a case, read or
  not, is deleted in the statement that closes the case
  (`CloseMessageReport`, `CloseReportsOfDeletedMessages`), so every way
  of closing does it: a dismissal, a removal, and the message deleted in
  its channel by its author, by a moderator or with its thread. The
  foreign key takes the items when the case itself goes, with its
  channel or space. Nobody is sent to a case that is already handled.
- **Only a moderator is pushed it.** What push asks
  (`GetPendingActivityItem`) admits a report item only while its holder
  moderates its space by `ReportModerators`' rule (a member whose role
  is admin or owner, or a member who is a server admin; a bot's role is
  neither). So an item is never pushed past the role, whatever left its
  row behind (a server admin who stops being one, a role change racing
  the report).
- **Losing the role deletes it.** Leaving the space, a kick or a ban
  deletes the person's report items for it (`removeMember`), and so
  does `SetMemberRole` when it leaves the person outside
  `ReportModerators`. This is tidying behind the
  rule above; a row it misses is never pushed and goes when its case
  closes.
- **An empty preview is not a deletion.** A report item whose copy the
  retention sweep emptied has no preview, and a client shows no preview
  line for it rather than "Message deleted".
- **How clients keep up.** A refresh and a close send no activity event.
  Both send `ReportsChanged` to every moderator, and a client fetches
  the feed again on it. Reading is the feed's own: opening the row or
  Mark activity read; no channel or thread marker reads a report.
- **Push.** A report is pushed like any item, to a device whose
  subscription lists the kind, and says who reported a message and in
  which space, never the message's text
  ([push-payload.md](push-payload.md)).

A report of a person reaches the server's admins the same way, as the
sixth kind, `user_report` (`user_report_activity.go`,
`ActivityKind.USER_REPORT`). It follows the rules above, with these
differences:

- **What the item is.** One row per open case per admin, pointing at the
  case (`user_report_id`) and nothing else: no space, channel or message,
  and no preview. Its actor is the latest person to report. It never
  names the person reported, so their name never reaches a device's
  notification store; the admin opens Reports to see whom.
- **Who gets one.** `UserReportAdmins`, the same people
  `UserReportsChanged` goes to (every active server admin), less the
  person filing and less the person reported. Written in the filing's
  transaction, which holds the case row.
- **Refresh and close** as above: a later filing by someone else
  refreshes an unread item under the same id with no event, and
  `CloseUserReport` deletes the items in the statement that closes the
  case (dismissed or deactivated). The foreign key takes them when the
  case goes (the retention sweep); the account's deletion leaves the
  case and its items for an admin to close. Blocks leave it,
  and it is never muted.
- **Only an admin is pushed it.** What push asks
  (`GetPendingActivityItem`) admits a person report item only while its
  holder is an active server admin. An admin who steps down stops
  hearing of theirs; nothing deletes them.
- **How clients keep up.** Clients fetch the feed again on
  `UserReportsChanged`. Web shows the row as "reported a person", with
  the server's name and Reports, and opens the server admin's Reports.
- **Push** carries the reporter alone: the device titles it "{reporter}
  reported a person" and names the server itself
  ([push-payload.md](push-payload.md)).
- **Known and accepted.** A mobile app from before this kind mishandles
  the item: with no space it takes it for a direct message, previews it
  as "Message deleted", opens an empty direct message on tap, and counts
  it in the Activity unread badge. It is never pushed one, since it
  never asks for kind `6`. The mobile app handles the kind from the
  release that carries the server admins' Reports screen (STOOPMOBIL-126).

### Person reports

A person reports another person, from that person's profile, to the
server's admins (the holders of `instance.users.manage`, not a space's
moderators), who deactivate the account or dismiss the report. The code
is `internal/chat/user_reports.go` and `queries/chat/user_reports.sql`
([permissions.md](permissions.md#person-reports) has who sees what).

Built: the server side, and each admin's Activity item and push
([Report activity](#report-activity)); the web's Activity sidebar does
not list it. No web or mobile screen to report or review yet.

- **One case per person at a time.** `user_reports` is the case and
  `user_report_filings` one row per person who reported them in it
  ([data.md](data.md#chat)). A partial unique index allows one *open*
  case per person; a second person's report joins it, and a report after
  the case closed opens a new one. Nothing is copied: the case points at
  the account.
- **Reporting.** `ReportUser` takes a user id, a reason from the same
  list of five and a note of up to 500 characters, checked as
  `ReportMessage` checks them. Any signed-in person may report anyone
  whose profile they can open: blocks and shared spaces play no part.
  Refused for the caller themselves and for a bot (`FailedPrecondition`),
  for a bot's own token (`PermissionDenied`), and for an unknown or
  deleted account (`NotFound`). An account already deactivated is
  answered as any other and nothing is written, so the caller does not
  learn its state. The same person reporting again while the case is
  open succeeds and changes nothing, and the answer never says whether
  anyone else reported them. A filing that joins a case locks the open
  case (`LockOpenUserReport`), so it lands before a close or finds the
  case closed and opens a new one. It shares message reports' limit:
  ten an hour per person across both kinds, one bucket.
- **The queue.** `ListUserReports` pages the server's open cases, newest
  opened first, or its closed cases, newest closed first (`closed_at`,
  then id), so a case that opened long ago and closed today heads the
  closed list; `before_id` pages in the same order, from that case's
  own closing time. It leaves out the cases about the caller. Each carries
  the person as an admin needs them (name, avatar, member since, owner,
  admin, deactivated now), the filings, who closed it and how, and what
  came before about the same person in the last 90 days: their earlier
  cases (opened before this one) closed in that time, by outcome, and the
  reports of their messages filed in that time, across every space, by
  where each stands. One query for the page.
- **Closing.** `ResolveUserReport` locks the case and reads it. On an
  open case, dismiss closes it; deactivate deactivates the account first,
  through chat's `AccountDeactivator` port, auth's deactivation with
  every refusal it makes (the owner, the last active admin), and then
  closes the case, in the transaction that holds the lock. A refusal is
  returned and the case stays open. An account deactivated already (from
  the Accounts page, or by a try whose close or revocation failed) keeps
  its deactivation time and has its credentials revoked again
  ([identity.md](identity.md#accounts)). On a closed case, the outcome it closed with
  succeeds and changes nothing; the other answers `FailedPrecondition`
  ("another admin already closed this report") and changes nothing, so
  an admin on a stale view never deactivates on the strength of a
  dismissed case. Two admins at once take turns on the lock, and the
  second gets one of those answers. The lock is taken with `NOWAIT`: the
  second lets go of its connection and tries again every 100 ms for up
  to ten seconds (then `Aborted`), since waiting while holding one could
  starve the first, which asks the pool for another to deactivate. An admin may close a case they filed.
  A case whose account is deactivated from the Accounts page stays open
  and says so (`subject.deactivated`); nothing closes it by itself.
- **Realtime.** `UserReportsChanged` carries nothing, to the own topic
  of each active server admin (`ServerAdmins.ActiveAdminIDs`, less the
  people the cases concerned are about) when a case opens, gains a
  filing or closes, and when an account is deleted, since a case about
  it now reads differently
  ([realtime.md](realtime.md#serverevent)). Published after the commit,
  never for a call that changed nothing. Hooks never hear it.
- **Account deletion** deletes nothing here. The filings the person
  made stay, their reporter shown as a deleted account. The cases about
  them stay too, open ones in the queue: `subject.deleted` says the
  account is gone (it is deactivated with it, for good), and an admin
  closes the case either way. A deleted account is never reported
  anew.

### Report retention

A closed case is deleted 90 days after it closed, with its filings, by
the `sweep_reports` job, hourly ([runtime.md](runtime.md#background-work)).
The same holds for a closed [person report](#person-reports), in the
same job. The period is fixed. An open case is never swept, however long
it waits.

A case also must not keep a message past the server's
[message retention](#message-retention). When that sweep hard-deletes a
reported message the case stays, open or closed, with `message_id` gone
`NULL` by its foreign key, and the sweep empties the case's copy in the
same transaction: `snapshot_text` and `snapshot_files` both, since a
file's name is part of what was posted. What is left is who wrote it,
when, where, and who reported it and why.

## Edits, deletions, reactions, replies

Anything that adds to or changes what other people see — send, edit,
react — is authorised the same way, through `writableChannel`
(`accessChannel` plus the block rule in a DM). Authorship is not an
authorisation: a kicked or banned author is still the author of what they
wrote, and an edit republishes the message and fetches its links. Deletion
is the deliberate exception: your own message is yours to retract, and
taking something back is not the thing a block or a ban is protecting
anyone from.

- **Edits** set `messages.edited_at` and republish the message as
  `MessageUpdated`. The same event carries link previews when they arrive,
  so clients need one update path rather than two.
- **Deletions** leave a tombstone (`internal/chat/tombstones.go`): one
  path for a top-level message, a reply and a root, in one transaction
  that takes the channel row first. The row keeps its id, place and
  `reply_to_message_id`; `deleted_at` is set, the text goes, and its
  reactions, attachments, mentions, link rows, pin, activity items and,
  for a poll, votes are
  deleted with it, and its pin rows and a poll's closing row become
  tombstones too ([System messages](#system-messages) → Pins,
  [Polls](#polls) → Deleting), the files through the
  `FileDirectory` port once the transaction has committed. The row is stamped like any other write, so
  the channel log carries the delete. Nobody is shown it afterwards — not
  the channel or thread pages, `around_id`, search, pins or the channel's
  newest message — except a root whose thread still has live replies,
  which the channel shows as a placeholder ([Threads](#threads)); any
  other tombstone answers every RPC as a message that does not exist.
  Clients hear `MessageDeleted`, carrying the tombstone's `seq`, where a
  row used to vanish, and `MessageUpdated` with `deleted` set for a
  placeholder; the events keep their kinds because outgoing webhooks
  forward them ([realtime.md](realtime.md#serverevent),
  [channel-log.md](channel-log.md)). A delete also closes an open
  [report](#reports) of the message, as removed by whoever deleted it.
  Only the retention sweep hard-deletes message rows. `messages.moderate` covers
  other people's; your own are always yours, except a
  [system message](#system-messages), which only `messages.moderate`
  deletes, whoever caused it, unless it is a [poll](#polls).
- **Reactions** are `(message_id, user_id, emoji)`, the emoji a
  Unicode one or a custom emoji's token ([Custom emoji in messages and
  reactions](#custom-emoji-in-messages-and-reactions)). `ToggleReaction` is
  idempotent by construction — the primary key decides whether it is an
  insert or a delete — and publishes `ReactionsChanged` with the message's
  full reaction set rather than a delta, because a delta that arrived out
  of order would leave a wrong count on screen forever.
- **Replies** are a nullable `reply_to_message_id` and must point within
  the same channel (and the same thread or timeline, see
  [Threads](#threads)). The response carries a `ReplyRef` — the parent's
  author, a plain-text excerpt, and its first attachment's name — so the
  quote renders without a second fetch. A [clip](files.md#clips) is named
  by its kind and length ("Voice clip, 0:42") in place of its file name,
  here and in every other preview (activity, push, thread references).

## Threads

A thread is the replies under one top-level message, its root. A reply
is a message with `thread_root_id` set and `in_channel` false, so it is
in the root's thread and not in the channel's timeline
([data.md](data.md)).

- **Sending.** `SendMessage` with `thread_root_id`. The root must be a
  top-level message in the same channel and not a placeholder. One
  level only: a reply can't be a root. An announcement channel has no
  threads, for admins too (`threadRootFor` in `chat/threads.go`).
- **What a reply leaves alone.** The channel's `last_message_id` and the
  author's channel read marker, so a thread reply neither bolds the
  channel nor marks it read. It moves the author's thread read marker to
  their reply.
- **The summary.** Each send updates the root's `threads` row in the same
  transaction (`RecordThreadReply`) and publishes `ThreadChanged` with the
  whole summary, not a delta, as `ReactionsChanged` does.
- **Also send to channel.** `also_send_to_channel` with `thread_root_id`
  saves one reply with `in_channel` true, so both timelines page it. It
  does what a channel message does to the channel (newest message, the
  author's read marker) and what a reply does to the thread. It carries
  `thread_root` (the root's author and excerpt, only the id once the root
  is a placeholder) for the line saying which thread it answers.
  Deleting it recomputes the channel's newest message as well.
- **Quotes.** A quote-reply inside a thread may quote its root or another
  reply in it; a channel message may only quote messages in the channel.
- **Paging.** `ListMessages` with `thread_id` pages the replies with the
  same `before_id`, `after_id` and `around_id`. `around_id` on a reply
  without `thread_id` centres the channel on its root and names the
  thread in `thread_root_id`, so a `?m=` link to a reply opens in one
  round trip.
- **Pins.** A reply in a thread can't be pinned yet.
- **Activity.** A reply tells the people in the thread (below) who
  haven't muted it and are still in the space or conversation, after
  mentions and quote-replies (one item per person); in a group
  conversation a reply sent only to the thread tells nobody else
  ([Activity](#activity)). It is a
  `thread_reply` item, one per reply
  ([One item per message](#one-item-per-message)), grouped by thread
  root when Activity is listed, a conversation's thread as a space's:
  its card is on Threads, and its items are read by its own marker, not
  the conversation's, except that in a conversation a reply also sent to
  the timeline is read by seeing it there, and the thread's marker
  crosses a leading run of such replies ([Reads and
  unreads](#reads-and-unreads)). A thread mute stops them, and a mention
  or a quote-reply in the muted thread with them, as a channel's mute
  does. It counts on the Activity pill and in the summary's "new"
  count, and in a conversation on Messages
  ([Alert counts](#alert-counts)), but no red badge on the channel or space, whose `alert_count`
  counts what is addressed to you; a mention in a thread, or a reply to
  your message there, still does until the thread is read or the item
  is read in Activity. Activity items and
  search results carry `thread_root_id`, so the client can open the
  thread.
- **Who is in a thread.** Its root's author, everyone who replied, and
  everyone @mentioned by name in the root or a reply (`@channel` and
  `@here` don't count). In a conversation of two, both people are in
  every thread there, wrote or named or not: a reply there is addressed
  to the other person whatever it says. Nothing stores it:
  `ThreadViewerStates` and `ThreadParticipants` work it out from the
  messages and the conversation's members, so there is no follow to
  join or leave.
- **Mutes and read markers.** `thread_mutes` and `thread_reads` mirror
  `channel_mutes` and `channel_reads`. A mute stays until it is undone;
  replying doesn't undo it. `ListMessages` fills the caller's
  `participating`, `muted`, `unread_count` and `at_you` into each root's
  summary (`addThreadViewerStates`); `ThreadChanged` never carries them,
  since every viewer gets the same event. `unread_count` counts others'
  replies after the marker, and is 0 unless the caller is in the thread
  and hasn't muted it. `at_you` is the thread's Activity card's: an
  unread `mention` or `reply` item of the caller's in the thread, or in
  a direct message any unread item, read
  from the items themselves so the line and the card agree; it is false
  while `unread_count` is 0. Reading the thread reads those items
  (`MarkThreadActivityRead`), and reading the card in Activity clears
  `at_you` but leaves the count. `SetThreadMuted` and `MarkThreadRead` tell the
  person's devices with `ThreadMuted` and `ThreadRead`. A read can stop
  short of the newest reply (`reply_id`), so `ThreadRead` carries the
  reader's `unread_count` and `at_you` as they stand once the read
  commits, worked out in its transaction with the query pages use
  (`threadReadsAfter`); every `ThreadRead` does, the author's own reply's
  and Mark all read's included, with `root_seq`, the root's seq the
  count is as of. Each device, the reading one too, sets the thread line
  from it instead of clearing it, unless it already holds a reply past
  that seq ([realtime.md](realtime.md)); then it asks the server for the
  root's line (`ListMessages` around it, limit 1), web from
  `api/threads.ts` and the mobile app from its channel engine
  (`threadRechecks`, `threadLookedUp` in `core/channelScreen`). The
  mobile app asks the same way when an item about a reply in a
  conversation's thread arrives, since who is in a thread there and what
  is at the reader are the server's to say.
- **Deleting a reply** tombstones it and recounts its root's summary
  over the live replies, under a lock on the `threads` row so a
  concurrent send's increment and the recount can't miss each other. The
  root is stamped too, since its summary changed, and the channel hears
  `MessageDeleted` with the thread's root and then `ThreadChanged`.
  Nothing counts a deleted reply any more: not the summary's count or
  recent authors, not who is in the thread, not a thread's unread count.
- **Deleting a root** with live replies leaves it shown as a
  placeholder: the tombstone (no text, attachments, previews, reactions,
  mentions, pin or activity) stays in the channel with its summary, and
  its thread still opens. Clients get `MessageUpdated` with `deleted`
  set. Edits, reactions, pins, quotes and new replies on it are refused;
  a quote of it reads like a quote of a deleted message. Each handler
  checks that before its transaction, and a delete can commit in
  between, which no foreign key stops now that a delete is a tombstone:
  so a reply's send and a pin read the row again once they hold the
  channel row (`liveMessage` in `chat/tombstones.go`) and refuse the
  same way, spending no seq; a thread mute is written only for a root
  still shown and `ListThreadMutes` lists only those; and the activity
  inserts write nothing for a message that is a tombstone by the time
  the send records them. When its last
  live reply goes the summary row is dropped and the placeholder is
  hidden with it — stamped again, its thread mutes and read markers
  deleted, `MessageDeleted` published for the reply and then for the
  root. A root with no replies is hidden at once, as a hard delete was.
- **Delete thread** (`DeleteThread`) is moderation: `messages.moderate`
  in the space, never in a DM. It is the bulk form of the same path: the
  live replies and then the root become tombstones in one transaction,
  each with its own seq, the summary is dropped, and the channel hears
  one `MessageDeleted` for the root.

## Direct messages

A DM is a channel with `space_id IS NULL`, `kind = 3`, its participants in
`dm_members`, and `dm_key` — every participant's id, sorted and joined —
carrying a `UNIQUE` constraint. That key is the whole model:

- **A conversation *is* its people.** `OpenDirectMessage` takes a set of
  user ids and is idempotent for any size: the same people always open the
  same conversation, whoever asks and in whatever order, because the
  second insert loses to the constraint rather than to a check that could
  interleave. There is only ever one conversation with a given set, and a
  subset is a different conversation — you and ada are not the three of
  you.
- **Membership never changes.** Nobody can be added and nobody can leave,
  so the key can never become a lie. Two people or ten, it is one rule
  with no special case, and `DirectMessage.participants` can be counted to
  tell a pair from a group.
- **Ten participants**, the caller included (`maxDMParticipants`). Past
  that the thing being asked for is a space. The cap bounds one
  conversation, not how many exist — what bounds *that* is the eligibility
  rule below, and rate limiting if an instance ever needs it.

- **One participant is your own notes.** `OpenDirectMessage` naming nobody
  (or only the caller, who is always in it) opens the conversation whose
  key is the caller's id alone: one per person, by the same constraint.
  It is not a special kind of channel and nothing in the server asks
  whether a conversation is one. The rules below just come out empty: no
  space needs sharing because there is nobody to reach, no pair can be
  blocked, and a message alerts nobody because `recordActivity` never
  tells the author. A reminder set there alerts its owner, as one
  set in any conversation alerts everyone in it. Clients tell it by
  counting `participants`.

DMs have no manager: they are never renamed, reordered or deleted, and each
person deletes only their own messages. Mentions resolve against
participants; `@channel` and `@here` are plain text.

**Who may open one:** people who share a space, an instance admin with
anyone, or anyone with an active instance admin — checked between the
caller and each person named, so a group holding an admin and a stranger
is refused for the stranger. It follows that
a conversation can hold two people who share no space, introduced by
somebody who shares one with each; that is what an introduction is.
Nothing else about instance admins reaches into DMs — see
[permissions.md](permissions.md) for the boundary and its honest limits.
`ListDirectMessageCandidates` is the shared-space part of that rule as a
list, for the picker, without bots and deactivated accounts; the admins
anyone may write to are `ListInstanceAdmins` ([permissions.md](permissions.md)).

**Blocks are the whole safety story**, since nothing can be left. One rule,
two people or ten: a conversation holding somebody you blocked cannot be
started, cannot be written in, and is not listed for you. The write refusal
is symmetric — `dmBlocked` refuses both sides — but the *hiding* is only
the blocker's own view, because making the conversation vanish for the
blocked person would tell them they had been blocked, which a block
deliberately never does.

Opening one checks **every pair**, not just the caller's: a conversation
two of its people could never speak in would be worse than a refusal. The
cost is stated rather than hidden — the caller can infer that two *other*
people have blocked each other, since they can message each of them alone.
Deliberate, and the smaller of the two harms. None of the refusals names
anybody: "this person" is used only where there is exactly one other, and
a group says "these people" or "this conversation" instead.

Blocking also **deletes the blocker's existing alerts** from that person
and from every conversation they are in (`DeleteActivityForBlocked`), not
just stopping new ones. An item left behind would be a feed entry, and a count on the
Activity pill, pointing at a conversation that is no longer in the list —
nothing to open and no way to clear it. Unblocking restores the
conversation and all its messages; it does not bring the alerts back.

**A one-to-one conversation with a deleted account is read-only.** Once
the other person deletes their account, `writableChannel` refuses
everything it gates for the person left (send, a reply in a thread
included, edit, react, a poll, a reminder) with `FailedPrecondition`: nobody is left to read it. What was
said stays readable, and each person still deletes their own messages.
No new conversation is opened with a deleted account either:
`OpenDirectMessage` answers as for an unknown id (`dmTargets`). A group is unaffected, since the others still read it. A
deleted person's own notes are deleted with the account
([identity.md](identity.md#deleting-your-account)).

**So is one with a deactivated account, while it is.** The same check
(`refuseInactivePair`) refuses with its own sentence, "this account is
deactivated, so the conversation is read-only", and the conversation is
writable again the moment the account is reactivated. `OpenDirectMessage`
still opens a conversation with a deactivated person that exists, so it
can be read, and refuses a new one with `FailedPrecondition` ("you can't
start a conversation with a deactivated account"). A client tells the
case from `MessageAuthor.deactivated` on the participant.

**Closing is list grooming, nothing more.** `SetDirectMessageClosed` sets `closed_at` on the caller's own `dm_members` row, and only theirs: the
list hides it, the badge stops counting it, and a link to it still
resolves. Nobody else's list changes, because membership never does. The
next message in the conversation clears the flag for everyone who had
closed it (`reopenDM`) and tells them the way a new conversation is told,
with `ChannelCreated` on their topic, muted or not. Opening the same set of
people again also puts it back for the caller. Mute keeps its own meaning:
whether an arrival is noisy, not whether it appears.

**The rail's Messages badge counts items, not conversations.** It sums
each row's number over the list (`dmUnreadTotal`, `dmUnreadCount`), so
the badge is always the sum of the numbers beside it, and a row has one
state: a number, and bold with it, or neither; the marker does not bold
it. The web does no arithmetic on a conversation's count: no event moves
it, and the list is fetched again, at once for a read and otherwise
debounced like Activity's, when the
server says the reader's items there changed (`ActivityItemCreated` for
an item with no space, `ActivityRead`, a conversation's `ChannelRead`
and `ThreadRead`, a `ChannelMuted` or `ThreadMuted` there, and a
message deleted there, a root left as its thread's placeholder
included). Its marker still moves on the client, for the New line and
where it opens. A conversation's `alert_count` is always 0 ([Alert
counts](#alert-counts)): every message there is addressed to the reader,
so `unread_count` is the number, and it is the reader's unread
activity items there, its threads' included: what the red counts in
spaces count, so reading a card in Activity lowers it as opening the
conversation does. Reading the direct messages or Threads all at once
in Activity also moves the markers of what it read (Activity → Mark
all read), so the conversation opens past it.

On the web, `spaceId === ""` is the DM signal. `ChannelView` renders a DM
from `/dm/$channelId` with an empty space; `api/dms.ts` holds the `["dms"]`
list and `usePeople`, which hands the timeline, composer and reaction
tooltips a DM's participants *in the shape of members*, so those components
never learn there are two kinds of channel either. A group has no name, so
`dmTitle` makes one from the people in it ("ada, bea and 2 others") and
`AvatarStack` makes a face from the first two. A person's own notes
(`dmIsNotes`: one participant) are titled with their name and "(you)"
and carry their own presence dot, without the handle beside the title. They are opened with Your notes, a button of
its own above the people in New conversation, or with Message on your
own profile card. You are never a row among the people to pick: you are
in every conversation already, and a row for you would read as someone
to add to a group.

## Link previews

URLs in a message — the first three distinct ones, taken from the content
with fenced and inline code stripped out first, each at most 2048
characters — are recorded in `message_links` at send time. A worker then fetches each one's Open Graph
metadata through chat's `Unfurler` port (`internal/unfurl`), stores the
preview image through the `PreviewImages` port (files, kind
`link_preview`, re-encoded and bounded like every other image), and
republishes the message as `MessageUpdated`. A link straight to an image
is a preview of just that image. An animated GIF is written again frame
by frame and stays animated, at its own size rather than fitted, since a
frame that paints part of the canvas cannot be scaled on its own.

A card can be removed for everyone with `DismissLinkPreview`, by whoever
may delete the message: its author, or a moderator outside DMs. It takes
any link in the message's content. The `message_links` row stays, marked
`dismissed`, so an edit that keeps the link keeps the card gone and
doesn't fetch it again. A link with no row — sent while previews were
off, or past the first three — gets one, dismissed, and nothing is
fetched for it; an edit keeps it as long as the link stays, with
previews on or off. The message lists its dismissed links in
`dismissed_link_urls`, which is how a reader's app knows to leave out
the cards it draws itself (below).

Previews are cached per URL in `link_previews` for a week and shared by
every message linking it. **Failures are cached too**, so a dead link isn't
retried once per message that mentions it.

The phone draws the cards as web's row does
(`mobile/src/components/LinkPreviews/`), under the words and the files
and not on the menu's card, by rules shared in `core/linkPreviews.ts`,
which web's `LinkPreviews` uses too: which cards show (`shownPreviews`:
the server's, in the message's order, less a link to a message on this
server), a card's shape (`previewShape`: the image alone when there is
no title, landscape from 1.3 times wider than tall) and its first line
(`previewSite`: the site's name, else the host without `www.`). A
browser sizes the image from the file; React Native needs the size up
front, so `layout.ts` works it out from the size the server measured,
as a browser lays out `link-previews.css`, and an image the server gave
no size for is the thumbnail. The card is one link element, a tap opens
the address, a long press is the row's, and the × shows without a hover
for whoever may remove the card, behind the system's confirm.

### Links to messages

A link to a message on this server shows the message instead of a card
for the page (`components/LinkedMessages`). The reader's own app fetches
it with `ListMessages`, so a reader who can't read the message gets no
card, and each reader sees it as they would in its channel. The card is
a preview: the words clamp to two lines, images show as small squares
under them (up to four, from their thumbnails where the server made
one), and other files are left out; a message with neither words nor
images names its first file, as a reply strip does. The app shows none
for a private channel or a direct message, even to someone in it. The link preview setting does not apply: nothing outside
the server is contacted.

Whoever may remove a preview may remove this card, with the same × and
confirm. It goes through `DismissLinkPreview` for every link in the
message that leads to that message, and the card stays away while any
of them is in `dismissed_link_urls`. The app draws cards for the first
three messages linked (`core/linkedMessages.ts`); a removed one is not
replaced by a fourth, as with previews.

A link pasted bare, with no words of its own, reads in the message as
who said it and where — "Casey Nolan in #general" behind a speech bubble
(`components/MessageLink.tsx`), with the address on hover. It follows
the card's rule, so until the message loads, and wherever no card would
show, the address shows as written. A link given words in Markdown keeps
them. The phone draws no card for such a link and shows the address as
written, opening in the browser; reading it as who said it and where
waits on the channel screen landing on a message (STOOP-520).

### The server fetches, never the reader's browser

A preview card never contacts the linked site. This is a privacy property —
reading a channel does not tell every site linked in it that you read it —
and it makes Stoop an HTTP client for arbitrary URLs on members' behalf,
which is a serious thing to be. So the fetcher:

- speaks **http(s) only**;
- **resolves DNS, rejects private, loopback, link-local, CGNAT and
  multicast ranges, and dials the checked IP** — so a name that resolves
  differently the second time cannot rebind onto a local address;
- **re-checks every redirect** against the same rules;
- reads the first `link_preview_html_mb` megabytes of a page (else
  `STOOP_LINK_PREVIEW_HTML_MB`, else 2) and refuses an image over 5 MB,
  the cap chosen by the Content-Type the server announces;
- **never uses an environment proxy**, which would otherwise route the
  whole defence around itself.

### Through a proxy

A fetch shows the linked site the server's own address, which is a home
address for many operators and which any member can collect by posting a
link to a site of theirs. With `link_preview_proxy` set (else
`STOOP_LINK_PREVIEW_PROXY`), the server contacts nothing but that SOCKS5
proxy:

1. the name is looked up over HTTPS at `STOOP_LINK_PREVIEW_RESOLVER`, a
   public resolver, **through the proxy**. A lookup made by the server
   itself would reach the site's name server from the operator's
   resolver;
2. every address in the answer is checked as a direct fetch's would be;
3. the proxy is asked to connect to **the address checked**, never to the
   name, so there is no second lookup to answer differently.

The guard is therefore as exact as without a proxy, wherever the proxy
runs. A proxy or resolver that is down fails the fetch; nothing falls
back to a direct one. SOCKS5 without credentials is the only kind taken.

`STOOP_UNFURL_ALLOW_PRIVATE` relaxes this for development and for the
browser spec, which serves its own page to unfurl. It is logged loudly at
startup, because it is exactly the setting that turns the server into a
probe of the operator's LAN.

Previews are **off unless turned on**: the `link_previews` setting, else
`STOOP_LINK_PREVIEWS`, else off, because every fetch shows a linked site
the server's address. Links posted while it is off are not recorded, and
cards already fetched stay. A server that had accounts before this
default has the setting saved as on at its first start with it
(`KeepLinkPreviewsOn`), so an upgrade takes no cards away.

# Voice, video, and screen share

**Stoop never proxies media.** That single sentence explains most of this
document. Voice and video are WebRTC between the browser and a LiveKit
SFU; the Stoop process mints a token, proxies the signaling socket, and
otherwise stays out of the path.

The consequence is stated up front because it has bitten every operator who
skipped it: **a front door that only carries HTTP gives a silent room.**
Chat works, the voice channel populates, and nobody can hear anybody, until
a reachable TURN relay is configured. See "Front doors" below and
`docs/self-hosting/voice.md`.

Voice is optional. With `STOOP_LIVEKIT_URL` unset or `STOOP_VOICE=false`,
Stoop is a text-only chat server that ships one binary and needs no
sidecar. See [Turning voice off](#turning-voice-off).

## Joining

`JoinVoiceChannel` is the whole server-side surface. It:

1. Refuses immediately if voice is not configured.
2. Checks **membership before channel kind**, through
   `voice.ChannelDirectory` (backed by chat) — so a non-member gets
   "not a member" for every channel id and cannot probe which ones exist.
   The credential gate ran first: the procedure needs `voice.join`, and
   chat's membership answer honours a credential's bounds.
3. Looks up the display name through `voice.UserDirectory` (backed by
   auth), because LiveKit shows a participant name to other participants.
4. Mints a short-lived room token.
5. Returns the signaling path, the token, and any ICE servers.

The response's `livekit_url` is an **origin-relative path** (`/livekit`),
not an absolute URL. The client resolves it against the page origin, so
`ws:` follows `http:` and `wss:` follows `https:` with no configuration and
no way for a saved absolute URL to go stale behind a changed hostname.

## Tokens

LiveKit access tokens are plain HS256 JWTs carrying a `video` grant. Stoop
mints them with the standard library (`internal/voice/token.go`) rather
than depending on `livekit/protocol` for a single claim struct and its
dependency tree. The room-management calls below are authorized by the
same tokens with a different grant, so they did not flip that trade.

- **Room = channel id. Identity = user id.** No mapping table, no
  reconciliation, and a room that stops existing when its channel does.
- **TTL is 90 seconds**, and it covers negotiation only. The client opens
  its microphone *before* it asks for a token, so the human-paced part of
  a join — a first-time browser's permission prompt, which a person can
  sit on for as long as they like — happens outside the token's life.
  Mint first and the TTL would have to be long enough for someone to go
  and find the button.
- The grant permits publishing **any source**, which is why video and
  screen share need no separate token, no separate RPC, and no additional
  server-side concept.

## Devices

The voice bar (`components/VoiceBar`) is, from the top, a status row
with Disconnect beside it, then the shared toggles as one row of
tiles. The toggles are `components/VoiceActions`, which the stage's
`StageBar` renders too, so the two bars never drift: its `layout` prop
is `"tiles"` in the sidebar and `"row"` on the stage, where the pill of
icon buttons sits on video and carries the stage's extras and the
hang-up last. The sidebar draws its own Disconnect, a tile the height
of theirs apart from the toggles, as the one action that ends the call.

The pill, and the name plates on the tiles, are drawn in fixed on-video
colours (`--on-video-*` in `tokens.css`) rather than the theme's: video
is dark whatever the theme, and a light theme's text, hover and scrim
put dark glyphs on a grey wash there. The stage's own ground, the
avatar tile's ground and the speaking ring sit on the page rather than
on video and stay themed; the avatar tile's name plate is on-video like
every plate, so the tiles of a mixed stage match.

The devices are picked the same way in both bars: a caret beside the
camera button opens the camera menu, one beside the mic button the
microphone menu (`components/DeviceMenu`), and the volume button's
panel opens with the outputs where `canChooseOutput()` (Voice volume,
below); there is no speaker caret, and the volume is one button. In the
sidebar the tiles read

```
[cam|^] [mic|^] [share] [deafen] [vol]
```

the camera and the mic each a 36px tile joined to a 20px caret past a
hairline, the other tiles sharing what is left of the row (about 30px
each in the 244px sidebar). The menus are the stage's, 340px wide,
fixed above the caret and free to reach past the sidebar.

The lists come from `hooks/useDevices`, which lists what LiveKit's
`getLocalDevices` returns and shows the device the room publishes from,
or for the speaker plays through. They list again on the room's
`mediaDevicesChanged` and `activeDeviceChanged` events, so a headset
plugged in mid-call is offered without reconnecting, and one unplugged
is no longer shown as in use: LiveKit falls back to the default device
on its own and announces it, and the list follows. Chromium's fake
devices cannot be hot-plugged, so this is checked by hand rather than by
the voice spec.

Nothing else in the sidebar names a device or shows the mic working, so
there the carets' tooltips name the device in use ("Microphone: MacBook
Pro Microphone", the cleaned name from `api/deviceLabel.ts`), keeping
"Choose microphone" or "Choose camera" until it is known: before the
room is up, and for a camera before its permission gives it a name. The
mic tile carries your level along its bottom edge (`components/MicLevel`,
Speaking rings below): six thin segments, lit while unmuted and dark
while muted. While the mic has been quiet its glyph turns warn and its
tooltip adds the hint ("Your mic is quiet. Move closer or turn it up in
your system settings."). The stage's carets keep the plain labels and
its mic carries no strip.

**The output** chooses where the call plays. Remote audio is mixed
through our own AudioContext (`webAudioMix`, Voice volume below), so
the output is that context's sink: `switchSpeaker` calls LiveKit's
`switchActiveDevice("audiooutput", …)`, which calls
`AudioContext.setSinkId` on our context (and sets the sink of the muted
track elements too, for Chromium's echo cancellation). Only Chromium has
`setSinkId` on an AudioContext; in Safari and Firefox LiveKit's switch
throws, so there `canChooseOutput()` is false and the volume panel has
no Output section rather than one offered and failing. The desktop app is Chromium.
The join and leave cues play from a context of their own
(`api/voiceCues.ts`), so `api/voice.ts` points it at the room's output
on every `activeDeviceChanged` for `audiooutput`: our own switch, and
LiveKit's fallback to another output when the chosen one is unplugged.
A cue waits for its context to be on that output before it plays.
The microphone check's recorded test plays through it too
([The camera and microphone check](#the-camera-and-microphone-check)).
Nothing else follows the choice: clip playback and notification sounds
stay on the system default. Like the microphone, the choice is not
kept: each call starts on the default output, and `joinVoice` points
the cues back at it.

LiveKit reads a chosen "Default" as the device behind it (a context's
sink cannot be `default`), so picking the Default entry marks that
device's own entry instead. Chromium's fake media devices fake inputs
only, so what the Output section lists in CI is the machine's; the voice
spec counts its rows and does not read them, and the switch itself is
checked by ear.

**The menus.** The
three lists are one component (`components/DeviceOptions`): a row per
device, a finger tall (44px), with the kind's glyph, the device's name,
a note under it, and an accent check on a soft accent wash for the one
in use (or the first when LiveKit's is not in the list). A pick switches
through `switchCamera`, `switchMicrophone` and `switchSpeaker` and
**leaves the menu open**, so the preview or the meter can show the new device working; a
menu closes on a click outside, Escape or its caret. The lists follow
hot-plug through the same `useDevices`. Until the room is up a caret
still opens its menu, which reads "Not connected.".

What a row says comes from the label alone (`api/deviceLabel.ts`,
tested in Vitest): the name loses a trailing USB id ("(046d:0825)"),
Chromium's "(Built-in)" and its "Default - " prefix; the note is
"System default" for that default entry, "Virtual camera" (or "Virtual
device" for audio) for a label saying Virtual, "Continuity" for an
iPhone or iPad, "Bluetooth" for AirPods or Bluetooth, "USB", and "Built
in" for Built-in or MacBook. Browsers report no connection type, so any
other label has no note and its row is one centred line.

**The microphone menu** shows the input level of the chosen microphone
under the list: a meter of 24 segments (the top three warn), "Listening…"
or "Picking you up" once a quarter of it is lit, and "Say something to
test this microphone." Unmuted, the meter reads the call's own meter
(Speaking rings, below), the level others hear. Muted, that meter is dark
(the published track is muted, and it keeps its old device until the
unmute, since LiveKit only records a device picked while muted), so the
menu opens the chosen microphone for itself (`api/micTest.ts`) and says
"You're muted, so only you can see this." The test capture asks for
exactly what the call asks for (below), feeds an analyser through the
same arithmetic as the call's meter (`api/micLevel.ts`) and nothing
else: it is never handed
to LiveKit and never connected to its context's output, so it reaches
neither the room nor your speakers. It exists only while the menu is
open and muted; the effect that opens it stops its tracks and closes its
context when the menu closes, the mute ends, or another microphone is
picked, and a capture that arrives after that is stopped on arrival.
Under the input level, where it is offered, is "Remove background noise"
([Noise removal](#noise-removal)).

Both menus end with a link, "Check camera and microphone", which closes
the menu and opens the dialog of that name
([The camera and microphone check](#the-camera-and-microphone-check)).

**What the outgoing microphone asks for** is one definition,
`outgoingMicCapture` in `api/outgoingMic.ts`, used by both the call and
the level test, so the test sounds like the call. It is a function of
the noise-removal choice ([Noise removal](#noise-removal)). "off" is
echo cancellation, noise suppression, automatic gain and voice isolation
all on, the same as LiveKit's own defaults (a browser without voice
isolation ignores it). "on" keeps echo cancellation and automatic gain
and turns the browser's noise suppression and voice isolation off,
because two noise removers must never run on one voice. The call passes
"off" to `createLocalAudioTrack` at join and as the Room's
`audioCaptureDefaults`, which LiveKit uses when it opens a microphone
itself (unmuting a call joined without one); a call with noise removal
on reopens the track with "on" once the model is running. Every other
reopen of an existing track (a device switch, a restart on unmute or
reconnect) reuses that track's own settings, so it asks the same. The
level test asks for whichever the call has now, and does not run the
model. The two must match for a second reason: Chromium runs one
processed capture per microphone, and a second capture of the same
device asking for different processing silently gets the first one's
(seen in headless Chromium). So before the call reopens its microphone
with the other settings it stops the level test (`reclaimOutgoingMic`),
and the menu opens the test again afterwards. The microphone check's
recorded test opens the microphone the same way and is stopped the same
way ([The camera and microphone check](#the-camera-and-microphone-check)).
Clips and
recordings keep their own capture (`api/recorder.ts`), without voice
isolation, and are not stopped. After each reopen the call reads what
the new track says it got and, if its noise suppression is not what was
asked for, reopens once more, which covers a level test that was still
opening. A clip or recording open on the same microphone outlasts that:
while it runs, a flip of the switch can leave the call with the
recording's kind of processing.

**The camera menu** shows a private preview of the chosen camera over the
list, labelled "Preview · only you see this" and the camera's name. With
the call's camera on it is the published local track, attached, never a
second capture of the same camera. With it off, the menu opens the
chosen camera itself for the preview alone, asking for the picture the
call asks for (`CALL_CAMERA` in `api/outgoingCamera.ts`, 1080p at 30
frames a second, which the Room's `videoCaptureDefaults` are too: a
camera asked for nothing gives its default mode, often 640 by 480, and
the preview would not be the picture the call sends), never handed to
LiveKit, and
stops it when the menu closes, the call's camera comes on, or another
camera is picked, so the camera's light goes out with the menu. The
browser names its cameras only once the camera has been allowed, so the
cameras are listed without asking (`useDevices` never asks for a camera)
and listed again once the preview has opened, which is what asks. A
camera that cannot be opened says why in the preview's place ("Camera
permission was refused.", "The camera is in use by another app."). Picking
a camera while the call's is off records it for the next time it comes
on (LiveKit's `switchActiveDevice` does so with no track publishing).

Each menu and the volume panel is fixed above its button, as wide as the
mockup's 340px or the window less a margin on a phone, and no taller
than the room above it (`api/popoverAbove.ts`); a panel that has to
scroll does, and only a scroll outside it closes it. They close on
Escape, a press or focus outside, a scroll outside, or their button
(`hooks/useDismiss`), so only one is ever open. In the sidebar a
centred menu would run off the window's left edge, and is held 8px in
from it. The stage bar fades when
idle and the menu is inside it, so the menu takes focus as it opens, and
the bar holds itself up while focus is inside it; closing hands focus
back to the caret or the volume button when the focus was in the menu.

The stage bar has one thin divider (`.voice-divider`, drawn only in the
row layout), before the hang-up, which sets the call-ending button
apart; everything else is grouped by spacing and the hover capsules:

```
[cam v] [mic v] [share] [deafen] [vol] [chat] [full] | [hang up]
```

The buttons have 8px of padding either side. In a pair the button has
no right padding and the caret 3px on its left, so the chevron sits
about 8px from its glyph; the caret's 9px on its right makes the gap
from the chevron to the next glyph the same as between two single
buttons' glyphs (about 22px), so a pair reads as one slightly wider
item. The caret's target is 24px wide (28px on a phone).

A hover in the stage bar is a capsule drawn inside the button, 6px in
from the bar's top and bottom and 2px from its neighbours (6px from the
pill's ends, concentric with them), so every button keeps the bar's full
height as its target. A pair is one capsule: hovering or focusing
either half washes the whole pair faintly (`--on-video-hover-faint`),
and the half under the pointer, or an open caret, adds the full
`--on-video-hover` over its own half. The sidebar's tiles are opaque
segments split by a hairline and keep their own per-tile hover.

Without screen share (phones) the share button is gone and deafen
leads the singles. On a phone (`mobile.css`) the buttons keep the same 8px padding, and
the caret a 28px target, so the row fits a 360px screen.

## Leaving, when it isn't your idea

LiveKit checks a participant's right to be in a room **once, when the token
is minted**, and never asks again. So deleting a membership row and
broadcasting `MemberRemoved` removes a kicked member from the sidebar and
from nothing else: they go on hearing and publishing until they hang up.

Ending a call therefore has to be said out loud, to the SFU, on every path
that ends a right to be in one — `KickMember`, `BanMember`, `LeaveSpace`,
`DeleteChannel`, `DeleteSpace`, the departure at account deletion, and an
admin deactivating an account, from the Accounts page or through a
[report of the person](messaging.md#person-reports) (auth's
`VoiceEviction` port, which chat implements). Chat does that through
`chat.VoiceRooms`, a port backed by `internal/voice` and wired in
`internal/app`, so the direction of the dependency matches every other pair
of modules and neither imports the other.

- **A kick clears every voice channel in the space, not the one the
  gateway thinks they are in.** Voice presence is client-reported (see
  below); a client that simply never sends `VoiceState` would otherwise
  stay in the call.
- **Leaving or being removed from a private voice channel removes that
  person from its room.**
- **Channel and space deletion close the room** rather than removing
  people one at a time, which also disposes of a room whose channel no
  longer exists.
- **It is best-effort.** The membership change has already committed by
  then, and a `Kick` that returned an error because the sidecar was down
  would tell an admin that nothing happened when the row is already gone.
  Failures are logged; a room or participant that isn't there is not a
  failure at all.
- **It does not run on the caller's context.** Every one of these calls
  happens after its commit, so a moderator whose browser hangs up in that
  window would otherwise cancel the enforcement and leave the person in
  the call — silently, since the reply they would have retried is gone
  too. `cleanupCtx` detaches the work and puts a single deadline over it,
  however many rooms it covers (a deactivation's space lookup and every
  space's rooms share it), so an unreachable sidecar costs one
  timeout rather than one per channel.
- **Every room call happens twice.** LiveKit has no revocation, so a kick
  does not invalidate a token already in someone's hand: they could
  reconnect on it and stay. `internal/voice` therefore repeats each
  removal and each room close once `TokenTTL` has passed and the last
  token that could have been minted before the kick is dead. The wait is
  padded against clock skew, and the repeat is what actually ends the
  right to be there — the immediate call just makes it quick.
  `Service.Close` abandons repeats still waiting, so a shutdown doesn't
  block on one; a stale participant that leaves is removed by the
  voice check ([Presence in a voice
  channel](#presence-in-a-voice-channel)), unless the channel is gone.
- **The voice check catches what these miss in a channel that still
  exists.** A removal that failed
  while the sidecar was down, a repeat a restart lost, someone whose
  client never reported the call: every 15 s the gateway asks LiveKit
  who is in its rooms and removes whoever may not be there. A deleted
  channel's room is not covered: with its row gone it looks like someone
  else's room, which the check leaves alone. If both closes fail, the
  people in it stay until they hang up.

`internal/voice/rooms.go` and `occupants.go` make those calls directly:
LiveKit's RoomService is Twirp over HTTP, and four endpoints are not
worth an SDK. `RemoveParticipant` and `ListParticipants` carry a
`roomAdmin` grant for the one room, `DeleteRoom` a `roomCreate` grant
and `ListRooms` a `roomList` grant, all on 30-second tokens. The
answers are read as Twirp's JSON gives them: snake_case field names,
enums by name (`"MICROPHONE"`), and a room that is gone listed with no
participants rather than as not found.

## The signaling proxy

The browser opens LiveKit's signaling WebSocket at `/livekit` on the app
origin, and Stoop reverse-proxies it to `STOOP_LIVEKIT_URL`. One hostname
and one certificate cover the whole app; the operator configures one
upstream in their reverse proxy, not two.

The proxy is **deliberately unauthenticated**. LiveKit validates the room
token on every connection, and that token is what `JoinVoiceChannel`
gates — putting a second check in front would mean duplicating LiveKit's
own authorisation and getting it subtly wrong. But an unauthenticated
handler that opens a connection to another service is an open relay if
nothing bounds it, so it is the one plain handler behind a rate limiter
(`STOOP_SIGNALING_RATE_LIMIT`, → `429`).

`httputil.ReverseProxy` passes the WebSocket upgrade through unchanged.
LiveKit's own URL may be written `ws://` or `wss://`; the proxy rewrites
those to `http`/`https` since it speaks HTTP and upgrades.

## Media, and where it actually goes

After signaling, WebRTC connects **directly to the LiveKit sidecar's
ports** — UDP in the configured range, with TCP 7881 as a fallback. Those
ports must be reachable from the browser, or the media must be relayed.

This is not something Stoop can paper over. The reverse proxy in front of
the app carries HTTP; it does not carry UDP, and a tunnel that speaks only
HTTP cannot carry it either.

## ICE and TURN

`JoinVoiceChannel` may return `ice_servers`, which the client passes to the
Room's `rtcConfig`. That **replaces LiveKit's own list**, so any source
must include STUN as well as TURN — a list with only a relay and no
candidate-gathering server is worse than no list at all.

Two sources, in `internal/voice/ice.go`:

- **A static relay** from `STOOP_TURN_*` — coturn, or a hosted service that
  issues long-lived credentials. `STOOP_STUN_URLS` sits alongside; coturn
  answers STUN on the same port, so `stun:<host>:3478` is the usual value.
- **Cloudflare's TURN service**, whose credentials are short-lived by
  design. Stoop mints them through Cloudflare's API per join and caches
  them for a day, rather than asking an operator to paste a password that
  expires.

Both may be configured; the lists concatenate. **A failing source is logged
and skipped, never fatal to the join** — a TURN outage should degrade voice
for the people who needed a relay, not refuse the call for everyone.

The relay in force is read **per join** through `voice.RelayProvider`
(backed by instance), so changing it on the admin page applies to the next
join with no restart. The Cloudflare source object is kept across joins
because it caches minted credentials, and is replaced only when the key
changes.

## Credentials are minted, not configured

The single most common way to end up with working chat and a voice join
that dies at 15 seconds is a LiveKit API key pair that exists in two places
and disagrees. So Stoop settles it in one place, at startup
(`internal/app.livekitKeys`):

1. **Environment wins**, for anyone who already configured a pair by hand.
2. Otherwise, **a saved pair** from the `livekit` instance setting is
   reused.
3. Otherwise, if a **key file already exists with a valid pair, adopt it**.
   This is the wiped-database case — development, or Postgres restored from
   an older backup — where minting a fresh pair would produce keys the
   still-running sidecar rejects until someone restarted it.
4. Otherwise, **mint one** (`voice.GenerateKeys`) and save it.

**The file is rewritten every boot**, not only when minting, so an
environment-configured server also feeds its sidecar from one place.

The file is `0600` in a `0700` directory, because LiveKit refuses a key
file others can read ("key file others permissions must be set to 0"), and
a container sidecar running as root reads it regardless of owner. Failing
to write it **warns rather than aborting startup** — a sidecar configured
its own way still works, and refusing to boot over a key file would be a
worse failure than saying so.

Nothing is minted while LiveKit is unconfigured: no URL, no voice, no keys.

## How the microphone is sent

Stoop states how the microphone goes out rather than leaving it to
LiveKit's defaults: `MIC_SEND` in `api/voiceSend.ts`, passed as
`MIC_PUBLISH` to every publish of the mic. The values are the ones the
defaults gave a mono microphone, so stating them changed nothing anyone
hears:

- **Opus capped at 48 kbps**, LiveKit's "music" preset.
- **DTX on**: silence is not sent.
- **RED on**: each packet carries a copy of the one before, against loss.
- **Mono.**

They go on the publish, never in the Room's `publishDefaults`, because
those reach a shared screen's audio too, which is captured in stereo
and is published with the room's defaults as before.

The mic is published in two places, both with `MIC_PUBLISH`: on
`SignalConnected` during the join, and through `setMicrophoneEnabled`
in `toggleMute` when that publish failed and unmuting opens a device.
LiveKit keeps the options with the publication and republishes with
them after a reconnect; switching devices swaps the track under the
same sender and negotiates nothing.

**The stereo trap.** Whether the mic goes out in stereo is decided by
the track, not only by the options. The client tells the server how
many channels the track reports, and LiveKit answers `stereo=1` for
two whatever `forceStereo` says (seen with LiveKit 1.13.6 and
livekit-client 2.25). A plain microphone reports one. A mic routed
through Web Audio reports what its last node outputs, and a node's
default is two, so such a route has to set its node to one channel or
the mic quietly goes out in stereo. `forceStereo: false`, like the
other three, is what livekit-client's own defaults already say; Stoop
states them all so they do not rest on a library default that could
change.

A development build checks the result: once the mic is published, it
compares the sender's bitrate cap and the Opus line of the server's
answer for the mic's m-line (`usedtx=1`, no `stereo=1`, RED offered)
with `MIC_SEND`, and warns in the console on any difference
(`watchMicSend`). It reads the publisher connection through
`room.engine`, which LiveKit does not promise to keep; production
builds skip it.

## Noise removal

"Remove background noise", in the microphone menu under the input level
(`components/NoiseRemoval.tsx`), runs the microphone through
Stoop's own model, DeepFilterNet, in the speaker's browser before the
voice is sent ([The noise-removal model](#the-noise-removal-model) is
about the files). Off by default: the browser's own noise suppression,
as before, is what a call gets until someone turns the switch on.

**The choice** is the switch and, while it is on, a slider from Less to
More: the most the model may take off the noise, 6 to 25 dB, 15 to start
with. Full strength is not offered, since past the top the voice itself
suffers. Both are choices about this computer (the model costs processor
time, and the noise is the room's), so they are kept in this browser as
`stoop.noiseRemoval` and `stoop.noiseRemovalStrength`
(`api/noiseRemoval.ts`), never on the server.

**Where it is offered** (`denoiseAvailable`, `api/denoiseAssets.ts`): a
Chromium browser on a computer, told by `navigator.userAgentData` naming
the Chromium brand and not saying `mobile`, or the desktop app
(`isDesktop()`); with `AudioWorkletNode` and `WebAssembly`; on a server
that has the model's three files, which are asked for by `HEAD` and
judged by content type as a call starts. An answer is kept for the
page's life; a probe that got none (the network, a `5xx`) reads as no
and is asked again at the next call or the next opening of the menu; a
probe that then finds the files has the call apply a stored "on".
Anywhere else the section is not drawn and a stored "on" does nothing
and is left as it is. Phones and tablets are left out in this first
version: their Chromium could run the model, but the download and the
wording were decided for computers.

**The pieces.** `api/voiceNoiseRemoval.ts` applies the choice to the
call's microphone. `api/denoiseProcessor.ts` is the model as a LiveKit
track processor. `api/denoiseWorklet.ts` is the audio worklet that runs
it, with its buffering in `api/denoiseFrames.ts` and what it reports in
`api/denoiseLoad.ts`.

```
microphone -> source -> the model's worklet -> destination -> sender
```

- **A context of its own.** The model works at 48 kHz and nothing else,
  and the call's playback context runs at the output device's rate, so
  the processor makes an `AudioContext` at 48 kHz for itself and closes
  it when it is destroyed. A context the system suspends is resumed when
  it changes state; one that will not run at the start counts as the
  model failing to start, and one that stops rendering later is caught
  by the watch below. It plays through the default output like any
  context, though nothing is connected to its output.
- **One channel.** The worklet node and the destination node are both
  made with one channel, so the track that is sent reports one and the
  mic is not answered in stereo ([How the microphone is
  sent](#how-the-microphone-is-sent)).
- **Frames.** The browser hands a worklet blocks of 128 samples and the
  model takes frames of 480 (10 ms), so `FrameBuffer` collects blocks
  into frames and hands the cleaned samples back out, starting one block
  after the first frame is ready so the uneven beat never runs dry. The
  buffering's delay is fixed, four blocks (512 samples, about 11 ms), on
  top of the model's own.
- **Silence goes around the model.** A frame of pure zeros is a muted
  microphone; it is passed on as it is, so the model costs nothing while
  muted. The first ten silent frames after sound still go through
  (`SilenceGate`): the model holds a few frames of sound inside itself,
  and they would otherwise come out at the next unmute.
- **The first frame is spent early.** The model's first frame is its
  slowest by far (over 10 ms in the worklet where the rest take under
  one), so the worklet runs one frame of silence through it before it
  says it is ready.
- **Three modules, in order.** A worklet's scope has no `fetch`, no
  `TextDecoder` and no `crypto`, and can only reach a module by a static
  import. So the page adds three modules to the scope:
  `api/denoiseWorkletScope.ts`, small stand-ins for the two things the
  glue reads as it loads (the random numbers only seed hash tables);
  `public/denoise-glue.js`, a file served as it is that imports
  `/denoise/df.js` and leaves it on the scope; and the worklet. The glue
  is not imported from the worklet's own source because Vite builds that
  file, and its dev server refuses an import from `public/`; the glue is
  a build output that may not be there, so it cannot be bundled either.
  The binary and the weights reach the worklet as the node's
  `processorOptions`, and the binary is compiled there (`initSync`).
- **The strength** reaches the running model through the node's port
  (`df_set_atten_lim`), so the slider is heard as it moves.

**Turning it on** (`turnOn`), at any point in a call:

1. The menu shows "Getting ready…" with the download's progress. The
   binary and the weights are fetched, each checked by content type, the
   first time they are wanted, and kept for the page's life.
2. The processor is started: its context, the three modules, the node,
   and a wait for the worklet to say the model is running.
3. Only then is the microphone reopened with the "on" capture
   (`restartTrack`, on the device it is on) and the processor set on the
   track (`setProcessor`), which swaps the track on the same sender. The
   publication is untouched and nothing is negotiated.

Until step 3 the call keeps the browser's own noise suppression. The
order in step 3 means the raw microphone, with no noise removal at all,
is sent for about a millisecond rather than both removers running at
once. Turning it off is the reverse: the processor is stopped, then the
microphone is reopened with the "off" capture. Either way others hear
nothing for as long as the browser takes to reopen the microphone (about
10 ms with Chromium's fake device; a real one has not been timed).

A call joined with the switch already on goes through the same steps as
soon as its microphone is published, while it is still muted. A
microphone opened later (unmuting a call joined without one) gets the
same on its publish. Once set, the processor stays with the track:
LiveKit hands it the new capture after a device switch, a reopen on
unmute, or a reconnect's republish, each of which reuses the track's
"on" settings.

**Falling back.** The worklet times every frame it runs through the
model and reports, once per 200 frames (two seconds of sound), how many
took longer than 5 ms (`FRAME_BUDGET_MS`). A frame is 10 ms of sound,
but the model runs inside one of the browser's 128-sample render
callbacks, which the audio device asks for every few milliseconds, so a
frame that takes most of 10 ms has already cost sound; half a frame is
far above what a machine that keeps up takes (under 1 ms where
measured). The frame the worklet spends at the start is not timed. The
page decides (`isOverrun`): a window with a quarter or more of its
frames late (`LATE_SHARE`) means this computer cannot keep up. A stray
late frame is a click and stays far under that; a quarter of two seconds
is a voice breaking up. The worklet's scope has no clock finer than a
millisecond, which is enough for a 5 ms line.

A context that stops rendering sends silence and no reports at all, so
the page also watches the context's clock once a second
(`STALL_CHECK_MS`) and counts three seconds without it moving
(`STALL_LIMIT_MS`) as the same failure. The clock moves whenever the
context renders, muted or not, so a muted microphone never trips it. A
computer whose audio stands still while it sleeps with a call open will.

On either, and when the model fails to load or start, or its worklet
stops: the processor is removed, the "off" capture is put back (also
when the reopen for the model itself failed and left the track ended),
the
stored choice is set to off, and the menu says it was turned off until
the switch is turned on again, which retries.

The rule, the buffering, the stored choice and the availability logic
are unit-tested; `noise-removal.spec.ts` drives the switch in Chromium
with its fake microphone and checks which track is sent and what was
asked of the microphone. Nothing automated judges how it sounds.

## The camera and microphone check

"Check camera and microphone" is a dialog (`components/DeviceCheck`,
on the `Modal` frame, laid out like the camera clip's) for looking at
your camera, watching your input level, setting noise removal, and
recording a short test that is played back the way the room would hear
it. It opens from a link that ends the camera menu and the microphone
menu (`DeviceMenu/CheckLink.tsx`), which closes the menu. Those menus
exist only during a call, so the check does too, and it closes when the
call ends. `api/deviceCheck.ts` runs it and `stores/deviceCheck.ts` is
what the dialog draws.

From the top: the camera's picture, which is the camera menu's preview
(`hooks/useCameraPreview`, drawn by `components/PreviewVideo`: the
published track while the call's camera is on, a capture for the look
alone otherwise); a Camera and a Microphone picker, which are the
call's devices and switch the call exactly as the menus do
(`switchCamera`, `switchMicrophone`); the input level, the microphone
menu's own component (`components/InputLevel`); "Remove background
noise", the menu's own component (`components/NoiseRemoval`) on the same
stored choice, where it is offered; and after a test, "How you sound to
others" with a play button.

A test with the model on has six `AudioContext`s open in the page: the
call's playback, its meter and its model, the cues, the test and the
test's model. Chromium no longer caps a page at a handful (a probe made
sixty, all running); `device-check.spec.ts` holds the count at six.

**The recorded test** runs through four small modules:

```
microphone -> (the model) -> loopback -> samples kept -> played back
micCheckSource.ts            micLoopback.ts  micTap.ts   micPlayback.ts
```

- **The source is the outgoing microphone, built again.** A capture of
  its own asking for what the call's microphone is open with
  (`outgoingMicCapture` of the store's `capture`), on the microphone the
  call uses, and, when the call is running the model (`phase` is "on"),
  a second model started by the same `startDenoise` at the stored
  strength (the slider holds still while a test records). It is not
  the call's own track,
  because the test mutes the call (below) and LiveKit's mute switches
  the captured track off, so everything downstream of it, the model
  included, carries silence. Asking for the same settings is also what
  Chromium's one processed capture per microphone requires. The capture
  is borrowed like the level test's (`borrowOutgoingMic`): when the call
  reopens its microphone with other settings it takes the test's away
  first, so the test's capture is closed before the call looks at what
  its new track got, and the test ends with nothing recorded. A test
  never starts a reopen of the call's microphone, and the switch holds
  still while one records. A test's model that cannot keep up, or whose
  context stops, does what the call's would (`fallBack`, by the same
  line and the same watchdog, since it is the same `startDenoise`), and
  the section's note says so.
- **The loopback** sends that track from one `RTCPeerConnection` in the
  page to another and hands back what the far one receives. The sender
  is capped at `MIC_SEND.maxBitrate`, and the answer it is given is the
  far end's with the call's send settings written in by a pure function
  (`micSendAnswer`): `usedtx=1` on Opus, no `stereo=1`, RED first among
  the codecs where the browser offers it, which is what LiveKit's server
  answers for the microphone. Afterwards the sender's bitrate cap and
  the answer as the browser took it are put to the call's comparison
  (`micSendDifferences`), and a development build warns on a difference.
  That comparison reads an answer this code wrote, so of DTX and stereo
  it can only say the browser accepted them; what it can catch is a cap
  the browser did not take and a browser with no RED or no Opus. What
  the encoder really does is read off the sender's statistics by
  `device-check.spec.ts`, in Chromium. No ICE server is given and only
  host candidates are passed between the two, so nothing leaves the
  machine.
- **What the loopback reproduces, and what it does not.** The test has
  been through the Opus encoder at the call's bitrate, silence-skipping
  (DTX), and the receiving browser's decoder and the smoothing of its
  jitter buffer. It has not been through a network or the
  server: no packet loss, no delay, no concealment of lost packets, and
  none of what a listener's own volume, "Even out voices" or speakers
  add.
- **The samples are kept as received.** The far end's track plays into
  an `AudioContext` at 48 kHz and the clip recorder's collector worklet
  (`api/recorderWorklet.js`) hands its samples to the page, where they
  are held as one `Float32Array` (`micTap.ts`). Nothing encodes them a
  second time, so playing the test again plays exactly what was
  received. They exist in memory only, and are dropped when a new test
  starts or the dialog closes. Chromium feeds a track that came off a
  peer connection into Web Audio only while a media element also holds
  it, so a muted one does.
- **Fifteen seconds at most** (`CHECK_LIMIT_MS`): the person stops the
  test, or it stops itself. A stop listens for 150 ms more, for what
  was said just before the press and is still in the loopback.
- **Playback** starts by itself when the recording stops, from a buffer
  source in the same context, through the call's output: the context's
  sink is set to the room's active output before each play, as the
  cues' is, where the browser can (`setSinkId`). It plays whatever the
  call's volume or deafen say.

**The mute.** A test only ever runs while the person is muted to the
room, and it is the call's own mute (`toggleMute`), not a second
mechanism: the mic button and the tile's marker show it, the room is
told, and the published track carries silence, so neither the test nor
its playback picked up by the microphone reaches anyone. The rules are
pure (`api/deviceCheckRules.ts`, the mute hold) and `api/deviceCheck.ts`
applies them:

- **Every press that starts a test mutes** ("Record a test", "Record
  again"): if the call is not muted at that moment it is muted, whatever
  happened since the last press, and the mute has reached LiveKit before
  the test's microphone is opened.
- **The check holds that mute** until the test is thrown away (Discard,
  or a test that fails) or the dialog closes (Done, Close, Escape, the
  call ending), through the playback and for as long as the test is
  there to be played again.
- **Unmuting ends the test.** The mic button is behind the dialog, but
  its shortcut, push to talk and the desktop app's keys still work. If
  the person unmutes by any of them while a test is starting, recording
  or there to be played, the test ends at once as Discard ends it, back
  to the start with nothing kept, and they stay unmuted.
- **A mute change of their own means they have taken over.** From then
  on the check leaves their mute as it finds it.
- **Afterwards** the check unmutes only someone it muted itself who has
  not touched their mute since, who is still in the call and not
  deafened. Someone who was muted already is left as they were.
- **With push to talk on, the check never unmutes.** Muted is how that
  microphone rests, and an open one at the press is a held key: the
  test mutes it, the key's release then finds it muted already, and a
  press of the key during a test is an unmute like any other and ends
  the test. This page knows of push to talk only where it listens for
  the key itself; inside the desktop app the shell holds the key and
  does not say whether it is on, so there a key held at the press reads
  as an open microphone and is unmuted again afterwards.

While a test records, the dialog's meter shows the test's own reading
of what it is sending (the model's output where it runs), measured as
the call's meter measures, and the meter's capture of its own is
closed.

The dialog's main button changes meaning stage by stage (Record a test,
Stop, Done) and ignores presses for half a second after it changes, as
the camera clip's does. While a test records, the pickers and the noise
removal section hold still; while noise removal is getting ready or
being turned off (`noiseSettling`), a test cannot start, since the call
is about to reopen the microphone.
Only a microphone that will not open has words for its failure
(`describeMediaError`); a loopback that cannot connect, or a microphone
lost mid-test, returns the dialog to its start without a message.

The stages, the buttons, the limit and the answer's rewriting are
unit-tested (`api/deviceCheckRules.test.ts`, `api/micLoopback.test.ts`).
`device-check.spec.ts` drives the dialog in Chromium with its fake
devices beside a second person in the room: what was received is not
silence, how the loopback was negotiated, that the room is shown a
muted microphone and sent no sound during a test, and that the person
is as they were afterwards. Nothing automated judges how a test sounds.

## Video and screen share

Same token, same signaling proxy, same media paths. **Nothing server-side
distinguishes them** beyond two boolean flags on the voice-state broadcast
(`camera`, `screen_sharing`), which exist so the sidebar can show a share
to people who haven't joined yet.

Watching means joining. There are no spectators — a person receiving media
is a participant, and pretending otherwise would need a second token shape
and a second permission.

Recording and media E2EE are not attempted.

### Screen share modes

A share is tuned for what it shows, since text wants resolution and can
live with few frames, and gameplay the reverse. The definitions are
`SCREEN_SHARE_MODES` in `api/screenShareMode.ts`; every number is a
ceiling, and a smaller source is never scaled up.

| Mode | Capture | Encoding ceiling | Content hint | Short on bandwidth |
|---|---|---|---|---|
| Detail (default) | up to 1440p at 15 fps | 5 Mbps, 15 fps | `detail` | `maintain-resolution`: drop frames |
| Motion | up to 1080p at 30 fps | 6 Mbps, 30 fps | `motion` | `maintain-framerate`: drop resolution |

**The mode is chosen in the desktop app's screen picker; a browser
always shares in Detail.** The web app has no control for it: the share
button is a single button in both bars.

In a browser, and in a desktop app whose bridge has no
`screenShareMode` (below bridge 8), `toggleScreenShare` passes Detail's
capture half to `setScreenShareEnabled` and its publish half
(`screenShareEncoding`, `degradationPreference`) as the third argument,
which LiveKit merges over the Room's `publishDefaults` for that one
publish.

Where the bridge has `screenShareMode` (`shellPicksShareMode`,
`api/platform.ts`), the app answers getDisplayMedia from its picker and
records the mode chosen before it does, so the page learns the mode
only once the capture has started. `shareFromPicker` in `api/voice.ts`
therefore:

1. captures with `createScreenTracks` at `SCREEN_SHARE_CEILING` (1440p at
   30 fps, enough for either mode), with the share's own audio as below;
2. asks `window.stoop.screenShareMode()` (`shellShareMode`; anything but
   `"motion"`, a rejection included, reads as Detail);
3. brings the video down to the mode: its `contentHint`, and
   `applyConstraints` with the constraints LiveKit would have handed
   getDisplayMedia for that mode (`screenShareConstraints`), so Detail
   in the app sends what Detail in a browser sends;
4. publishes the video and any audio track with `publishTrack` and the
   mode's publish options, as `setScreenShareEnabled` would have.

The tracks carry the same sources (`screen_share`, `screen_share_audio`)
as LiveKit's own, so `setScreenShareEnabled(false)` finds and unpublishes
both, and the system's own "Stop sharing" ends the track, which LiveKit
unpublishes as ever. A failure before the publish stops the capture.
There is no live switching: the mode holds for the share it was chosen
for. It is a sender-side choice; viewers, the server and the protocol
are unchanged.

### A share's own audio

A share can carry what the machine is playing, where the desktop shell
can get it from the OS (`docs/architecture/desktop.md`). How it is
captured is one constraint object in `api/voice.ts`:

- **`restrictOwnAudio` keeps our own output out of the capture.** Without
  it a share started inside a call captures the call and publishes it
  back into itself, an echo that worsens with every participant.
  Chromium honours it on macOS and Windows and ignores it on Linux,
  which is why the shell offers no system audio there.
- **Echo cancellation, noise suppression and automatic gain are off, and
  capture is stereo.** All four defaults are tuned for a microphone, and
  a shared screen is not one. Turning gain control off costs real level,
  so a share is quieter than a voice and listeners may reach for the
  volume.

A browser that implements none of this ignores the lot and captures
anyway, so the same call works everywhere and simply protects less.

### The client's track registry

The voice store keeps `tracks`, keyed by participant and source (camera or
screen, our own included for the self-view), filled by `api/voice.ts` from
LiveKit's subscribe and publish events. `components/VoiceStage/` renders
it on the voice room's stage once we are connected to that room: a
spotlight — the newest share, or a pinned tile — and a strip of tiles,
which are cameras where available and avatars with a speaking ring
where not.

**A voice room's page always has its stage, joined or not.** Its row in
the sidebar is a link to the page and joins nothing; the stage's state
follows our connection to that room:

- **Not joined:** who is in the room, as avatar tiles drawn from Stoop's
  own roster (the voice store's `participants`, from the gateway), sized by
  the same tile fitting as the connected stage. Nothing says whether
  they are muted, deafened, on camera or sharing: the server tells that
  only to the people in the call
  ([realtime.md](realtime.md#voice-state)). Never video, a screen or a
  speaking ring: those come from the call, and people must always know
  who is in a room, so nobody watches one without being in it. Nothing
  here creates a LiveKit room, asks for a token or opens a device. An
  empty room says "Nobody's here yet". The stage bar carries Join voice,
  the chat button and full screen, and stays put rather than fading:
  there is no video to clear, and it holds the only way to the chat.
- **Connecting**, and **failed** with why and Try again, as before.
- **Connected:** the spotlight and tiles above, with the full bar
  (`VoiceActions`, chat, full screen), fading while nothing moves.

Hanging up, a failed join dismissed with Disconnect, and a drop from
the server's side (the room closed, LiveKit gone) all clear the
connection, which puts the page back on the
not-joined stage. A reload ends the call the same way. Being removed
from the space or a private room, voice turned off for the space, and
the channel deleted take the room's row away, and the page goes to the
space as for any channel that is gone. Joining is `joinVoice`, from
Join voice, Try again, or an event's Join.

On a wide screen the stage fills the pane and the room's chat moves to the
side panel, as its own kind (`voiceChat`, `routes/Channel/VoiceChatPanel.tsx`).
`routes/Channel/useVoiceChat.ts` is a listener over the side panel store,
not a rule inside it: arriving on the room's page opens the chat unless
the reader hid it (`stoop.voiceChatHidden`, per browser, set by the stage
bar's chat button); a thread opened from the chat replaces it, and when
whatever replaced it closes, the chat comes back while we are still on
that page; leaving the page closes it. A chat panel restored from
`sessionStorage` after a reload stays when the page is its room's and
closes itself on any other. On a phone, where the panel is a screen of
its own, the chat stays under the stage with the drag handle between
them (`stoop.stageHeight`), and hiding it gives the stage the pane; a
thread opened from it takes the screen, as anywhere. The chat is never
the page's pane.

The chat in the panel lands where the page's own timeline would:
`routes/Channel/useLanding.ts` works out the message a link names
(`?m=`, `?t=`, `?at=`) and the "New messages" line from the read marker
as it was when the chat came on screen, the page's timeline takes it, and the
page publishes it for the panel's (`useChatLanding`). A link lands
once and the line is landed on once per opening, counted from the list
that did it while it was still mounted. The chat shown again, back from a
thread opened in it or out from behind a full-screen stage is a new
opening, with its line where the marker is by then
([web.md](web.md#the-channel-log-store)). A list mounted later in the same
opening (the window resized past the breakpoint, which moves the chat
between the panel and the page; on widening the page keeps it under the
stage until the panel has it, `useVoiceChat`)
neither jumps nor scrolls to the line again, though it still draws the
line. The exception is a window that stops short of the newest message,
whose bottom is nowhere in particular: there it lands on the line again
(`landsOnNewLine`). The page holds the
room's log (`useOpenView`); the panel shows only beside it. Until the
channel's record has arrived the page does not know a room is a voice
room, so it draws no timeline at all for a space's channel until then:
a cold load of a room's link never starts its jump in a list that then
gives way to the stage. Opening Activity from a room keeps the place in
its chat as in any channel's timeline (`?at=`, `Activity/readingPlace.ts`
reads the panel's list when the page has none). A link to a
message in the chat (`?m=` — Activity, a shared link, a pin, search, a
notification) shows the chat even if the reader hid it, for that visit:
their stored choice is left as it was.

The chat is read only while it is on screen: the page passes
`useMarkChannelRead` whether the timeline shows, under the stage or in
the panel, and while the stage has it hidden or a thread has replaced
it the marker stays put and the channel is not the one being read
(`connection.activeChannelId`), so what arrives meanwhile counts on the
room's row as it would anywhere else. Showing the chat again opens the
channel, which reads it.
A full-screen stage covers its chat, wherever the chat is, so it counts
as hidden too (`useStageFullscreen`) and its timeline is not drawn: the
bar offers Show chat, and pressing it leaves full screen.
So that the row's badge leads somewhere, the stage's chat button wears
the room's mark while the chat is hidden
(`components/VoiceStage/ChatMark.tsx`), by the row's rule: the red
count of unread mentions and replies whenever the server has one (mutes
applied; a mention in a thread counts there too, and showing the chat
does not clear it, as opening the room does not), else a dot while the
room is unread and not muted. The count is drawn in the on-video
palette. The button is named by what pressing it does, with no pressed
state, and while the mark shows its name and tooltip say what waits:
"Show chat, 1 unread mention", "Show chat, n unread mentions" (the
badge's capped figure) or "Show chat, unread messages"
(`VoiceStage/chatButton.ts`, which the mark reads too).
Moving from one room to another, by opening the second and pressing
Join voice, keeps it that way: `joinVoice` claims the new room
(connecting) as soon as the old call is cleared, before LiveKit has let
go of it, so the new room's stage goes straight from not joined to
connecting.
The room's row in the sidebar (`components/VoiceChannel.tsx`) badges as
a text channel's does: bold while unread, the red count of unread
mentions and replies ([messaging.md](messaging.md#alert-counts)), the
muted bell when the reader muted the room themselves, and dimmed when
they did or the space is muted, as a text row is. The link is named by
that content, as a text row is; "Open …" is its tooltip.

The Room runs with `adaptiveStream` and `dynacast`. Cameras capture at
1080p with 360p and 180p simulcast layers; a screen share is tuned by
its mode ([Screen share modes](#screen-share-modes)). A tile therefore
only receives the layer its rendered size needs, and a layer nobody is watching is not sent
at all — which on a home upstream is the difference between a call working
and not. `adaptiveStream` runs with `pixelDensity: "screen"`, so "rendered
size" is real pixels: on a 2x display a shared screen no longer gets the
half-size layer stretched over the tile (camera tiles ask for more there,
too).

The phone app keeps the same registry in its call (`pictures` in
`mobile/src/call/call.ts`, by participant and source, filled by
`livekit.ts`), its own camera included for the self-view, and draws the
cameras in its Stage's tiles and the newest share on top of them, which
opens full screen. Its Room runs with `adaptiveStream` too, for the
layer a picture's drawn size needs, and turns each video publication on
only while something draws it: adaptive stream alone keeps sending a
track that has had no view yet (`mobile/README.md` → Voice).

The phone sends a camera and no screen. It captures at 720p, not 1080p
(a phone's picture is mostly a tile, and three layers under 1080p cost
it heat, battery and uplink), with the same 360p and 180p layers and
`dynacast`. Where web mutes its camera's track to turn it off and keeps
the publication, the phone unpublishes: the camera is let go, and the
next turn-on starts on the front camera. It reports `camera` in its
voice state as web does. Its self-view is mirrored while the front
camera is in use; what it sends never is.

The phone's call goes on in the background, with the screen
locked or another app in front: on iOS by the `audio` background mode, on
Android under a foreground service with an ongoing notification, which
also has a Leave. Its camera goes off there, unpublished as
by a press, and stays off until it is turned on again. The socket to the
call's server stays open, so the server keeps its voice state and the
room hears no leave; the sockets to other servers close. On Android the
background is the app's activity stopping: what only pauses it (a tap on
a notification, a permission prompt, the photo picker) turns no camera
off and closes no socket. Swiping the app away on Android ends the call.

### Stage layout

With nobody sharing, the tiles *are* the stage. `fitTiles` picks the
largest 16:9 tile that fits by sizing every candidate row count against
whichever axis runs out first, and hands out **only a width** — the strip
is `flex-wrap`, so where the row breaks is the browser's decision, not a
computed one.

Because the head count changes that width, a join re-sizes and relocates
every tile at once, which reads as a glitch rather than as an arrival. So
`hooks/useTileFlip.ts` animates it: the layout still snaps in one step —
`adaptiveStream` sees one resize per tile, not one per frame — and each
tile is then transformed back to where it was and animated to identity.

It animates on a change of *who is on stage* or of *arrangement* (grid
versus the spotlight's carousel), and **not** on a window resize, a divider
drag (on a phone), or entering fullscreen, which move tiles for reasons the eye can
already account for. Duration comes from `--dur`, so reduced motion drops
it entirely.

Mute shows on the tile beside the name rather than in the sidebar, which
keeps it next to the face. Deafen stays a sidebar flag, having no tile of
its own. Both show only to the people in the call.

### Speaking rings

Two sources, merged in `hooks/useSpeaking.ts`.

Remote participants come from LiveKit's `ActiveSpeakersChanged`, which the
server computes from audio levels: accurate, but trailing the voice by the
server's detection window plus a hop back down.

Our own ring would trail our own microphone the same way for no reason —
the signal is already in the browser — so `api/voiceLevel.ts` meters the
local mic with a Web Audio analyser. Metering subscribed *remote* audio the
same way, so that a ring lights when the voice reaches the speakers rather
than when the server noticed it, is tracked as STOOP-122.

The mic level meter (the strip on the sidebar's mic tile,
`components/MicLevel`, and the microphone menu's meter) is a second
reading of the same analyser, taken on the same tick: the ring averages
FFT magnitudes against one threshold for a yes/no, the meter takes an
RMS over the time-domain window for a loudness, smoothed, on a fixed
dBFS range, with a peak that holds and slides down (`api/micLevel.ts`,
pure and tested with fed samples). One analyser, two readings, so the
ring and the segments never disagree about what is being heard. Both
read the published track, after the browser's gain control, so the meter
shows what others hear: turning a hardware input down dips the segments,
which creep back as the browser compensates, until it cannot.

A mic is *quiet* after about four seconds of sound that lights a
segment but never lit the ring — the ring's line is the natural one,
since a ring that never lights is a voice nobody hears well. Sound under
the first segment (breathing, a chair, gain control lifting a room's
floor) counts as silence. A pause between words only pauses that run; a
silence longer than a pause (1.5 s) ends it, so an open mic nobody talks
into never goes amber. Once amber, the mic tile stays amber through pauses
and the other side's turn, long enough to read and hover the hint, and
clears on loud samples the ring would hold (two within its hold — one
alone does not, so a voice hovering at the threshold does not blink
between amber and green), on a mute, or after about eight seconds of
silence. Gain control hides a quiet mic for a few seconds, which is why
the wait.
The reader writes the store once per sample while unmuted and only when
the reading changed; muted, it writes zeros once and nothing runs.

## Join and leave cues

A soft two-note tone when the call you are in gets bigger or smaller:
rising for a join, falling for a leave, yourself included, so the pair
means one thing. `api/voiceCues.ts` synthesizes it with Web Audio rather
than shipping files — nothing to load, nothing to license — and
plays it through the call's chosen output (Devices, above).
`api/voice.ts` asks for one at four points: our own connection landing,
our own hang-up, a server-side drop, and LiveKit's `ParticipantConnected`
and `ParticipantDisconnected` on the room we are in.

**The source is the room, not the sidebar.** The gateway's
`VoiceStateChanged` fires for every voice channel in every space you are
a member of, is an upsert that also fires on a mute or camera toggle, and
is dropped and re-reported across a WebSocket blip — a phantom leave and
join for anyone whose socket stuttered. LiveKit's participant events fire
only while we are connected and only for that room, which is exactly the
cue's meaning.

Four rules, read at the moment a cue would play:

- **The switch is on.** A choice about this device's speakers, kept in
  `localStorage` under `stoop.voiceCues` like the theme, and set from the
  account page's Notifications tab. Inside the desktop app the switch is
  the app's, one for every server it holds, asked through
  `window.stoop.voiceCuesAllowed()` ([desktop.md](desktop.md)); the
  browser's key is then ignored, and the row is not offered.
- **We are connected to the call.** Our own leave is the one cue asked
  for after the connection is already cleared, so it says so.
- **Not deafened.** Deafened holds the cues the way it holds the voices.
- **Audio is not blocked.** While the browser is still waiting on
  "Enable audio", nothing is playing anyway.

**Arrivals inside 150 ms share one cue.** A LiveKit reconnect can
re-announce the whole room within a few milliseconds, and a drum roll is
not what happened. The rules are read when the window closes, not when
it opens, so a leave that arrives as the call is torn down finds the
call gone and stays quiet; `leaveVoice` also drops anything still
queued. Moving between channels is one join, not a leave and a join: the
leave half runs while `switching` is set and asks for nothing.

The truth table and the window are unit-tested (`api/voiceCues.test.ts`);
the sound itself is checked by ear on the dev server.

## Push to talk

A key listener, on or off (Account → Voice, kept in this browser as
`stoop.pushToTalk`). While it is on and you are in a call:

- **Muted, holding Ctrl+` unmutes you; letting go mutes you** 50 ms
  later, so the last syllable is not clipped.
- **Not muted, the key does nothing**, so it never mutes a mic you
  opened yourself.
- **It makes the same `unmute` and `mute` calls as everything else**
  (`api/voice.ts`, which the desktop shell's voice actions also use), so
  it inherits what they do: unmuting undeafens.
- **It only works while Stoop has focus.** A page gets no keys otherwise.
- **Inside the desktop app the page does not listen**, and the Voice tab
  is not offered: the shell will hold the key itself, from any app, and
  send the same `unmute` and `mute` voice actions.

## Voice volume

How loud the call plays on this device, 0 to 300% of what everyone
sends, one knob for the whole call. The button beside Deafen opens it
(`components/VoiceVolume.tsx`, on the sidebar's bar and the stage's
alike; the panel opens with an Output section above the slider, the
outputs as rows, where `canChooseOutput()`, and without it elsewhere), and Ctrl+Shift+Up and Down step it by 10 while you are in a
call, with a switch of their own (Account → Voice). "Even out voices",
in the popover under the slider, evens every voice before the volume.
All three are choices about this device's speakers against whatever
else it is playing — a game, say — so they are kept in this browser as
`stoop.voiceVolume`, `stoop.volumeKeys` and `stoop.voiceEvenOut`
(`api/voiceVolume.ts`), never on the server.

- **Past 100% is a boost.** An `<audio>` element's own volume stops at
  1, so the room is mixed through Web Audio (`webAudioMix` on the LiveKit
  room): LiveKit keeps the elements themselves muted and plays each
  remote track through its own nodes, which have no ceiling.
- **Every voice plays through a chain of ours** (`api/voiceChain.ts`),
  handed to the track as its Web Audio plugins, which LiveKit wires
  between the track's source and its own gain node: source → **the
  evener**, only while "Even out voices" is on (below) → **our gain
  node** (the slider's volume as a gain, 0 to 3) → **a limiter** (a
  `DynamicsCompressorNode` with a threshold just under full scale, a
  20:1 ratio, no knee, a 1 ms attack and a 50 ms release) → LiveKit's
  gain node, left at 1 → the speakers. The limiter does nothing until a
  peak is within about a decibel of full scale, so it is inaudible at
  normal volume and has no
  setting; without it, 300% of a shout crackles. One thing it does do
  on its own: the Web Audio spec gives every compressor a fixed make-up
  gain (about +1.7 dB with these settings), so our gain node is set to
  the volume divided by that (`MAKEUP`, derived from the limiter's
  constants), and 100% is exactly as sent.
- **Why the volume is a node of ours.** The limiter has to come after
  the volume, since it is the boost that pushes a peak past full scale,
  and nothing can follow LiveKit's gain node. So the slider drives the
  gain node in the plugin list (`playbackGain` in `api/voice.ts`) and
  LiveKit's `setVolume` is not used at all.
- **"Even out voices" is the chain's optional head**: a
  `DynamicsCompressorNode` with a −24 dB threshold, a 4:1 ratio, a 30 dB
  knee, a 3 ms attack and a 250 ms release (`EVEN_OUT`), one per voice,
  so a loud friend is tamed on their own chain and never ducks a quiet
  one. It sits before the volume so it evens the voice as sent and the
  slider scales the result. The spec's make-up gain applies to it too
  and is left in on purpose. The spec leaves the knee's shape to the
  engine and the engines all ship the same one; with these settings
  full scale comes out about 4 dB down, so the make-up is about
  +2.4 dB: quiet and ordinary speech come up by up to that, and a
  full-scale shout comes out a little lower than it went in. The row's
  warning that louder volumes may distort is for everything in between:
  at 300% that lift lands ordinary speech on the limiter. Off, the node is
  not in the chain at all, so the call sounds exactly as it does without
  the switch. Off by default, since it changes the sound of every call;
  people turn it on for the friend who mumbles.
- **The switch is in the popover**, under the marks and above Reset,
  not on Account → Voice: that tab is hidden inside the desktop app, and
  the popover reaches both. Reset puts the volume back and leaves the
  switch alone.
- **Flipping the switch rebuilds every chain playing** (`rebuildAudio`
  in `api/voice.ts`): the old chain is disconnected whole, a new one is
  built at the gain of the moment (volume, or 0 while deafened) and the
  track is handed the new nodes, which LiveKit wires between a fresh
  source and gain node of its own. Synchronous, so nothing goes quiet; a
  whole rebuild rather than splicing one node in and out, so no stale
  edge is left behind. A track attached after the flip is built with
  the switch as it stands.
- **One context, ours.** The nodes have to come from the AudioContext
  the tracks are connected to, so `api/voice.ts` makes the context and
  hands it to the room (`webAudioMix: { audioContext }`), one per join,
  closed when the call ends. LiveKit treats it as its own otherwise:
  every remote track gets it as it is created, `startAudio` resumes it
  from the "Enable audio" click, and `AudioPlaybackStatusChanged` says
  whether it is running. What changes: a context LiveKit makes for
  itself comes with a listener that resumes it on the next click
  anywhere on the page; ours has none, so the chip is the one way back
  from a blocked start. The page also watches the context's own
  `statechange`, so one the system suspends mid-call shows the chip
  again.
- **Rewiring leaves no trace.** LiveKit's `startAudio` (the chip, and
  LiveKit's own call to it whenever it opens a mic or a shared screen's
  audio) rewires every track: a new source and a new gain node, our
  chain connected between them again, but the edge from our last node
  to the gain node it replaced is nobody's to drop but ours. After each
  one, `relinkAudio` unlinks that tail and sets the same plugins again,
  so the chain is connected from a clean slate. For LiveKit's own call
  the relink is queued as a microtask, so it follows LiveKit's
  synchronous rewiring whichever listener was registered first (ours
  is, since LiveKit binds its own at connect).
- **Deafen is gain zero**, in the same node: deafened, every chain's
  gain is 0; undeafened, it is the chosen volume again. A change ramps
  over a few milliseconds rather than stepping, so it neither clicks nor
  lags.
- **A track gets its chain as it is attached**, built from the volume at
  the time, and a change is applied to every chain playing; detaching
  disconnects it.
- **The marks are words**, not numbers: "Off" at the left edge, "Normal"
  under 100, "Loudest" at the right, since the number is already in the
  readout and the three words say what the positions mean.
- **The keys only work while Stoop has focus.** A page gets no keys
  otherwise.
- **Inside the desktop app the page does not listen**, as with push to
  talk, and the Voice tab is not offered: the shell holds the keys
  itself, from any app, once it speaks bridge 6, and sends `volume-up`
  and `volume-down` voice actions — one step each, the one pair that is
  not a request for a state, since the shell cannot know the page's
  level ([desktop.md](desktop.md)).

## Presence in a voice channel

Who is in which voice channel is **client-reported** over the gateway
socket and kept in gateway memory
([realtime.md](realtime.md#voice-state)), and **held to LiveKit** by the
voice check, which the gateway runs every 15 s whenever voice is
configured. It is the one place that compares the two, and it uses no
LiveKit webhooks:

- **One `ListRooms`, then `ListParticipants` for each room with anyone
  in it.** With nobody in any room that one request is the whole pass:
  no database work. It runs whether or not the roster is empty, since a
  lone listener nobody knows about is the case it is for. LiveKit's
  count of a room's participants lags about five seconds behind a first
  join (1.13.6), so a room that has just filled may be checked a pass
  later.
- **Everyone found is asked about, listed or not, on every pass.** The
  rule is the one for joining (they can read the channel, it is a voice
  channel, and voice is on for its space) plus an account that may act
  (`running_accounts`): a deactivated account keeps its memberships, so
  membership alone would pass it. One room costs four queries whatever
  its size: the channel, its space's voice switch, then
  `ChannelMembersAmong` and auth's `RunningAmong` over everyone in it,
  joined by an adapter in `internal/app`.
- **Whoever may not be there is removed on that pass**, with one
  `RemoveParticipant` and no repeat (the pass is the repeat), and
  logged. Only once the removal has worked are they taken off the roster
  (if listed in that channel) and the leave announced: while removals
  fail they are still on the call, and stay listed, whoever's entry it
  is. The next pass tries again.
- **Whoever may be there but is not listed is added after 30 s** of
  being seen so, and announced like any join. The wait covers a join
  whose report has not landed and a leave that has not reached LiveKit
  yet; it starts over if they are listed or leave meanwhile. The entry
  belongs to no connection: a report from the person replaces it, and it
  goes when LiveKit no longer has them in that room. Its mute, camera
  and screen share come from what they publish (no microphone track, or
  a muted one, is muted) and are announced again when they change;
  deafened can't be known and stays off.
- **An account has one room.** Someone LiveKit has in a room they may
  be in, but who is listed in another, is removed from it once they have
  been so for 60 s, and their listing is left alone. The wait is longer
  than the one for adding because it must outlast the gateway noticing
  a dead socket (its 30 s ping and 10 s timeout): a switch of rooms
  reported into a socket that died leaves the old room listed until
  then, and the new room is then added rather than removed from. So
  someone unlisted in two rooms is added to one at 30 s and removed from
  the other at 60 s. A listing
  from a report counts wherever LiveKit has them, since a modified
  client could report a room it is not in. One the check added counts
  only while LiveKit still has them in that room: someone who moved
  without saying so loses the old entry and is added in the new room,
  never removed from it. Someone unlisted in two rooms is added to the
  first by name of those they have waited in, and removed from the
  other. The listing is read again right before each removal, so a move
  whose report lands meanwhile is not cut off, and the wait starts over
  if they become listed in that room or leave it.
- **Two devices in two rooms**: the newest report is the listing, so the
  other device is dropped from its room after 60 s. Its client then
  reports leaving, which clears only an entry that connection owns; the
  web app does not rejoin a call it was dropped from, and the mobile app
  ends its call as soon as the server says its account left that room.
- **A room whose name is not one of this server's channels is left
  alone**: the LiveKit may be shared. That includes a deleted channel's
  room. A channel that is not voice, or
  whose space has voice off, is one of ours, and nobody may be in it.
- **Nothing is changed for what could not be answered.** LiveKit or the
  database failing for one room leaves that room's people where they
  are, listed and unlisted, and the other rooms are still checked. That
  includes another room's removal that rests on it: an added entry whose
  room can't answer, or a room that might be the one to add. A
  failure is logged when it starts and when it ends, not every pass.

So the roster is right within a pass or two, and a kick that failed is
enforced within 15 s of the sidecar answering again.

## Turning voice off

`STOOP_VOICE=false` is read at startup and leaves the server in the state
it is in with no LiveKit named: `livekitKeys` settles no pair, so nothing
is minted or written, `voice.Options` is not enabled, the signaling proxy
answers `503`, and the tailnet node carries no media ports. The one
difference is `GetReachability.voice_off`, which lets the Hosting tab say
why instead of offering LiveKit and relay settings.

Everyone else learns it from `GetInstanceStatus.voice_available`, which is
public because the sidebar needs it.

A space can turn voice off for itself: `spaces.voice_enabled`, written
through `UpdateSpace` with `space.manage` and carried on `Space`. Turning
it off closes the space's rooms the way deleting its voice channels
would, and the `SpaceUpdated` it broadcasts has clients refetch the
space's channels and hang up a call in it. Unlike a deleted channel, the
room can come back: a close's repeat asks `IsVoiceChannel` first and
does nothing when the space has turned voice on again, so it cannot end
the call people have since started.

**Voice channels are hidden, not deleted.** Their rows and the messages in
their chats stay, and return when voice does. Chat asks one question of a
space, `voiceOn` — the instance has voice and the space has not turned it
off — and while the answer is no:

- `ListChannels` leaves them out, and `ReorderChannels` orders the
  channels that are listed.
- `CreateChannel` refuses a voice channel, saying which of the two turned
  it off.
- They don't count toward a space's `has_unread` or `alert_count`, a
  search, or the one channel a space must keep.
- `VoiceChannelSpace` resolves none of them, so the gateway takes no
  voice state for them and `JoinVoiceChannel` refuses them as not voice
  channels.
- Knowing an id is no way in. `accessChannel`, which every message, pin,
  reaction, read-marker and mute call loads its channel through, answers
  not found, and so does the upload check.

An activity item that points into a hidden channel's chat opens the space
instead, as it does for a deleted channel.

## Front doors, and the one thing they all share

**Every front door carries chat and voice *signaling*, and none of them
carries voice *audio*.** Audio is WebRTC to LiveKit's media ports, or to a
TURN relay. An HTTP-only tunnel therefore gives a silent room unless a
reachable TURN server is configured. This must be said plainly wherever
setup guidance appears, including the setup wizard.

Which front door carries what is in
[runtime.md](runtime.md#front-doors). Two pieces get voice
through the ones that can't: TURN credentials returned from
`JoinVoiceChannel` ([ICE and TURN](#ice-and-turn)), and the embedded
Tailscale node, which carries LiveKit's media ports as well as HTTPS.

## The noise-removal model

Stoop ships a noise-removal model with the web app:
[DeepFilterNet](https://github.com/Rikorose/DeepFilterNet) 3, compiled to
WebAssembly. [Noise removal](#noise-removal) is what loads it. This
section is about the files: what they are, where they come from and what
loading them takes. Like everything else the app runs, they are served by the Stoop
server itself; nothing is fetched from anyone else when the app runs.

| Served at | What it is | Size |
| --- | --- | --- |
| `/denoise/df_bg.wasm` | upstream's `libDF`, built with its `wasm` feature | 10.2 MB |
| `/denoise/df.js` | the JavaScript glue wasm-bindgen writes for that binary | 12 kB |
| `/denoise/DeepFilterNet3_onnx.tar.gz` | the model's weights, as upstream publishes them | 8.0 MB |
| `/denoise/LICENSE-MIT`, `/denoise/LICENSE-APACHE` | upstream's licence texts | |
| `/denoise/THIRD-PARTY-NOTICES.txt` | the licence texts of the Rust crates in the binary, and of the Rust standard library | 390 kB |

The binary holds the code that runs a model and no weights; the weights
are handed to it when it starts. Together they add about 18 MB to the
server binary.

### Where the files come from

They are build output, never committed. `make denoise-model` builds them
in Docker from `deploy/Dockerfile.denoise` and writes them to
`web/public/denoise`, which is gitignored; Vite copies that directory
into `web/dist` as it is, and `make build` embeds it with the rest of the
web app. It needs Docker and nothing else, takes a minute or a few the first
time and seconds after that.

**A build without the files works**, and is what a fresh checkout gives:
`make build`, `make test` and `make lint` do not need them. That binary
has no `/denoise/` files, and the server answers a path it has no file
for with the app's page (`internal/webui`), so a missing model file is a
`200` with `Content-Type: text/html`, not a `404`. Whatever loads the
model has to check the type of what came back (`application/wasm` for the
binary, `application/gzip` for the weights) before using it.

CI's browser-suite build and the release build always have the files.
CI restores `web/public/denoise` from a cache keyed on the hash of
`deploy/Dockerfile.denoise` and of the files it copies in
(`deploy/notices/model`), and runs `make denoise-model` when there is
no such cache. The release build always runs `make denoise-model`, so
what ships was built from the pinned source in that run and never came
out of a cache. Both then run `make denoise-model-check`, which fails
unless the build about to be embedded holds all six.

### The pin

`deploy/Dockerfile.denoise` is the one file that pins the build. It
names the first four of these outright, and the tool that writes the
notices file, and ties the crates to upstream's lock file, and the build
checks each:

- **The Rust toolchain** is the official image, by version and digest.
- **DeepFilterNet** is one commit, fetched by its full hash. It is an
  unreleased commit: upstream's last tagged release (v0.5.6) has no
  WebAssembly bindings. This commit is the single approved exception to
  building only from stable releases; it does not extend to another
  commit, or to anything else in the build.
- **The weights** are the file in that commit, checked against a SHA-256.
- **wasm-bindgen's command-line tool** is a released version, the same
  one upstream's `Cargo.lock` holds the library at; the build stops if
  the two differ, because the glue refuses a binary made by another.
- **Every Rust crate** is the version upstream locked. Upstream's
  `Cargo.lock` has fallen behind the rest of its workspace, so building
  from the workspace root lets Cargo pick fresh versions on the day of
  the build. `libDF`'s own dependencies are all still in the lock file,
  so the build compiles `libDF` on its own beside that file and then
  fails if any crate it resolved is not one upstream locked: same name,
  version, source and checksum. The lock file also names an optional
  dependency the WebAssembly build never compiles, and Cargo clones its
  two git repositories to read it all the same.
- **cargo-about**, which writes the notices file, is a released version.
  It runs in a stage of its own after the binary is made, and has no
  part in the binary.

Upstream's source is not patched or forked. The inputs are verified; the
output is not the same bytes everywhere, so nothing compares it with a
recorded checksum. Two builds on one machine came out identical, glue
and binary; a build on an arm64 host and one on an amd64 host gave the
same glue and binaries a few hundred bytes apart, both of which work.

To move the pin, change the commit (and whatever else moved with it: the
weights' checksum, the wasm-bindgen version) in that file, run
`make denoise-model`, and open a pull request. Read upstream's root
`Cargo.toml` at the new commit as well: `libDF` is built outside that
workspace, so a profile setting or a `[patch]` entry there is dropped
without an error unless the Dockerfile restates it (today it restates
one, thin LTO, and there are no patches). The cache key follows the
file, so CI builds the model on that pull request and once more on the
first run on `main` after the merge, because a cache saved by a pull
request is that pull request's own; later runs restore it. A new
upstream commit needs the same approval this one had unless it is a
tagged release.

### Loading it

The glue is built for wasm-bindgen's `web` target: an ES module that
exports `initSync` and the model's five functions (`df_create(model_bytes,
atten_lim)`, `df_get_frame_length`, `df_set_atten_lim`,
`df_set_post_filter_beta`, `df_process_frame`). An audio worklet is
itself a module and can import it; `initSync` takes the binary's bytes
and compiles them where it is called, which is the one way in for a
scope that has no `fetch`. What the consumer has to do:

- Fetch `df_bg.wasm` and the weights on the page, check their types, and
  hand the bytes to the worklet (its `processorOptions`, or its port).
- Import the glue with a static `import` from a module that is served as
  a file. A worklet cannot use `import()`, and Vite must not be asked to
  bundle the glue, because a build without the model has no such file.
  `public/denoise-glue.js` is that module.
- Give the worklet's global scope two things it lacks before the glue's
  module runs: `TextDecoder` and `crypto.getRandomValues`. A module that
  defines them, added to the scope first, is enough
  (`api/denoiseWorkletScope.ts`). The
  glue loads, starts the model and runs frames in Chromium without
  either, but it reaches for `TextDecoder` to report an error from the
  binary, and without one the report itself is what throws; and the
  binary's random source is `crypto`, should anything in it ask.
- Call `initSync(bytes)`, then `df_create(weights, limit)`, and feed
  `df_process_frame` frames of `df_get_frame_length` samples (480, which
  is 10 ms at the 48 kHz the model works at).

A worklet's `addModule` rejects when the file is missing (the page that
comes back instead is not JavaScript), which is a second way to notice a
build without the model.

The files are served as every file outside `assets/` is
([web.md](web.md)): `Cache-Control: no-cache` with an `ETag` of the
content, and no compression. Noise removal asks for the binary and the
weights with a plain `fetch`, once per page, the first time it is turned
on or a call starts with it on. The first time ever, that downloads all
18 MB; after that the browser's HTTP cache holds them, each ask is
answered `304` with no body, and the bytes are read from the cache. The
app keeps no cache of its own.

Vite's dev server takes a `.gz` in `public/` for a compressed copy of
something else and answers `Content-Encoding: gzip` with no type, which
would have the browser unpack the weights on the way in. A small plugin
in `web/vite.config.ts` answers for that one file as the Go server does,
so noise removal works under `make dev` too.

The content policy allows the compile
([runtime.md](runtime.md#security-headers)): `'wasm-unsafe-eval'` in
`script-src`, and no `blob:` exception.

### Licence

DeepFilterNet, weights included, is offered under the MIT licence or the
Apache License 2.0, at the taker's choice. Both of its licence texts
ship beside the files and are served with them. They are DeepFilterNet's
own. The binary also links the Rust crates it is built from, each under
its own terms, and those texts are in `THIRD-PARTY-NOTICES.txt` beside
them: the model's build writes it with cargo-about, from the crates'
own sources and with no network, and fails on a crate whose licence is
not one `deploy/notices/model/about.toml` accepts
([releasing.md → Third-party notices](../releasing.md#third-party-notices)).
It covers the crates compiled for WebAssembly with the features the
build uses, and the procedural macros that write code into them; a
crate the lock file names and the build never compiles is not in it.
Its last part is the Rust standard library's, which the binary also
contains, taken from the copyright documents in the toolchain image.

## Development

LiveKit runs on the **host network** in development, never in a bridge
network: browsers hide their local addresses behind mDNS names, and nothing
inside a Docker bridge can resolve those, so a containerised LiveKit never
gets a media connection from a browser on the same machine even with every
port published. `make dev-services` runs it natively on macOS and as a
`network_mode: host` container on Linux.
Testing from a second device on the LAN needs HTTPS
([../self-hosting/reaching-your-server.md](../self-hosting/reaching-your-server.md#a-lan-without-https)); for a quick
check, Chrome's `chrome://flags/#unsafely-treat-insecure-origin-as-secure`
with `http://<lan-ip>:8091` does the job on that one device.

Development also runs the same key path a self-hoster gets: `.env.dev` sets
`STOOP_LIVEKIT_URL` and no key pair, so the server mints one on first boot
and LiveKit is started against that file with `--key-file`. Wiping the
database leaves the file in place, and the adoption branch above is what
stops the next boot minting a pair the running LiveKit would reject.

The voice E2E spec runs with the rest of the browser suite, on every PR.
CI starts LiveKit beside the server and hands both the same key pair
through `STOOP_LIVEKIT_API_KEY`/`_SECRET`, which win over the pair the
server would otherwise mint — so neither process has to start first,
unlike dev and self-hosting where the server mints and LiveKit reads the
file it writes. LiveKit runs with `--network host` for the reason above:
a bridged one never gets media from a local browser, which rules out a
service container.

`scripts/e2e-scratch.sh` does the same locally by the other route — it
reads `data/livekit/keys.yaml` and hands the scratch server the pair the
dev LiveKit was started against. With no LiveKit on :7880 the spec asks
the instance (`/livekit/` answers 503 while voice is unconfigured) and
skips itself, so the suite stays green on a machine that has not run
`make dev-services`.

The browser needs fake media devices for any of this — Chrome's fake
microphone is what drives the speaking rings, and a fake screen is what
makes the share test possible without a picker. Those flags are set for
every spec in `web/playwright.config.ts`; nothing else asks for a camera,
so there was no reason to scope them to a project.

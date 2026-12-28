# The desktop client

**The desktop app is a browser with opinions.** It lives in its own
repository, `getstoop/desktop`, and loads the web app this server already
serves; nothing from `web/` is compiled into it. So there is no client
version to keep in step with the server, and the whole contract between
the two is what this page lists. Every item here is something the shell
relies on. Change one and bump the bridge level.

## `GET /version`

Unauthenticated JSON, served by `internal/app` beside `/healthz`:

```json
{ "name": "stoop", "version": "0.4.0", "bridge": 2 }
```

| Field | Source | What the shell does with it |
| --- | --- | --- |
| `name` | constant | Confirms a typed address is a Stoop server before showing a login page. Anything else is refused with the response it got, except a challenge (`cf-mitigated: challenge`, from Cloudflare), which is shown so the person can pass it: see below. |
| `version` | `buildinfo.Version` without the `v`; `dev` in a dev build | Compared with the shell's minimum. An older server gets a page that names both versions and says the operator needs to update. |
| `bridge` | `webui.Bridge` | The `window.stoop` level the served web app speaks. Above what the shell knows, the app still works (it feature-detects) and the shell offers an update. |

The shell asks on add, on every reconnect and on focus, not only once.
Disclosing the version is deliberate; the web app's asset names change
with every release anyway (`docs/self-hosting/accounts-and-security.md` → Security headers).

A server in the list is asked through its own session, with its view's
user agent and, of its cookies, only Cloudflare's clearance
(`cf_clearance`). The sign-in cookie is left out, so a check never counts
as using the session. When the answer is a challenge, the shell loads the
server's view so it can be passed there as in a browser, and asks again
each time that view lands on a page. This happens under an app that is
already open too, since its own requests would be refused: the view is
loaded once per challenge, and not until any call on the page has ended.
Until a check gets through, neither the minimum version nor the bridge
level is compared.

An address being added has no view yet. If it answers with a challenge,
the shell shows it in a throwaway view with an in-memory session, over the
add page and under a line naming the host that is checking, and the add
page waits for the answer. That view has no preload and is refused every
permission, new window and download, and it cannot leave the address.
Backing out returns to the address as it was typed. A challenge that ends
without being passed is reported as the address not letting the app
through. The clearance is not carried over, because Electron cannot write
a partitioned cookie, so the new server's own view may meet the challenge
once more.

## `window.stoop`

The shell's preload script exposes one object through `contextBridge`.
The web app's side is `web/src/api/platform.ts`, which feature-detects the
object and never reads the user agent: absent bridge means a browser or an
installed PWA, and every wrapper there is a no-op. The members; one
marked with a bridge level needs a shell at that level:

| Member | Type | Purpose |
| --- | --- | --- |
| `bridge` | `number` | The contract level this shell implements. At 4 or above the shell's Voice menu holds Cmd/Ctrl+Shift+M and Cmd/Ctrl+Shift+D, so they reach the call from any server; the page leaves those two keys unbound (`shellOwnsVoiceKeys`, [web.md](web.md) → Keyboard shortcuts). At 6 or above it also holds Ctrl+Shift+Up and Ctrl+Shift+Down, the volume keys, from any app; the page never binds those inside a shell, as with push to talk ([voice.md](voice.md#voice-volume)). |
| `version` | string | The shell's own version, for the profile page and bug reports. |
| `platform` | `"darwin" \| "win32" \| "linux"` | Keyboard hints, title-bar padding. |
| `setBadge(count)` | `(n: number) => void` | The alert total for this server: the spaces' `alertCount` (the person's unread mentions and replies, [messaging.md](messaging.md#alert-counts)) plus the unread messages in the conversations (`core/dms` `dmUnreadTotal`), so it equals the red badges the server's page shows. `routes/Root.tsx` sends `alertingTotal` (`core/alerts.ts`) off the spaces and conversations in its cache; the shell sums across servers for the dock and tray. |
| `setUnread(unread)` | `(unread: boolean) => void` | Bridge 9. Whether this server has unread messages anywhere the person follows, alerting or not: an unmuted space with `hasUnread`, or an open, unmuted conversation with unread messages. `routes/Root.tsx` sends `hasUnread` (`core/alerts.ts`) beside `setBadge`, off the same cache. The shell marks a server that has some but no alerts with a dot beside its name in the strip; the dock and tray stay alert-only. |
| `onShortcut(name, handler)` | `(name: "pushToTalk", h: (down: boolean) => void) => () => void` | Global shortcuts the shell captured while the window was not focused. Returns the unsubscribe. |
| `theme` | `ShellTheme` | Bridge 2. The theme the shell wears now, whole: `{ scheme, tokens }`, tokens keyed by CSS name. Set before the page's first script runs, so `index.html` paints it with no flash. |
| `onTheme(handler)` | `(h: (theme: ShellTheme) => void) => () => void` | Bridge 2. The shell changed theme. Returns the unsubscribe. |
| `notificationsAllowed()` | `() => boolean` | Bridge 3. Whether App settings is letting desktop banners through, **asked at the moment one would fire**. A function rather than a value because `contextBridge` copies values across once, at load, and this one changes while the page is open. |
| `voiceCuesAllowed()` | `() => boolean` | Bridge 5. Whether App settings is letting the voice join and leave cues play, **asked at the moment one would play**, for the same reason `notificationsAllowed` is a function. The page then ignores its own `localStorage` switch and offers no row for it ([voice.md](voice.md#join-and-leave-cues)). |
| `dnd` | `{ on: boolean; until: number \| null }` | Bridge 3. Where the app's do not disturb switch stands as the page loads, and when it ends (epoch ms, or null for never), asked of the app at that moment, so a reloaded page is never stale. A switch past its end is handed over as off. The page sets its own server on, with the same end, when `on` is true, and never off on load (`api/dndBridge.ts`). Its presence also takes the Notifications tab out of account settings. |
| `onDnd(handler)` | `(h: (dnd: { on: boolean; until: number \| null }) => void) => () => void` | Bridge 3. The switch moved; the page sets its own server to match, on (with its end) or off. The end passing sends nothing: each server ends it on its own. Returns the unsubscribe. |
| `setVoice(report)` | `(r: VoiceReport \| null) => void` | Bridge 3. What this page captures — `{ kind, mic, camera, screen, channel, space }`, names resolved — sent on every change and `null` out of voice. Bridge 4 adds `deafened`, which the shell's Voice menu reads; a page that leaves it out reads as not deafened. The shell draws it at the right of its strip, led by the server's tile, and in the tray; the page hides its rail pill whenever this member exists. |
| `onVoiceAction(handler)` | `(h: (a: VoiceAction) => void) => () => void` | Bridge 3. The strip, the shell's own voice popover or the tray asks the page holding voice to `show` the channel, `mute`, `unmute`, `camera-on`, `camera-off`, `stop-screen` or `leave` — each a state, not a toggle. Bridge 4 adds `deafen` and `undeafen`, asked by the Voice menu. Bridge 6 adds `volume-up` and `volume-down`, one step of the call's volume each, asked by the Voice menu and the shell's global volume keys — the one pair that is a step rather than a state, since the shell cannot know the page's level and a held key keeps stepping ([voice.md](voice.md#voice-volume)). The shell draws the popover itself over whichever server is in front, so only `show` brings the holder forward first. `leave` keeps one call at a time: when a page reports a new call, the shell sends every other page holding one `mute`, `camera-off`, `stop-screen` and `leave`, so a page too old for `leave` still goes silent. Every join starts muted, so there is never a moment with two live mics. Returns the unsubscribe. |
| `onSystemActive(handler)` | `(h: () => void) => () => void` | Bridge 7. The computer is in use. The shell reads the system's idle time once a minute and calls the handler when it was used in that minute, and about 5 seconds after a page loads if it is in use; never while it is idle. The page sends `active` for it ([realtime.md](realtime.md#the-active-report)), at most once a minute (a call more than 30 seconds after the last report counts, so one a moment early is not lost; none during a call on the page, which reports once a minute itself), and ignores its own input, so use anywhere on the computer quiets this person's other devices (`api/activeReport.ts`). Absent, the page goes by its own input, as a browser does. Returns the unsubscribe. |
| `screenShareMode()` | `() => Promise<"detail" \| "motion">` | Bridge 8. The mode chosen in the shell's screen picker for the share it just answered; `"detail"` where no picker was shown (Wayland) or before any share. The shell records it before it resolves the page's getDisplayMedia, so the page asks once that resolves: it captures at a ceiling covering both modes, then brings the video down to the mode and publishes with the mode's encoding ([voice.md](voice.md#screen-share-modes)). Absent, every share is Detail, as in a browser (`shellPicksShareMode`). |

Two rules keep the number honest. **Adding a member is a bump**, so a
shell can tell an app that expects more than it has. **The app checks
for a member before calling it** and treats absence as "not in this
shell", so a newer server never breaks an older shell.

`BRIDGE` in `platform.ts` and `Bridge` in `internal/webui/bridge.go` are
the same number and move in the same pull request.

**The bump waits for the shell that implements it.** `Bridge` is what
`GET /version` publishes, and the shell offers "Update the app" whenever
a server publishes a level above its own. Raising the number the moment
the *page* learns to use a member would tell every desktop user to update
to an app that does not exist yet. So a level lands in two steps: the
page grows the optional members and feature-detects them, inert until
something provides them; both constants go up once a shell that
implements them has shipped. Members are listed here under the level they
will be, which is the level the shell declares — the table is the
contract, the constants are the announcement.

## The theme

**The shell owns the theme.** Someone using the desktop app chooses a
theme once, under App settings → Appearance, and everything they see
wears it: the strip, the screen picker, the add-server and settings and
gate pages, and the web app of every server they have added. Nothing a
server does changes it, and leaving a server for one of the shell's own
pages, or for a server that has never been themed, leaves the colours
where they were. The shell keeps the preference in its own settings file
and resolves "follow system" itself, from the OS.

That is why the shell carries its own copy of the themes
(`src/shared/themes.ts` in `getstoop/desktop`: the ids, names and every
token of `web/src/themes.css`). Its own pages have to paint with no
server in front, and a page it has not loaded has no colours to read.

**The contract is the shape of a theme, not the list of them.** The
shell hands the page the whole theme as `window.stoop.theme` and again
through `onTheme` when it changes:

```ts
interface ShellTheme {
  scheme: "dark" | "light";       // color-scheme
  tokens: Record<string, string>; // "--canvas": "#141517", … by CSS name
}
```

No name crosses: a theme is what it is made of. `api/theme.ts` (and the
inline stamp in `index.html`, before React mounts) puts every token it
knows on `<html>` as it is, sets `color-scheme`, stamps none of its own
themes, and hides the Appearance tab, since the picker for a shell user
is the shell's. A theme the shell has and this build does not renders
the same as one it has; a theme this build has and the shell does not
simply cannot be picked from the shell. The two lists need not match.
The token names are the part that must: a token this build uses and
the shell did not send takes the default's value, and renaming or
dropping one in `themes.css` changes what a page expects to be handed,
so it bumps the bridge. `TOKEN_NAMES` in `api/theme.ts` is the list.

`index.html` also stamps `data-shell` on `<html>` whenever the bridge is
present, so a style that only makes sense inside the shell can key on it.
One does: the sidebar's top-left corner rounds into the L the rail and the
shell's title strip make (`app-shell.css`). In a browser there is no strip
and the corner stays square.

The browser's picker and its `localStorage` preference are untouched:
the same server opened in a browser keeps the theme chosen there. A
bridge-1 shell has no `theme` member; against one, the page behaves as
a browser too.

## Do not disturb

Presence is online or offline, and do not disturb is the one choice a
person makes. It is stored on the account on each server, so the page reads
it from its server and never from the shell
([realtime.md](realtime.md#presence-and-do-not-disturb)).

**The desktop app keeps one switch for every server it holds**, handed over
as `dnd` and `onDnd`. Each page applies it to its own server: on whenever the
switch is on, including as the page loads, and off only when the switch is
turned off. Never off on load, or opening the app would clear do not disturb
set from a phone. The switch is a menu, Off or on for 1 hour, 3 hours,
1 day, 1 week or Never expire, the same list account settings offers. When
an end passes the app lets banners through again and tells no server: each
ends it on its own, and an "off" would clear a later one set elsewhere.
The app holds its banners itself while the switch is on:
`notificationsAllowed()` answers no. A banner is also held whenever the page's
own server says do not disturb, so setting it from a phone silences that
server in the app too. Inside such an app the Notifications tab leaves
account settings, the way Appearance does.

## Voice room sounds

The join and leave cues ([voice.md](voice.md#join-and-leave-cues)) are a
choice about this computer's speakers, so in a browser they are kept in
`localStorage` and in the desktop app they are one App setting,
Notifications → Voice room sounds, for every server the app holds. The
app's Voice menu carries the same switch as a checkbox item, so it can be
flipped mid-call. Nothing crosses to any server: the page asks
`voiceCuesAllowed()` at the moment a cue would play, and a bridge that
has no such member leaves the page to its own switch, as a browser is.

## What needs no bridge

Chromium already does these, so the shell does not wrap them and the web
app does not special-case them:

- **Notifications.** The Notification API shows native banners and
  delivers the click to the page, which already navigates on click. The
  shell grants the permission itself and may be reaching a LAN server
  over plain HTTP, so `desktopPermission()` answers `granted` inside the
  shell without the HTTPS check.
- **Screen share.** `getDisplayMedia` reaches the shell's own picker
  through `setDisplayMediaRequestHandler`. From bridge 8 the picker also
  chooses a voice share's mode, Detail or Motion, which the page reads
  with `screenShareMode()` ([voice.md](voice.md#screen-share-modes)). A
  screen recording made in the composer asks the same way and ignores
  the mode ([messaging.md](messaging.md#recording-the-screen)).
- **External links.** Anything that opens a new window goes to the
  system browser through `setWindowOpenHandler`; navigation off the
  server's origin is refused and opened outside. Two kinds of link stay
  in the app instead:
  - **A page on this server.** The web app takes the click itself and
    routes there in place (`api/ownLinks.ts`, `hooks/useOwnLinks.ts`),
    so nothing reloads and a call carries on. A click with a modifier
    held still opens outside, as does an address no route matches.
  - **A page on another server in the app's list.** The shell switches
    to that server and loads the path there, as it does for a
    `stoop://open` link; it leaves the link to the browser while a call
    is on in that server, because the load would end it.

  Addresses that are not pages (files, sign-in legs, webhooks) always go
  outside. Provider sign-in depends on that: its outbound leg is a
  `window.open` of this server's own `/auth/` address.
- **Attention.** `document.hasFocus()` answers the attention check in
  `api/notifications.ts`, so with the window not in front no message
  counts as seen as it lands, and none is held back for that
  ([messaging.md](messaging.md#one-item-per-message)).

## Sessions

One Electron session partition per server (`persist:server-<id>`), so
cookies, storage and permission grants never cross servers. The shell's
own requests to a listed server (its version, name and icon) go through
that server's session too, without the sign-in cookie. The session
cookie in it lasts 90 days from the session's last use: the server
extends the session and sends the cookie again about once a day
([identity.md](identity.md#sessions)). Switching servers never prompts
for a password.

## Deep links

```
stoop://open?server=https://chat.example.com&path=/join/CODE
stoop://auth?server=https://chat.example.com&code=CODE
```

The shell picks the server whose origin matches and navigates its view.
`open` offers to add a server it does not have, and every path the web app
routes is a valid target; the shell never interprets it. `auth` resolves
to `/auth/desktop/complete?code=` on the named server and is **dropped
when that server is not already in the list**, so a page cannot walk
someone into adding a server and signing in on it.

An `auth` link is the last leg of provider sign-in, and of connecting a
provider to an account already signed in. Providers refuse either inside
an embedded view, so the app opens the provider in the system browser and
the outcome comes back through the link: `docs/architecture/identity.md` →
Sign-in from the desktop app has the whole flow. Two things the shell
holds up its end of:

- **The link loads in the view already open for that server**, because the
  page's `sessionStorage` holds the verifier that redeems the code — and,
  for a link, because that view holds the session the identity attaches
  to.
- **The server is matched by exact origin string**, so the address the
  person typed and the server's `public_url` have to agree. When they do
  not, the hand-back is dropped and the app looks like it did nothing.

The code says which it was: `/auth/desktop/complete` answers a sign-in with
a token and a link with the identity it found, and the page lands on the
redirect or on `/profile?linked=<provider>`. A link takes one more step —
the app names the address that came back and waits to be told to attach it,
because nothing else in the round trip proves *whose* identity it is
(`identity.md` → What a stolen attempt id can do).

A start URL is good for one start. Reloading it in the browser, or a
speculative prefetch reaching it first, spends the attempt and sends the
person back to the app to begin again.

A round trip that fails comes back the same way, as an `open` link — to
`/login?error=<code>` for a sign-in, `/profile?error=<code>` for a link —
so the message lands in the app instead of on a form in the browser.

Nothing here needs a bridge member: the outbound leg is `window.open`,
which `setWindowOpenHandler` already sends to the system browser, and
linking reuses the `auth` link unchanged.

### A shared link opens the app

A shared link stays `https://server/...`, so it keeps working with no app,
on a phone, in any browser. The `stoop://` attempt is made by the page the
link lands on, never by the link.

Four paths are shared links (`api/shareLinks.ts`, `sharedLinkKind`):

```
/join/CODE                  an invite
/s/SPACE                    a space
/s/SPACE/c/CHANNEL          a channel, or /dm/CHANNEL
/s/SPACE/c/CHANNEL?m=ID     a message, or /dm/CHANNEL?m=ID
```

Settings, admin and search are not sharing surfaces and match nothing.

**In a browser, a shared link lands on a choice.** `components/LinkGate.tsx`
wraps the whole route tree in `Root`: the app, or this browser. It fires
`stoop://open` for the same path — `?space=` hint, `?m=` and all — as soon
as it renders, and says "Opening Stoop… Open in the Stoop app / Continue
in this browser" (`components/LinkHandoff.tsx`), on the `FrontDoor` frame
with the server's nameplate beside it. Under the app button a "Download
the app" link opens getstoop.org/download in a new tab, for someone who
has no app for the link to open.

**That page does nothing with the link.** It never looks a code up, never
redeems one, and never opens a channel: it sits above `AppShell`, so
nothing beneath it has mounted. For the nameplate it asks the server
only for its public identity (the instance status and, if it has one,
its icon): whose server this is, never anything about the link. The two costs that would otherwise be
spent before the choice is offered — a use of a limited-use invite, and a
channel's unread marker, which opening it clears — are both still
unspent. A dead link fails where it always did, on the page that handles
it. "Continue in this browser" drops the gate and the app carries on
exactly as it would have.

**The gate reads the URL the browser landed on, once.** A shared link is
arrived at, not navigated to; following the router's location instead
would raise the gate every time someone opened a channel from the
sidebar. The answer lasts as long as the page is loaded, so a fresh load
asks again, with two exceptions. Under "Continue in this browser" sits
"Don't ask me again for 30 days": ticked when the browser is chosen, it
stores in localStorage (`api/browserChoice.ts`) the moment 30 days from
now, and until then the gate stands aside on any load — no page, and no
`stoop://open` fired. It is a choice about this browser on this server,
since localStorage is per origin; ticked and then choosing the app, it
stores nothing. The other is the reload the
refresh notice starts after an upgrade ([web.md](web.md#build-and-embedding)):
it marks itself in `sessionStorage`, and a load that finds the mark and
is a reload has the gate stand aside, since the page is coming back to
where it was rather than arriving at a link. Every load spends the mark,
so a reload that was called off never lets a later shared link through.

It fires for everyone, because a browser cannot tell whether the app is
installed: there is no API, and the user agent is off limits
(`api/platform.ts`). The cost is borne by the people it cannot help —
Firefox opens an app chooser and iOS Safari an error — and it is paid
once per link.

The card names no space, channel or person, only what kind of thing the
link leads to. Nothing has been looked up at that point, and a DM link
names a conversation only its participants may see.

Inside the shell there is no gate at all: `canOpenInApp` is false there,
and the link goes straight through.

The server is matched by exact origin, as everywhere else here: someone
who added the server by its LAN address while `public_url` is the public
hostname is offered a second entry rather than the one they have.

**A browser under automation is never reached for** (`underAutomation`,
on `navigator.webdriver`). Chrome answers a `stoop://` navigation with an
external-protocol prompt, and that prompt is not scriptable: it swallows
every event aimed at the page for as long as it stands, so a spec that
landed on a shared link could no longer be driven at all. The choice
still renders and its button still fires — a spec must never click it.
Nearly every spec joins its second user by following an invite link, and
many navigate straight to a channel or reload one, so they go through
`gotoShared` and `reload` in `e2e-pw/lib.ts`, which take the way past.
Either is safe on a page with no gate — it costs one selector check — so
a spec that lands on a shared link by way of a variable, or reloads onto
one, does not have to know in advance.

### Where a shared link comes from

`api/shareLinks.ts` builds them, and three places offer to copy one: the
message hover actions (`routes/Channel/MessageActions.tsx`), the channel
`⋮`, and the space header's Copy link button. Each is an ordinary `https://` URL on the
server's `public_url` when it has one, so an admin on the LAN doesn't
hand out a link that only works on the LAN — the same rule invite links
follow.

## The user agent

The shell sends Electron's user agent with the package's name taken out
and `Stoop-Desktop/<version>` appended, so a server log can tell it from a
browser. It goes on naming Electron: a host that checks its visitors tests
the page against what the user agent claims, and a shell claiming plain
Chrome never passes a Cloudflare challenge. Identity providers do refuse
an embedded browser, which is why sign-in with one goes through the system
browser ([Deep links](#deep-links)). The web app does not read it. The server does,
at sign-in: the shell's session lasts 90 days from its last use, not the
browser lifetime ([identity.md](identity.md#sessions)).

## Two repositories

| Here | In `getstoop/desktop` |
| --- | --- |
| `GET /version` and `webui.Bridge` | The compatibility gate |
| `api/platform.ts` and everything routed through it | The preload that fills `window.stoop` |
| `web/public/manifest.webmanifest` and the icons | Server list, sessions, views, tray, badge, picker, deep links, updater |
| This page | A README that points here |

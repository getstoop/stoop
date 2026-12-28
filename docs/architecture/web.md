# The web client

React 19, TypeScript, Vite, TanStack Router and Query, Zustand, and the
generated Connect client. No component library, no CSS framework, no state
management library beyond Zustand's small stores. The whole app is compiled
into `web/dist` and embedded in the Go binary with `go:embed`, so **there
is no separate front-end deployment** and no version skew between the API
and the client that calls it — except a page left open across an upgrade,
which asks to be refreshed ([Build and embedding](#build-and-embedding)).

## Layers

```
routes/       pages: layout and data wiring
components/   everything a page lays out
hooks/        behaviour shared across components
api/          the seam with the server: clients, queries, event handling, pure helpers
core/         pure helpers the phone app shares as source: no DOM, stores or React
stores/       ephemeral client state (zustand)
gen/          generated protobuf + service descriptors — never edited
styles/       one stylesheet per feature; themes.css and tokens.css above them
```

The rule that keeps this readable is one component per file, and a
component that outgrows that becomes a directory
(`components/ReachabilityForm/`, `routes/Channel/`). The full set of layout
rules lives in [../conventions.md](../conventions.md); this document covers
what the app *does*, not how its files are named.

## The transport

One Connect transport in `api/clients.ts`:

```ts
const transport = createConnectTransport({
  baseUrl: serverOrigin(),
  fetch: (input, init) => fetch(input, { ...init, credentials: "include" }),
});
```

`credentials: "include"` is required because the session is an `HttpOnly`
cookie. Every absolute URL the app builds for the server — the
transport, the `/ws` socket, the LiveKit signaling socket, the upload
request, invite links — comes from `api/origin.ts`, which today returns the page's own origin: in
development Vite proxies `/stoop.*`, `/files`, `/ws` and `/livekit` to the
Go server on `:8091`; in production the Go binary serves both the SPA and
the API. A client hosted somewhere other than the server would change
that one file.

Connect RPC routes live under `/<proto package>.<Service>/<Method>`, which
is why one `"/stoop."` prefix covers every service in the dev proxy.
`/files` is proxied too — without it the dev server answers those with
`index.html` and every uploaded image renders blank, which is a confusing
enough failure to be worth a comment in the config.

## Routing

TanStack Router, with a pathless `app` layout route beneath the root.
`AppShell` is that layout, and **it is where the auth guard lives** — every
route beneath it is signed-in territory, and there is one place that
decides so. It is two components in one file. `AppShell` itself only
decides: it loads the account, sends a visitor without a session to
`/login`, shows the terms gate (below) to an account that has not
accepted the terms, and then the email step (below) to an account the
server holds for want of an address. `Shell`, which it renders once all
three have passed, owns
the realtime connection's lifecycle (`startRealtime` in an effect), the
voice and do not disturb bridges and the blocked list, and renders the
space rail, so the socket exists for exactly as long as there is a
signed-in session that may use the app. `Shell` is keyed on the account's
id, so another account signing in starts all of it afresh.

When the session check says `Unauthenticated` it navigates to `/login`; any
other failure is retried, and the shell says it can't reach the server
meanwhile. It remembers where the
person was headed — an invite link, say — in `?redirect=`. That location is
read once rather than subscribed to: the shell stays mounted while the
transition is in flight, and reacting to the intermediate location would
loop, nesting the redirect parameter each time.

### The terms gate

A person accepts the terms of use before they reach the app. The server
only records which version an account accepted
([identity.md](identity.md#terms-of-use)); the clients decide when to ask.
`AppShell` compares `me.acceptedTermsVersion` with the version bundled in
the app (`termsGate` in `core/terms.ts`) and, when the account's is lower,
renders `components/TermsGate.tsx` **in place of** `Shell`: no socket, no
bridges, no page and none of their queries exist behind it. Because the
gate is in the one guard, it covers every way in — registration, an
invite, a login provider, the desktop app — without the login and
registration pages knowing about it. The setup wizard is outside the
guard, so the first admin meets the gate when they leave the wizard for
the app.

The gate is on the front-door frame. It is headed "Terms of use" for an
account that has accepted nothing and "The terms have changed" for one
that accepted an older version. Accept is always enabled: it calls
`AcceptTerms` with the bundled version and writes the answer onto the
cached `me`, which is what swaps the gate for the app. "Decline and log
out" ends the session the way Log out does (`api/logout.ts`) and goes to
`/login`. The terms scroll in a box that gives up height before Accept
leaves the window (`styles/terms.css`); below 768px the box takes
whatever the stacked panel has left.

**The wording is one file, `web/src/core/terms.ts`,** in `core/` so the
mobile app can bundle the same file (its gate is per server:
`mobile/README.md` → Screens and routes): `TERMS_VERSION`, and `TERMS` as plain data (a title and
sections of a heading and paragraphs) that `components/TermsText.tsx`
draws without a Markdown parser. The wording is a draft awaiting a lawyer's
review: its conduct rules and standard clauses are adapted from GitHub's
site policies (CC0-1.0, so the text carries no credit), and the sections
on who runs what are our own. `TERMS.placeholder` is false; while it is
true a "Placeholder wording" tag is drawn over the text. To change the terms, edit `TERMS` and raise
`TERMS_VERSION` by one: every account is then asked again at its next
page load. Changing the wording without raising the number asks nobody.
The last section names the publisher's contact page,
`getstoop.org/contact`, as plain text; the page is in the website
repository.

The same text is read again under Account → Terms
(`routes/Profile/TermsSection.tsx`), the last entry of the account nav on
every host, with no buttons.

### The email step

A server that requires an email address holds an account without a
confirmed one ([identity.md](identity.md#email-address)); `GetMe` says so
with `email_required`, and the server is the only judge. Past the terms
gate, `AppShell` reads it (`useEmailRequired` in `api/queries.ts`) and
renders `components/EmailGate/` in place of `Shell`, as the terms gate
is, on the same frame. A call's controls go with `Shell`, so the step
leaves a voice call when it mounts (`leaveVoice`).

`gateStep` (`EmailGate/state.ts`) picks the face. "Email address" is
`components/EmailAddressForm.tsx`, the account page's form. "Check your
email" (`EmailGate/SentStep.tsx`) shows while an address waits for its
link, with Resend and Use a different address, whatever the sign-in's
age. A sign-in past the recent-sign-in window (`useRecentSignIn`), or a
Send link refused for want of one, gets Confirm it's you instead of the
form, which goes to `/confirm?next=/` and comes back to the step. Under
each is Log out and, where the server allows it, Delete account
(`components/DeleteAccountForm.tsx`).

Only a `GetMe` that no longer says `email_required` swaps the step for
the app, and the step asks again (it invalidates the `me` query) after
Send link and when its tab or window is come back to. The same query is
what brings the step up over an open app: any call refused with
`Stoop-Email: required` refetches it (`needsEmail` in
`api/emailRequired.ts`, caught in `api/clients.ts`), and so does the
socket closing with 4002 ([realtime.md](realtime.md#the-client-side)).

```
/login                          public
/setup                          public, first-run
/auth/desktop/complete          public, the desktop sign-in hand-off
/auth/desktop/return            public, back to the desktop app
/confirm-email   ?token=<t>     public, an email's confirmation link
└── app (AppShell — auth guard)
    /                           home
    /admin           ?tab=accounts|reports|spaces|hosting|login|storage|integrations
                     ?tab=integrations&bot=<id>  one bot's page
    /activity       ?tab=threads|reactions  the Activity cards in the sidebar slot
      /                         nothing open
      /dm/$channelId ?m=<id> ?t=<root>  ChannelView, a conversation
      /s/$spaceId/c/$channelId  ?m=<id> ?t=<root>  ChannelView, a channel
    /profile         ?tab=appearance|notifications|voice|muted|security|terms  ?edit=true
    /join/$code      ?space=<name>
    /dm
      /                         conversation list
      /u/$userId                someone's profile page
      /$channelId    ?m=<id> ?t=<root>  ChannelView with an empty space
    /s/$spaceId/settings   ?tab=channels|members|groups|invites|banned|integrations|owner
    /s/$spaceId
      /                         space index
      /search        ?q=<words>  message search
      /events                   the space's events still to come
      /u/$userId                someone's profile page
      /c/$channelId  ?m=<id> ?t=<root>  ChannelView
```

Two things are worth pulling out.

**Search parameters are validated, and validation returns the key
explicitly even when it rejects.** A route's search is merged over its
parent's *raw* search, so omitting a rejected key would let the unvalidated
value through — a subtle enough trap that `safeRedirect` and every
`validateSearch` in `router.tsx` are written to always return the key.

`safeRedirect` itself refuses anything that isn't a same-origin absolute
path, and refuses `/login` in particular: a redirect back to the login page
would leave someone stuck on the form after a successful sign-in.

**`?m=<id>` is the deep link into history.** An activity row, a shared link,
or a reply quote opens the channel *around* that message in one round trip
— see [messaging.md](messaging.md#history). For a reply that shows only in
its thread the server centres the channel on the root and names the
thread, and the timeline opens it in the side panel at that reply.
`?t=<root>` (with `?m=` for one reply) is a thread's own link: the side
panel opens it and then takes both out of the address. The channel it
opens lands at the thread's root. With that channel already on the page
only the panel opens, and the timeline stays exactly where it is
(`followedLinkFrom`, `routes/Channel/followedLink.ts`). A link is landed
on once: returning to the channel later (a plain click, the browser's
Back, coming back from Activity) opens it as if no link had been followed:
at the "New messages" line, or the bottom when nothing is unread
(`routes/Channel/useLanding.ts`).

**A person's profile page has two addresses, so the sidebar the reader
came from stays put.** The user card's View profile, and its face and
name, lead to `/s/$spaceId/u/$userId` when the card was opened in a space
and to `/dm/u/$userId` anywhere else (`components/ProfileLink.tsx`); both
render `routes/UserProfilePage.tsx` in the main column. The page
(`components/UserProfile/`) reads the person through `GetUserProfile`, as
the card does, and lists the spaces the reader shares with them from one
`GetMember` per space the reader is in (`useSharedSpaces`), where "not a
member" is an answer and not an error. What the reader can do about the
person is one hook the card and the page share
(`hooks/useUserActions.ts`). The reader's own id redirects to `/profile`,
whose Profile section is that same page as others see it, with Edit
profile and Your notes where Message would be
(`routes/Profile/OwnProfile.tsx`). Edit profile opens the fields in place
(`routes/Profile/ProfileEditor.tsx`: the names, pronouns, bio and the
local time switch in one `UpdateProfile` call, the avatar as its own upload); saving or cancelling
comes back to the page. The fields being open is `?edit=true`, replaced
and never pushed, which is how Edit profile on the reader's own card
lands on them.

**The kit workspace is not a route.** Storybook (`make storybook`) is its
own dev server over the same Vite config; no app module imports a story,
so nothing of it reaches the binary
([design-system.md](design-system.md#what-holds-it)).

## State: one source of truth

**Server data lives in the TanStack Query cache, except messages, which
live in the channel log store. Ephemeral client state lives in Zustand.
Nothing lives in two places.**

This is the most important structural decision in the client, and realtime
is why. Events from the WebSocket are applied *directly to the one place
that holds the thing they are about* (`api/ws.ts`) rather than to a
parallel event store. A `member_updated` invalidates that member's query;
a `channel_read` patches the channel's record in its list; every event
about a message goes to its channel's log, where a `message_created`
takes its place among the rows and a `reactions_changed` replaces a
message's reaction set.

The alternative — an event store that components merge with fetched data —
means every component has two sources that can disagree, and the disagreement
only shows up under a race. Here each fact has one home, and a component
that reads it cannot be behind a component that listened to the socket.

Messages have a home of their own because the query cache is the wrong
shape for them. A query is one request's answer, refetched whole; a
channel's messages are one growing, sparsely read log, and what the
reader has in view is a range over it that pages at both ends, jumps,
and takes events by position. Holding that as a cached array meant
request bookkeeping (events kept per in-flight request, a reconnect
counter) and a reconnect that refetched everything. The channel log
([channel-log.md](channel-log.md)) is a store
built for it: one log per channel, rows merged by the `seq` the server
stamps on every change, and a reconnect that asks `ListChanges` for what
was missed from the seq it holds. Nothing about a message is in the
query cache except the one-message copies fetched on their own (a linked
message's card, a thread's root before the log holds it), which an event
about the message makes the client fetch again.

The stores, and what each is for:

| Store | Holds |
| ----- | ----- |
| `connection` | Socket status, our user id, the channel currently on screen, who is online, who is on do not disturb, and typing hints with expiry. |
| `voice` | The LiveKit room, the track registry keyed by participant and source, participants from the gateway, mute/deafen/camera/screen flags. |
| `channelLog` (in `api/channelLogStore.ts`) | The channel logs held: one per channel on screen, with the rows, the position (`seq`), the channel's view and one per open thread, and beside each view whether a page is out (`loading`) and where to land after a jump (`landOn`). The section below. |
| `layout` | `drawerOpen`. That is the entire mobile navigation state. |
| `sidePanel` | What the side panel shows, or nothing, saved per tab ([The side panel](#the-side-panel)). |
| `dialogs` | The promise-shaped `confirm` / `prompt` / `notice` queue. |
| `recorder` | The one clip being recorded for a composer (a voice clip in its strip, a camera clip's dialog from open to close, or a screen recording from the press until its review ends, drawn by `components/Recorder/ScreenRecordingHost.tsx` in `AppShell` so it follows the member across pages), a finished one waiting for that composer to take it, and why the last attempt did not start ([messaging.md](messaging.md#recording-a-voice-clip)). |
| `clipPlayback` | The speed voice clips play at, and beside the store which player has the turn, so one plays at a time ([messaging.md](messaging.md#playing-a-clip)). |
| `emojiWindow` | Whether the Emoji window is open, rendered by `components/EmojiWindowHost.tsx` at the root so the emoji picker can close and leave it standing ([Custom emoji](#custom-emoji)). |
| `announcer` | The sentence a screen reader is told about a change that only shows on screen; `announce()` sets it and `components/Announcer.tsx` is the hidden live region that speaks it. |

`connection.activeChannelId` deserves a note: it is what lets a realtime
handler tell "a message arrived in the channel I am reading" from "a
message arrived somewhere else", which is the difference between marking
something read and raising a badge. `useMarkChannelRead` sets it, and
only while the channel's timeline is on screen: a voice room's stage
with its chat hidden or replaced shows the channel's page without it
([voice.md](voice.md#the-clients-track-registry)). A channel under the
side panel on a narrow screen, where the panel covers the whole page, is
not on screen either. Being on screen is not enough to be read: what the reader has reached there has to be past the
read marker too, or, with no marker yet, the window has to hold the newest
message ([below](#the-channel-log-store), When a channel is read).
`atBottom` beside it says whether that channel's list is at its bottom;
`MessageList` sets it from the same reading its pill uses.

### The channel log store

One **log per channel**, not per view: the channel's timeline and each
open thread of it are ranges over the same rows, so an edit reaches the
root in the channel and the same root above its replies in one write.

`core/channelLog/` is the pure model. A `ChannelLog` holds `seq`, the log
position through which every change is known; `seenSeq`, the highest seq
any event has carried; `rows`, every row known by id, tombstones
included; a `View` for the channel and one per open thread (a range of
two ids with `hasOlder` and `hasNewer`, a `pendingNewer` count for the
pill, and a `generation`); the retention `floor`; and `needsCatchUp`. Its
rules, one file each, all pure:

- **Merge by seq** (`rows.ts`): a copy replaces the held row with a
  higher seq; the server's copy (a page, a `ListChanges` page, an RPC's
  answer) also wins a tie, because it is the whole row while an event may
  have patched the held one partially and stamped it with that seq (a
  reaction on top of an edit the socket missed). An event's copy at an
  equal seq is ignored. A tombstone is a row with `deleted` set: it stays
  in the map, hidden, so a stale copy cannot bring it back, and shows only
  as the placeholder root of a thread that still has replies.
- **Events** (`events.ts`): each of the five message events yields a row at
  the event's seq, and every one moves `seenSeq`. The next seq advances
  the position; one further on is applied too (higher wins) but marks a
  gap; one at or below is ignored. A partial event (a reaction, a pin, a
  thread summary) about a row that isn't held covers nothing of its seq,
  so it marks a gap too and the catch-up brings the whole row. Before the
  first page rows are kept and the page decides; `hasPage` (`pages.ts`)
  is what says a page has been taken, since a channel with no messages
  yet is at 0 after its page as before it.
- **Position** (`position.ts`): a load that sets the position (the first
  page, a catch-up's last page) covers the changes through the seq the
  server read before its rows, so an event seen above it was not covered
  and leaves `needsCatchUp` set, rather than the load clearing it; the
  loader then runs another pass. That is how a message missed while the
  first page or a catch-up was out is still fetched.
- **Pages** (`pages.ts`): `opened` and `jumped` replace a view's range and
  move its generation, so a page out for the old range is dropped when it
  answers; `paged` grows the range. The first page a log sees sets its seq;
  later pages never move it.
- **Prune** (`prune.ts`): a view holds at most `LOG_CAP` (2000) shown rows.
  Past that the end away from the reader goes and that end's flag is set
  (paging older makes the view stop being live). A dropped row leaves the
  map unless another view still lists it.
- **Catch-up** (`catchUp.ts`, `floor.ts`): a `ListChanges` page merges
  every row, places a row new to the log as an event would, and drops what
  is below the retention floor, sparing pinned roots and their threads as
  the sweep does. The position moves only on the last page, to the
  channel's seq or the highest row's. Every answer's rows are judged
  against the floor held or the answer's, whichever is higher, so a page
  asked for before a sweep cannot bring back a row a catch-up since
  dropped. `refreshed` merges a view's newest page asked for again after
  a reconnect, moving neither the range nor the position.
- **Overlay** (`overlay.ts`): the reader's half of a root's thread summary
  (`participating`, `muted`, `unreadCount`, `atYou`, `lastReadMessageId`)
  is not a row fact and has no seq; the read marker in it only moves
  forward. `withThreadOverlay` patches it on the held copy, for the app's own
  read and mute events.
- **Items** (`items.ts`): `channelItems` and `threadItems` remember their
  last answer per view and hand it back while the rows are the same map,
  or while every item is still the same object, so a change to rows a
  list does not show leaves its identity alone.

The reader's own send is not in the model: the composer awaits
`SendMessage` and the answer's row (a `Message` with a seq) is merged like
an event's.

`api/channelLog.ts` is the loader: a Zustand store of logs by channel
(`api/channelLogStore.ts`, with each view's `loading` and `landOn` and the
hooks `useChannelItems`, `useThreadItems`, `useRow`, `useView`,
`useViewStatus`), and `openChannel`, `openThread`, `loadOlder` and
`loadNewer` (one request per view per direction), `jumpTo`,
`jumpToLatest` (which opens a view not yet held on its newest page: the
fallback when a landing's message is gone), `applyEvent`, `patchThread`,
`reconnected`, `closeThread` (a thread's view goes from its channel's log
with the rows only it kept) and `forget` (the whole log; either also ends
the epoch a page still out was asked in, so its answer is dropped). `reconnected` owes every held
log a catch-up and, once it is done, asks for the newest page of each
view that has one again (the channel's, each open thread's, and an open
thread's root, which a thread's page never lists), merged with the server
winning a tie: a thread's reads and mutes changed on another device while
the socket was down are per-viewer facts that bump no seq, so
`ListChanges` carries nothing for them, and the pages refresh them on the
rows the reader is most likely looking at. A page that fails is asked for
again with the catch-up's backoff while the socket stays open, until the
log is forgotten or a later reconnect asks for it again. Outside those
pages, `recheckAfterReconnect` in `api/threads.ts` asks, once each log is
caught up, about every held root whose line shows unread or is at the
reader (the at-you lookup, which then takes the count as well); a row
showing nothing keeps its old reader's half until it is paged in again.
Each of these requests, and each catch-up page, fails after 15 s without
an answer, so one sent on a connection that died while the machine slept
cannot hold back what waits on it (a failed lookup is not retried; the
next reconnect asks again). Two more are for what the app has in hand before the
server's event: `holdRow` merges a row by seq exactly as an event's (the
answer to a send or an edit, a thread's root fetched for the panel), and
`patchRow` changes a held row at its own seq (a reaction or a pin before
the server answers, the reader's own delete hidden at once), so the event
that follows, at a higher seq, replaces it, and a refusal is reverted
with another patch.
`api/channelLogCatchUp.ts` runs one `ListChanges` loop per channel, shared
by concurrent callers, retried with backoff capped at 15 s while the
socket is open (a page unanswered after 15 s counts as failed), and run again while a pass leaves the log owing (an event
seen above where the pass settled); a refusal that won't change (no
access, not found, signed out, a bad request) ends it with `needsCatchUp`
still set.

**Who holds a log.** `useOpenView(view, landing?, reader?, away?)` in `api/channelLog.ts`
is how a page or a panel takes a channel: it holds the log while mounted
and opens the view on its newest page, or on the page with the
reader's first unread message (the next two paragraphs), asked for again a
few times when the request fails, as the query it replaced was, unless the
caller is landing on a message (a `?m=` link, a thread's focused reply), in which
case the list's jump brings the page around it instead, so no second
page races the first. The channel page holds the channel it shows and
each open thread holds its channel too; the log is forgotten when the
last holder leaves, so what is held is what is on screen, as the old
store forgot a window when the cache let go of it, and a thread that
closes while its channel stays held drops only its own view
(`closeThread`). Memory is bounded by
`LOG_CAP` per view, with rows outside every view bounded only by the
retention floor until the log goes (the proposal's known leftovers).

**Which page a channel opens on.** The channel page passes `useOpenView`
where the reader stood (`Reader`: the read marker `useLanding` took as the
channel opened, and whose it is), or null until the channel's record has
arrived, and no page is asked for until then. `openingPage`
(`api/channelLogOpening.ts`) keeps the newest page unless the
marker is older than all of it (`startsPastMarker` in
`core/channelLog/pages.ts`). Then it asks for the page around the marker,
or the page after it when the marker's message is gone or shows only in a
thread. When that page has nothing new to the reader (quiet rows, their own
posts), the newest page is kept: there is no second try. Only the page
chosen goes into the log, so the newest is never drawn and then replaced.
The range stops short of the newest row, as after a jump: newer pages load
on scroll, and the "Jump to latest" pill is offered. A channel never opened
has no marker and opens on its newest page. A direct message never opened
(`Reader.dm`: one-to-one, group or the reader's own notes) opens on its
oldest page instead, every message in it having been sent to the reader:
the page after an id lower than any message's, or after the retention
floor when there is one (the server lists expired messages until it sweeps
them, and the log drops them), with nothing older than it, so the line
stays above its first message. One longer than a page is
therefore not read by opening it (below). A channel whose log a thread
in the side panel kept has rows drawn before the answer, so its list is
told to land on the line again (`landOn: "new"`).

**Which page a thread opens on.** The same, from the reader's half of the
root's summary as the thread opens (`threadNewAfterId`,
`core/threadUnread.ts`), so no page is asked for until the root is known.
Only `ListMessages` and `ListChanges` fill that half: a root in the
channel's range has it, and any other is fetched for it, held or not,
since an event may have brought the held one. A thread the reader muted, or
with nothing unread in it, has no reader to pass and no line: the newest
page. Otherwise the line goes after the thread's read marker
(`lastReadMessageId`), and `openingPage` picks the page. A thread never
read has no marker: the line goes after its root, so above its first
reply, and one longer than a page opens on its oldest page. That is so
whether or not they are in the thread: outside a one-to-one conversation
`unreadCount` is always 0 in one they are not in, so there the missing
marker alone says it is all new. The
oldest page starts at the root and not at the retention floor, as a
conversation's does: a thread is kept or swept whole, with its root.
`ThreadView`
takes this once and holds it, since reading the thread moves the marker. A
thread opened on one reply (`focusId`) lands there, on the page around it,
and draws the same line, as a channel opened by a link does: above the
first new message the window holds, so at the top of a window that starts
past the marker until older pages load, and nowhere in one that ends
before it.

**A voice room's chat that comes back is the channel opened again.** The
chat can leave the screen while the room's page stays: hidden, replaced by
a thread in the side panel, or covered by a full-screen stage. In all
three no list is drawn meanwhile (`away` in `routes/Channel/index.tsx`),
and the list that mounts when the chat is back opens as a channel does:
the "New messages" line is drawn from the read marker as it is then
(`routes/Channel/newLine.ts` follows the marker while the chat is away),
and the list lands on it, or at the bottom with nothing unread. A window
that holds the newest message has what an opening would bring, more than a
page of it included, and stays; one that stops short is asked for again
through `openingPage`, and lands when it comes. A chat not shown since the
page opened asks for its first page only when it shows. A chat back after
a link was followed to it lands on the message instead. Resizing the
window past the breakpoint, which moves a chat on screen between the side
panel and the page, is not a return: it stays in the same opening.

**When a channel is read.** The channel on screen is marked read once
what the reader has reached in it is after the read marker, and only
while the page has attention (`reachedAfter` and `channelReadTarget`,
`api/unreads.ts`; `useMarkChannelRead` keeps the answer). They reach a
message in one of two ways:

- **A page brings it.** The window's newest message after a page is loaded
  counts as reached, wherever the list stands, and then the whole channel
  is read, up to its newest message. The page a channel with a
  marker opens on always passes it when something is unread, so opening it
  reads it all, however much is unread. A window wholly at or before the marker (a link
  to an old message) reads nothing, and the channel stays unread until a
  page loaded forward passes the marker or "Jump to latest" replaces the
  window. A channel never opened has no marker for a page to pass, so a
  page reads it only when the window then holds the newest message: opening
  it as usual does, while a link to an old message, or opening a direct
  message longer than a page (at its first message), leaves it unread, red
  count and all, until the reader pages forward to the newest message or
  jumps to it.
- **It arrives while the list is at the bottom** of a window that holds
  the newest message, or the list gets to the bottom later, by hand or by
  the pill. `ws.ts` shows a message read as it lands in the first case,
  given attention. While a voice room's chat is away from the screen
  there is no list to hold anything back: nothing is read, and what came
  meanwhile is read once the chat is back, which opens the channel again
  (above).

A message that arrives out of view, by an event or a reconnect's catch-up, with the reader scrolled up or the
window short of the newest message, is not reached: the pill counts it,
the channel goes unread as one landing anywhere else makes it, with its
red count if it is addressed to the reader, and the server hears nothing.
A channel opened far back was read to its newest message on opening, so
its window, still short of that, is before the marker until the reader
pages on. Paging on past the marker reads the whole channel, messages
that arrived meanwhile included, and the pill goes on counting those
still beyond the window. Quiet rows are left out of all of it: one is
after the marker of a channel that is read.

On a narrow screen an open side panel covers the channel, so the channel
is not being read either (`isBeingRead`, below), though its list stays
drawn underneath. A message that lands there goes unread and alerts as one
landing in any other channel does. When the panel closes the channel is
read by the rule above: with its list at the bottom, all that landed
meanwhile is read. Beside the channel, on a wide screen, the panel changes
nothing. The thread in the panel has its own rule (next).

While a followed link's jump is out the channel is not being read at all
(`isBeingRead`, `routes/Channel/beingRead.ts`): the rows drawn meanwhile
may be a window an open thread kept, and the rule is for the one the jump
loads. A jump that finds nothing ends the wait too.

Nor is a channel that a thread's link (`?t=`) opened, which only stands
beside the thread (`backdrop`, `routes/Channel/followedLink.ts`): nothing
in it is read, and what lands there goes unread and alerts, until the
reader scrolls it (by hand, by a quote or by the pill), posts in it or
closes the side panel, or shows a voice room's own chat in the panel. From
then the rule above applies. A link to a message (`?m=` alone), or a thread
opened from a channel already on the page, holds nothing. A reload opens
the conversation afresh, so the rule above applies then too, even with the
thread restored in the panel.

**When a thread is read.** The thread open in the side panel goes by the
same rule through the same functions (`reachedAfter` and `readTarget`,
`api/unreads.ts`; `useMarkThreadRead`), from the reader's marker in it and
its own list's bottom (`threadAtBottom` beside the channel's `atBottom`,
`stores/connection.ts`). Three things differ. The client doesn't know the
id of a thread's newest reply beyond its window, so a window short of it
reads to the server's newest (`MarkThreadRead` with no `reply_id`): a
reply that lands beyond the window between the page and the send, which
waits for attention, is read with it. A reply read as it lands
(`isReadingThread`, `api/threads.ts`) is left out of the line's count, and
needs no note of its own, as the marker stays behind it until the server
answers. And a thread opened again on another reply reads nothing in its
first render, which still has the view of the opening it replaces.

**What goes where.** `MessageList` draws `useChannelItems` or
`useThreadItems` and reads `useView` for the edges and the pill's count
and `useViewStatus` for `loading` and `landOn`. The composer `holdRow`s
the send's answer, or `jumpToLatest` when the view stops short of the
newest row. `api/reactions.ts` and `api/pins.ts` `patchRow` before the
server answers. `api/threads.ts` keeps the reader's half of a root's
thread summary (`participating`, `muted`, `unreadCount`, `atYou`,
`lastReadMessageId`, which are not row facts and carry no seq) through
`patchThread`, computing it from the held root before the `thread_changed`
event is applied and only when the log applied it, so a copy the catch-up
already brought is never counted twice. A row's author is drawn through
`core/author.ts`, which overlays the member from the members list the
sidebar already holds on the row's embedded author, so `member_updated` and
`groups_changed` refetch the members and groups and never the messages;
someone no longer a member (left, deactivated, deleted) is shown from their
profile (`GetUserProfile`, `api/authors.ts`, one request per departed author
held for the session and asked again on `member_updated` and
`member_removed`), which is what carries the mark that the account was
deleted. A mention of such a person (`MessageBody`) and their name in a
reaction's tooltip (`ReactionBar`) come from the same profile, so an old
mention of someone an admin deactivated still opens their card under their
current handle; a deleted account's mention stays its saved handle as text.
A one-to-one conversation whose other person deleted their account or is
deactivated (`dmClosedOther` in `core/dms.ts`) shows a notice where the
composer would be and takes no threads, and turns writable again when a
reactivation's `member_updated` refetches the conversations.

## The api/ layer

Pure helpers and query definitions, deliberately outside components so they
are testable and reusable:

- `queries.ts`, `channels.ts`, `dms.ts`, `invites.ts`, `activity.ts` —
  query keys and fetchers.
- `channelLog.ts`, `channelLogStore.ts`, `channelLogCatchUp.ts` — the
  channel logs: the store, the requests that fill a view, and the
  catch-up ([realtime.md](realtime.md#the-channel-log-on-the-client)).
- `ws.ts` — the realtime client and the event → store mapping. An event
  about a message goes to its channel's log (`applyEvent`); every other
  event is applied to the query cache.
- `activeReport.ts` — the page's `active` report, started and stopped
  with the socket ([realtime.md](realtime.md#the-active-report)). Input
  on the page (keys, pointer, wheel, touch) reports at most once a
  minute, and the first input after the socket opens reports at once.
  Never the scroll event itself: the message list scrolls on its own as
  messages arrive. A
  call on this page reports on joining and once a minute until it ends.
  A report the closed socket could not send does not count. Inside a
  desktop shell with `onSystemActive` ([desktop.md](desktop.md)) the
  shell's signal reports instead of the page's input.
- `unreads.ts` — the unread derivations (the bold name, the space dot)
  and the read marker's move, which route an empty space id to the DM
  list instead of a space's channels. Whether a landing message is read
  is the marker's to say, not its author's (`withArrival`,
  `core/unreads.ts`): read when the held marker is already at it, which
  the server's `ChannelRead` for a post from the app sees to by coming
  first ([messaging.md](messaging.md#reads-and-unreads)), or when it
  lands at the bottom of the channel being read
  ([When a channel is read](#the-channel-log-store)); else unread, the
  reader's own post through a token included. A message landing there
  is shown read at once by `ws.ts` and noted in `readOnArrival.ts`; the server
  hears of it from `useMarkChannelRead` alone, the hook of the channel
  whose timeline is on screen, so a message judged "being read" in the
  moment between a navigation and its render is never read by a channel
  nobody is looking at.
- `stale.ts` — asking again for what a query's answer may have missed.
  The channel lists, the space list and the conversations are changed in
  the cache, from events and from actions' answers, through `patchList`.
  A fetch of the list out at that moment may have been
  answered before the change, so it is dropped and the list asked for
  again: the answer that stays was requested after the change. A first
  load has nothing to fall back on, so it lands and the list is then
  asked for again. With no fetch out, nothing is fetched. A burst of
  changes has one request out and one owed at most; the one out may be
  from before a later change, and shows until the owed one lands. A list
  no page shows is not asked for, only its fetch dropped: its next mount
  asks. A message shown read as it lands is ahead of the server, which
  would still answer unread, so it asks for nothing (`ahead`); the
  `channel_read` that follows asks. A reorder dragged in Space settings
  is ahead too and written directly, and its `channels_reordered` asks.
  One thing sits outside the rule. The space dot is worked out from the
  channel list held (`recomputeSpaceUnread`), so one worked out in the
  moment a burst shows an older channel list stays until the space list
  is next fetched.
- `readOnArrival.ts` — the message last shown read as it landed, by
  channel. Until the server has heard of it, its answers are from before:
  a channel list or the conversations fetched for any reason, or the
  `channel_read` of the message before. While the channel is on screen
  none of them moves its marker back past that message
  (`keepReadOnArrival`, `shownMarker`), which would show it unread and
  raise a desktop banner for it. Off screen the server's word stands, and
  so it does when sending the read failed: its list is asked for once,
  the marker moves back, and each move back sends the read once more
  (`readSender.ts`). The server's marker reaching the message, in a list
  or a `channel_read`, ends that, even before the read's own answer.
- `alerts.ts` — the badges' bookkeeping between answers. A badge shows
  the server's `Channel.alertCount` or `Space.alertCount`
  ([messaging.md](messaging.md#alert-counts)), never a number the client
  worked out: a message addressed to the reader that lands where they
  are not reading adds one to its channel and space (`noteAlert`, which
  adds nothing for a room `isMuted` says is muted, and asks for the
  spaces list when the cache cannot say); anything that can only lower a
  count (a read, the reader's own post's `ChannelRead`, a deletion, a mute) fetches the
  channel list and the spaces again while the held count is above zero
  (`refetchAlertsIfAny`), and an unmute always does (`refetchAlerts`).
  The counts are of unread mention and reply items, so Activity read on
  this tab or any other (`activityRead`) fetches every held channel list
  with a count, and the spaces (`refetchEveryAlertIfAny`). A
  `channel_read` never zeroes a count: a mention in a reply the channel
  doesn't show is read by the thread's marker and stays until that is
  read. A conversation's `alertCount` is always 0;
  `core/alerts.ts` counts it once while it has unread messages.
- `mutes.ts` — the one place the effective mute is derived for the
  room-shaped surfaces. The wire carries raw per-space and per-channel
  flags; `isMuted` combines them, and the dimmed rows, the bolding in
  `unreads.ts`, the pill dots and `alerts.ts` ask here. `undefined` means
  the cache is cold and callers treat it as unmuted. The surfaces about a
  single event do not ask: the desktop banner in `ws.ts` reads the
  server's `item.muted` stamp, which is right even on a cache that has
  never loaded the space, and the badges show counts the server has
  already applied every mute to.
- `customEmoji.ts` — the server's custom emoji list, one query
  (`customEmojiQuery`, `useCustomEmoji`) for every place that shows them
  ([Custom emoji](#custom-emoji)).
- `theme.ts`, `presence.ts`, `emoji.ts`, `shortcodes.ts`, `formatting.ts`,
  `errors.ts`, `loginErrors.ts`, `mentionClasses.ts`.

`core/` holds the helpers that need no browser, so the phone app imports
them as source instead of keeping copies (`mobile/README.md` → Code shared
with web). `scripts/check-core.mjs` refuses any import from outside
`core/`, `gen/` and `@bufbuild/protobuf`:

- `markdown/` — the message format's parser: blocks a line at a time
  (`blocks.ts`), inline syntax with a cursor (`inline.ts`), and the
  plain-text and link readers (`text.ts`).
- `mentions.ts` — mention and channel-link tokens, and the autocomplete's
  matching. The pills' class names stay web's, in `api/mentionClasses.ts`.
- `commands.ts` — the slash commands: the list, where each is offered,
  and reading a draft against it
  ([messaging.md](messaging.md#slash-commands)).
- `permissions.ts` — reads `Space.my_permissions` (and `GetMe`'s permissions
  through `useMyPermissions` in `api/queries.ts`) to decide which controls
  to show; it keeps no copy of the role table. The server still enforces.
- `channelLog/` — the channel log's model ([State](#state-one-source-of-truth)),
  which the mobile app's channel screen runs on too.
- `channelHeader.ts` — the header a channel screen shows beside its
  messages (the channel, its space, the member count, who is reading),
  what a realtime event does to it (a rename, a member coming or going)
  and which event means the channel is gone. The mobile app holds one;
  web reads the same facts from its query cache.
- `channelScreen.ts` — a channel screen's state over its log as a
  reducer: the header, why the channel can't be shown (the sign-in ended,
  the channel gone, the server unreachable), the session it opened with,
  the "New" line's marker and whether an older page is out, and each
  thread a screen shows over the channel (opened, paged, failed, read,
  closed). An open's answer lands under the view's generation it was
  asked for, so a stale one is dropped, header and all, and a thread's
  page only while a screen has it open. The mobile app's channel and
  thread screens run it on one log; web's screen is wired in
  `api/channelLog.ts` instead.
- `threadUnread.ts` — the reader's half of a thread summary as replies
  arrive (`viewerHalfAfter`, `namesMe`): web's `api/threads.ts` and the
  mobile app's screen reducer both move the unread count with it.
- `threadReplies.ts` — why a thread takes no new replies (a deleted root,
  an announcement channel), in the words web's thread panel and the
  mobile app's thread screen show in place of the composer; and the words
  for how many replies it has (`replyCountLabel`).
- `author.ts` — who a message is shown as being from: the member as the
  members list has them now, over the row's embedded author.
- `grouping.ts` — where a day line goes, which message continues the one
  before (same author, five minutes apart or less, same day), the first
  message under the "New messages" line, and `groupedRows`, a channel's
  rows with those lines in place, with `threadRows` for a thread's (the
  mobile app's lists; web's own form is `routes/Channel/MessageList/items.ts`).
- `blocks.ts` — which rows a block hides from the reader (a message, a
  poll or a delivered reminder by someone blocked), whether one is hidden
  or opened, and a thread line's faces without blocked people
  ([permissions.md](permissions.md#blocks)).
- `emoji.ts` — the reaction picker's set: the common row, every emoji's
  name and search keywords over the Unicode list (`emojiData.ts`,
  generated by `scripts/gen-emoji.mjs`) and the `:shortcode:` aliases
  (`shortcodes.ts`), `searchEmoji`, and the rules of the recently-used
  list each client stores its own way (`api/emoji.ts` in localStorage).
- `customEmoji.ts` — the server's custom emoji: names as typed, the
  token, which reactions and recents to show while the list is or is not
  known, the picker's search and the composer's `:name:` rows
  ([Using custom emoji](#using-custom-emoji)).
- `shareLinks.ts` — the paths a shared link carries (`channelPath`,
  `messageLinkPath`, which of the two a message's Copy link takes,
  `messagePath`, `threadPath`); what makes them links, and what a
  browser does on one, stays in `api/shareLinks.ts`.
- `alerts.ts` — `alertingTotal`, what one server's badge adds up to
  (the spaces' `alertCount` plus the DM pill's `dmUnreadTotal`, so the
  red badges on screen added up), for the desktop shell's plates, dock and tray and the mobile app's
  icon, switcher and You tab (its Activity tab shows the spaces' part
  alone); and `addressesMe`, whether a
  message counts as an alert for the reader the way the server counts
  them: never their own, except a row the server posted in their name
  that names them (a delivered reminder of theirs that names them or
  says `@channel` or `@here`, and the start line of an event they
  planned and are going to).
- `customEmoji.ts` — custom emoji as the apps read them: the count a
  server holds and the image's size limit (mirrors of the server's), a
  name as it is typed (`typedEmojiName`) and from a file's name
  (`emojiNameFromFile`), whether one moves (`isAnimated`) and
  `searchCustomEmoji`.
- `unreads.ts` (`badgeCount`, `isUnread`), `reactions.ts`
  (`toggledReactions`), `dates.ts`, `emojiText.ts`, `identity.ts`.

`errors.ts` maps Connect codes to human sentences, so a server-side error
string is never load-bearing for what a person reads.

## Themes

**Colour is a token contract.** `web/src/themes.css` holds one block per
theme, each a complete set of the same sixteen colour tokens — `--canvas`,
`--surface`, `--panel`, `--raised`, `--hover`, `--border`, `--text`,
`--text-muted`, `--accent`, `--accent-soft`, `--on-accent`, `--ok`,
`--warn`, `--danger`, `--shadow`, `--scrim` — **and nothing else.**

Never type, never spacing.

Nothing under `styles/` names a colour literal; every component reads
tokens. So **a new theme is a forty-line block that works with every
feature**, including features written after it.

Everything that is not colour — radius, type, motion, focus, stacking — is
one block in `web/src/tokens.css`, shared by every theme. A second block
there derives the four status tints (`--ok-soft`, `--warn-soft`,
`--danger-soft`, `--danger-border`) from the theme's colours, on every
theme scope. A third holds the one palette no theme sets, the
`--on-video-*` colours of what the voice stage draws over video.

**The choice is per client and never the server's business.** It lives in
`localStorage` under `stoop.theme`, is stamped on `<html data-theme>` by an
inline script in `index.html` *before anything paints* (which is why the
CSP hashes that one inline script rather than allowing inline scripts
generally), and is managed by `api/theme.ts` afterwards. "Follow system" is
a preference over a dark/light pair, resolved by `prefers-color-scheme` and
followed live. The composer's drafts sit beside it, under `stoop.draft.*`
([messaging.md](messaging.md) → The composer).

Nothing a space or an admin sets can recolour someone's client.

`[data-theme]` blocks are plain attribute selectors, so the Appearance
picker's cards can scope a theme to their own subtree and preview it with
the real CSS rather than an approximation.

Twenty-seven themes ship, in three tiers. Light: Daylight (the light
default), Newsprint, Subway Tile, Pigeon, Laundromat, Boardwalk, Whiteout,
Library, Ginkgo. Dim, grounds a step lighter than any dark, for a lit
room, one per hue family: Rooftop, Water Tower, Scaffolding, Sidewalk
Chalk. Dark: Brownstone (the default), Dusk, Bodega, Blackout, Fire Escape, Nightcap, Night Bus,
Mailbox, Streetlight, Neon, Ferry, Bike Lane, Crosswalk, Concrete.

The picker shows one filter at a time rather than the whole wall: the
three tiers, Accessible, or All. Each `THEMES` entry carries a `tier`
(what it files under and what its card prints), `kind` (the dark-or-light
half it can be under Follow system; dim is dark here), and optionally
`tags: ["accessible"]` with a `why` line the Accessible filter shows under
the card. Five carry that tag: Whiteout and Blackout for contrast,
Crosswalk for red-green colour blindness (its status colours are the
Okabe-Ito blue, yellow-green and vermilion), Concrete for no tint, Library
for low glare. The picker opens on the tier of the theme in use, so the
highlighted card is on screen; the filter is not remembered.

Adding one is four touches — a block in `themes.css`, an entry in
`THEMES` (`api/theme.ts`), its id in `index.html`'s pre-mount list, and
the expected card list in `web/e2e-pw/themes.spec.ts` — and `make lint`
refuses it until it passes contrast: `scripts/check-themes.mjs` rejects a
theme whose text, accent, or muted text fail WCAG contrast on its surfaces.
`api/theme.test.ts` fails if the pre-mount list or `themes.css` falls out
of step with `THEMES`.

## The kit

`controls.css`, `fields.css`, `surfaces.css` and `date-time-field.css` own
the parts every feature reaches for: `button.primary`, `.chip`,
`.icon-button`, `.badge`; text
inputs, selects and textareas (styled at zero specificity with `:where()`,
so any feature rule wins without a specificity fight); the words-above-field
label, `label.toggle-row`, `input.switch` (`<Switch>`, an on/off
setting) and `input.checkbox` (`<Checkbox>`); `.card`, `.card-row`, `.modal`, `.dots-menu`,
`.tooltip`; and `DateTimeField`'s field and panel.

A feature sheet styles layout and its own parts. It never declares an input
or a button from scratch, and a control the second feature wants moves to
the kit *before* the second feature uses it.

**No browser dialogs.** `window.confirm`, `prompt` and `alert` are replaced
by `confirm`, `prompt` and `notice` from `stores/dialogs.ts` — the same
promise shape, rendered by `components/DialogHost.tsx` on the same `Modal`
frame every other modal uses. E2E specs answer them with `acceptDialog` /
`dismissDialog`, which is only possible because they are real DOM.

`scripts/check-styles.mjs` enforces the token rules in `make lint`, and
Storybook (`make storybook`, dev only) renders every shared part with a
theme switch, so a kit change is checked in every theme before it ships.

## The settings frame

Profile, space settings and server admin share one frame
(`styles/settings.css`): a
settings nav column in the channel sidebar's slot (it replaces the
channel sidebar on `/s/:id/settings`), a content column up to 960px,
and inside it flat groups built from setting rows and `DataTable`s. Below 768px the nav is a scrolling chip
strip under the header, rows stack, and tables fold to a labelled stack,
all from `mobile.css`. `components/SettingsFrame.tsx` is the frame;
each page passes it a header, its section links and the section on
show. A section that heads itself passes no title: the account's
Profile, which is the reader's profile page. Space settings is routed beside the space layout, not inside it,
which is how its nav takes the sidebar's place.

- A single setting is a `SettingRow` (`components/SettingRow.tsx`): title
  and description on the left, control on the right.
- A page groups rows in one `section.card`; a page with several fields is
  one form with one "Save changes", disabled until something differs from
  the server.
- A list of people, channels or webhooks is a `DataTable`
  ([Tables](#tables)).

The Hosting form is
the same rows with `stack` for the groups that hold several controls.
The setup wizard shows each group's fields on a screen of its own
(`TunnelFields`, `TailscaleFields` and the relay fields), sharing the
form's draft through `useReachabilityDraft`.

## Tables

Every list with columns on the settings pages is a
`components/DataTable` (styles in `data-table.css`, the phone fold in
`mobile.css`).

- A section declares `columns` and hands over `rows`. `rows` undefined
  means loading; an empty array shows the section's `empty` line.
- Search, sort and paging are
  [TanStack Table](https://tanstack.com/table) v9, registered once in
  `DataTable/features.ts` and kept inside the component. Everything is
  client-side: each list is already fully loaded.
- The markup is a real `<table>` with `table-layout: fixed`, so every
  row shares the header's columns. The first column takes what is left;
  the others give a width in `meta.width`.
- `columns` must be stable between renders (module scope or `useMemo`):
  a cell is mounted as a component, so a new cell function remounts it
  and an input inside loses focus. Cells that need this render's state
  read it through a ref (`ChannelTable`).
- A sortable column needs an `accessorFn` that returns the value to sort
  by: a rank or a timestamp, not the printed text. Columns sort unless
  they say `enableSorting: false`. A list whose order is the data
  (Channels) passes `ordered`: no sorting, no paging.
- `search` adds the filter box and count. `pageSize` defaults to 25 and
  the pager shows only past one page.
- A row takes at most two inline actions; more go in a `DotsMenu` in a
  column marked `meta.actions`. Members puts every action in the menu.
- An ordered table whose order is editable passes `reorder`: each row
  gains a drag handle in a leading column and rows are dragged with
  [dnd-kit](https://dndkit.com) (`DataTable/Sortable.tsx`), which also
  moves a row from the keyboard — focus the handle, Space to pick it up,
  the arrows to move it, Space to drop. `reorder` needs `ordered` and no
  `search`, so the ids it hands back are the whole list — given either,
  the handles do not appear rather than hand back part of an order. The
  section owns the save: Channels reorders the query's rows first so the
  drop holds, refetches if the call fails, and chains one save after the
  next, since two overlapping reorders can commit in either order.
- A row that owns a list (an account's tokens) opens it in a full-width
  row underneath: pass `detail`, and rows that can open get a chevron.
  The list inside is a `table.dt-sub`, so its columns line up from one
  parent to the next. One level deep, never nested twice. A section
  that opens rows itself (Test opens the delivery log) passes
  `expanded` and `onExpandedChange` and owns that state.
- On or off is a `StateCell`: a dot, the word, and the reason beside it.
  Identifiers (URLs, key hints) take `.dt-truncate`; prose wraps.
- A plain yes or no about a row (Channels' Announcements only) is a tick
  (`.dt-yes`) or a dash, both named for a screen reader. The column says
  what is true; the row's menu is what changes it.
- Dead rows (deactivated bots, deleted accounts) hide behind a counted
  switch in the toolbar: pass `hidden`. A search still finds them.
- A failed action is reported on its row through `rowError`.
- An inactive row dims its cells but not its actions.

## Layout on small screens

**The app is one DOM at every size.** Above 768px it is the three-column
desktop layout: a 68px space rail, a 232px channel sidebar, and the channel
view. At phone widths — or in any window under 480px tall, which is a phone
on its side — the rail and sidebar are fixed-positioned off-canvas and
slide in together as a drawer over the content.

Nothing is re-parented. The only state is `drawerOpen`, toggled by the
`MenuButton` every page header carries (hidden by CSS on wide screens) and
rendered as `.app-shell.drawer-open`.

Following a link inside the drawer closes it (`closeDrawerOnLink`, an
`onClickCapture` on the sidebar and the rail's footer); tapping a space
pill does *not*, so the new space's channel list is there to pick from. The
scrim and Escape close it too.

Two consequences of "same DOM, transformed" that have to be respected:

- Anything `position: fixed` rendered *inside* the sidebar — the About
  and New channel modals are — is contained by the sidebar's transform while the drawer is
  closed or moving. So **a drawer must not be closed programmatically while
  such an overlay is open.**
- Message rows carry `tabIndex={-1}` so a tap focuses them and the
  hover-only toolbar appears via `:focus-within`. Touch has no hover, and a
  toolbar that only exists on hover is a toolbar that does not exist on a
  phone.

Inputs, the message editor included, are 16px below the breakpoint
because iOS Safari zooms into anything smaller. Everything else in
`styles/mobile.css` is spacing, in one media query, so there is one place
to look for what changes below 768px.

## The message list

`routes/Channel/MessageList/` draws a view of the channel log
([State](#state-one-source-of-truth)): the channel's, or with a
`threadRoot` that thread's, in the side panel. It is virtualised with
`@tanstack/react-virtual`: only the rows near the viewport are in the DOM,
each positioned at its measured offset inside `.message-list-body`, which
is as tall as the whole view. `.message-list` stays an ordinary
top-to-bottom scroll container that starts at the bottom. Below, "the
window" is what the view's range holds.

- **One item per row** (`MessageList/items.ts`): the head (the window's
  older edge — skeleton rows while more lies older, the beginning marker
  with the first-run card, or a thread's root above its reply count), a
  day line, the "New messages" line (one divider with a day line it falls
  on, or with the reply count when it is above a thread's first reply:
  "120 replies · New messages"), each message, a poll, a delivered reminder
  and any other system message as items of their own kinds
  (`MessageList/PollRow/`, `MessageList/ReminderRow.tsx` and
  `MessageList/SystemRow.tsx`, below), and the foot (the newer edge).
  A message, poll or delivered reminder by someone the reader blocked is
  a `blocked` item instead, a one-line placeholder
  (`MessageList/BlockedRow.tsx`) with the message's element id, so a
  jump still lands on it, and a key of its own, so the row that replaces
  it is measured as a new one; Show makes it its own kind again, marked
  and never continued, and Hide puts it back, the swapped row taking the
  focus. The opened ids are held by the list
  (`useBlockedRows`), not the row, which unmounts when it leaves the
  window, and are forgotten with the list
  ([permissions.md](permissions.md#blocks)).
  Dividers are rows beside the messages, never wrappers round them
  (`.new-divider + *` is still the message it introduces). The head and
  foot carry the list's top and bottom padding, so the body's height is
  the rows' alone (in a channel the list runs on 12px behind the composer's
  box, so rows scroll away behind it; the typing line sits under the
  composer, clear of the rows; the foot's padding grows by the same 12px
  and a scrolled-to row stops short of it: `styles/history.css`,
  `UNDER_COMPOSER`), and a divider's spacing is padding in this list
  (`styles/virtual-list.css`), since a row's measured height is its border
  box. Rows are keyed by message id, so a page prepended keeps every
  measured height; a row that grows later (an image arriving, a link
  preview) is re-measured by the virtualiser's `ResizeObserver`. An image
  attachment whose size the server measured holds its box before it
  loads, so only one of unknown size grows its row. The row
  being edited stays mounted wherever the view is — a `rangeExtractor`
  adds its index (the head's, when a thread's root is edited there) to the
  virtualiser's range, since the editor holds the draft — and starting an
  edit brings the row on screen.
- **The view does not move when the window changes at an edge.** Before
  a page is asked for, the list notes where the edge's message sits on
  screen; once the window has changed (a page prepended or appended, the
  far end pruned) a layout effect puts it back there from the row's
  measured offset in the new window, before anything is painted. The
  anchor is noted only for a page that will be asked for, says which edge
  it is for, and is consumed only when that edge's message changes
  (`anchorMoved`): a change elsewhere while the page is out — someone
  posting, editing or deleting — leaves it pending, with its top
  refreshed from the row on screen. It is dropped if the page brings
  nothing, or an arrival later would restore a stale position. While an
  anchor is pending the list asks for no page: a row measured as the page
  mounts can run the edge check before the layout effect has put the
  view back, and it would read the edges from the position about to be
  replaced (seen on CI, where a row's height differs from its estimate).
  (The virtualiser's own `anchorTo: "end"` is not used: it anchors on
  whatever row is at the top of the view, which at `scrollTop` 0 is the
  head, so a prepend would leave the view at the top showing the new
  rows.) A row re-measured later (an image arriving) keeps the view in
  place when it is above it, and at the bottom when the view is there
  (`shouldAdjustScrollPositionOnItemSizeChange`); a row's first
  measurement keeps the virtualiser's rule, since the rows a landing is
  settling over must not each move the view. The virtualiser records no
  height for a row measured at exactly its estimate (a one-line message
  that runs on), so the list records it (`measureRow`): otherwise that
  row's growth would count as its first measurement.
- **Landing is by index.** `scrollToIndex` centres a jumped-to row
  (`landOn`, a reply quote, a deep link) and `scrollToEnd` lands at the
  bottom; the virtualiser keeps retargeting as rows around the target are
  measured. A jump to a row the window holds but the DOM doesn't scrolls
  to it, and the row flashes once it renders; only a row outside the
  window asks the server (`jumpTo` in `api/channelLog.ts`). In a
  thread, a jump to the root lands on the head when the head shows it.
  A deep link is the same jump: the view is not opened on its newest page
  for it (`useOpenView`), so the page around the message is the first
  the reader sees; a message that isn't there opens the newest page.
  The same goes for a thread already open and opened again on one of its
  replies: the view of the opening it replaces has closed, so the page
  around the reply is asked for even when that view held it.
  Without a link, the first page a list draws, a channel's or a thread's,
  lands on its "New messages" line, or at the bottom when it has none.
  A voice room's chat shown again is a new opening. A list mounted later in
  the same one (that chat moving between the side panel and the page as the
  window is resized) lands at the bottom, or on the line again when the
  window stops short of the newest message (`landsOnNewLine` in
  `MessageList/edges.ts`).
- **Edge loading is by the rows on screen** (`MessageList/edges.ts`): on
  each of the virtualiser's changes, the rows at the list's own
  `scrollTop` and its bottom edge are looked up, and when they come within
  `EDGE_LEAD` rows of the window's first or last item, `loadOlder` or
  `loadNewer` runs. The element's position is read rather than the
  virtualiser's range because a row measured as it mounts reports before
  a landing scroll, from wherever the view was. It is armed by the first
  landing (a list renders at its top before it lands at the bottom) and
  paused while a replaced window has yet to land. The same check, and
  the pill's reading of the bottom, run once right after a landing's
  scroll command, from the position it set: a landing that leaves
  `scrollTop` where it was — a reader with the whole newest page unread
  lands on the "New messages" line, the window's first row, at the top
  the list rendered at — raises no scroll event, the rows were measured
  before it, and no scroll up from the top raises one either, so nothing
  else would ask for the older page or offer the pill.
- **Following:** arrivals (messages past the newest one drawn, in a window
  that was live already: one by an event, or a batch by a reconnect's
  catch-up, `arrivedSince`) take the view to the bottom only when it is
  within `NEAR_BOTTOM` of it or one is the reader's own; a batch taller
  than the screen shows its end. Otherwise they count on the "Jump to
  latest" pill and stay unread until the list gets to the bottom ([When a channel is read](#the-channel-log-store)).
- **What the window holds is on the list element:** `data-rows` and
  `data-oldest`. A browser spec reads those rather than counting
  `.message` elements, which are only the rows near the viewport.
  `data-rows` counts system messages too.
- **System messages** ([messaging.md](messaging.md#system-messages)) are
  `.system-row`, not `.message`: the glyph in the avatar column, the
  sentence `core/systemMessages.ts` words (names in full ink, each a
  button that opens the user card, through the same live-name overlay
  as an author, `useAuthorShown`), and the time after it
  (`styles/system-messages.css`). No avatar, reactions, thread or
  toolbar, except Delete for someone with `messages.moderate`, with
  its own confirm (`removeSystem` in `MessageList/useRowHandlers.ts`).
  A pin row's View, after its excerpt, is the list's own `jumpTo`
  (passed as `onJumpTo`, as a quote's is), which loads the page around
  a message the list does not hold; deleting the message removes the
  row.
  A long list's "N others" is a button (`aria-expanded="false"`) that
  unfolds the row in place to every name, each with the same overlay and
  card as the names already shown, and "Show fewer"
  (`aria-expanded="true"`) after them folds it again; focus moves to
  whichever control takes the place of the one used. The virtual list
  observes each row's size, so the row is measured again as it grows or
  shrinks. The list holds which rows are unfolded, by message id, so a
  row that leaves the DOM comes back as it was and the height the list
  remembered for it still holds.
  A jump to one (`indexOfMessage`) lands on it as on a message. The
  list leaves out quiet rows of a kind it does not know before grouping,
  and an arrival that is quiet does not count on the pill. A poll's
  closing row reads "closed the poll:", the question and the outcome
  from its own snapshot ("Winner: A, 3 votes", "Tied: A and B, 3 votes
  each", "Nobody voted"), with View to the poll while it is there; its
  wording is `systemLine`'s, shared with mobile. A delivered reminder
  has a row of its own (Reminders, below), and so does an event's card
  (Events, below), and so do the lines about one.
- **Polls** ([messaging.md](messaging.md#polls)) are a system message on
  the wire but a card on screen: `pollOf` in `core/polls.ts` picks them
  out before `isSystemRow` would, and `MessageList/PollRow/` draws one
  as a `.message` (avatar, name, time, hover toolbar) whose body is the
  card (`styles/polls.css`, and `poll-popovers.css` for what opens from it). A poll always heads its own group, and the
  list follows the reader's own as it follows their message
  (`newestMine`, `isOwnPost` in `items.ts`, which counts their closing
  row too). Everything that is not drawing is in `core/polls.ts`,
  shared with mobile: the reader's selection and the selection a press
  sends (one choice: the pressed option, or nothing when it is already
  theirs; several: that one added or removed), each option's count and
  bar (its votes over the people who voted, so several choices' bars add
  up past the whole), the winner rule, the "You, Jun and 12 others"
  naming, and who may close, delete and pin. A press is not applied
  ahead of the server: the option shows it is pending, and
  `pressPollOption` in `api/polls.ts` holds the answer (`holdRow`, by
  seq), since a vote that changed nothing has no event to settle it; a
  refusal, or no answer within 15 seconds, is a notice. The pending vote is kept there by poll, not in
  the card, so a card the list drew again while it was out still shows
  it and takes no second press. While open, options are buttons with
  `role="radio"` or `role="checkbox"` and `aria-checked`, each a tab
  stop, named with their count and "your vote"; not native inputs,
  whose arrow keys would send a vote at every step. "N others" opens
  everyone who chose that option, anchored as a user card is. The
  toolbar has Copy link, Pin (whoever pins here), Report (as a message's)
  and Delete (the author,
  or `messages.moderate` in a space), and no reaction, reply, thread or
  edit; Close poll is in the card's foot, with its question in a
  popover under it. A vote's `message_updated` does not refetch a
  linked message's copy (`api/ws.ts`), the deleter's own delete takes
  the closing row with the poll (`withQuotesBlanked`), and where a
  message is shown in brief (a pin, a search result, a linked message's
  card) a poll is its preview line (`components/PollPreview.tsx`), not
  Markdown.

  The composer is one box (`.composer-input`): the formatting row when
  it is shown, the words, and along the bottom a row of buttons
  (`routes/Channel/ComposerActions.tsx`). That row holds a plus whose
  menu lists the commands offered here (`commandsOffered` in
  `core/commands.ts`), each with its icon, its words and what to type
  for it; the paperclip; after a divider, Aa, which opens and shuts the
  formatting row, and an @ that types an "@" at the caret (`atReplace`,
  shared with mobile) so the mention list opens, and a smiling face
  (Emoji) that opens the emoji picker; then, after a second
  divider, the microphone, the camera and the screen, which record clips
  ([messaging.md](messaging.md#recording-a-voice-clip)). The formatting
  row starts shut and slides open over the words; whether it is shown is
  a choice about the device (`api/composerFormatting.ts`, in localStorage), the same for
  every composer, and shut it is `inert`. The formatting keys work
  either way. A thread's composer is offered no command, so it has no
  plus.

  A poll is made from Create a poll in the plus's menu, shown wherever
  the composer is (so not where posting is closed, and a blocked
  conversation hears the server's refusal) and never in a thread's
  composer, since a thread takes no poll, or by typing
  `/poll` with the question after it, which opens the form with the
  question filled and the first option focused
  ([messaging.md](messaging.md#slash-commands)). It opens
  `routes/Channel/PollForm/` in the `Modal`, rendered beside the
  composer's form rather than inside it: the question, "People can
  choose" (one option or several) directly under it, then two to ten
  option fields (`styles/poll-form.css`). The form's state and rules
  are `core/pollForm.ts`, shared with mobile: the limits counted in code
  points after trimming as Go trims, the characters the server refuses,
  duplicates ignoring case, invisible format characters and
  normalisation, when Post is on, the words for each problem and the
  request; a lone surrogate is read as the U+FFFD the server will see.
  The case folding is not Go's: the form calls the dotless ı the same
  as i where the server does not, and lets through a few pairs the
  server refuses as the same (a Greek letter with iota subscript
  against its title case, U+FB05 against U+FB06), whose refusal is then
  said in the form. A problem is said under its field as it is typed.
  In an option, Enter goes to the next field and from a filled last one
  adds another, a fresh Backspace in an empty one removes it, and
  Alt+Up/Down moves it; Cmd or Ctrl with Enter posts; none of these acts
  on a key that belongs to an input method's composition. Tab goes round
  the dialog, not out to the page. The form is bound to the channel it
  was opened in and closes, discarded, when the composer moves to
  another. `createPoll` in `api/polls.ts` resolves once `CreatePoll` has
  answered and holds the answer as a send's is; from history it moves
  the view to the newest page, and a failure there is a notice, never a
  failed post. While the request is out Post reads "Posting…" and the
  fields are read-only: `CreatePoll` has no idempotency key, so a
  second post is refused at once. A refusal is said above the actions
  in the server's words (or "Try again" for anything that may pass on a
  second try) and leaves everything as typed; one that arrives after
  the form was closed is a notice. There is no discard confirmation:
  Cancel, Escape and the scrim close it. Closed without posting, a form
  opened from the plus's menu returns focus to the plus, and one
  opened by `/poll` (picked from the command list or sent) returns it to
  the composer's words. A posted poll returns focus to the composer's
  words however the form was opened. The menu and posting leave the
  words as they were; `/poll` takes its own words out. Nothing takes
  focus when the form closes because the composer moved to another
  channel.

  A time poll ("Find a time") is made from Find a time in the plus's
  menu, under Create a poll and shown where it is, or by typing
  `/when` with the question after it. It opens
  `routes/Channel/PollForm/TimePollForm.tsx`, the poll form's sibling
  with the same frame, keys, pending and refusal handling (`refusal.ts`
  is shared): the question, "People can choose" starting on several
  times, then two to ten times (`TimeFields.tsx`), each a
  `DateTimeField` bounded by day from today to a year ahead, with a
  remove button, Add time (which focuses the new row), and a line naming
  the reader's zone (`zoneLabel`: the place and the offset the picked
  times are at, the place alone when they sit either side of a clock
  change, today's offset while none is picked; a row's panel says the
  offset at that row's own time). Rows stay in the order added; the
  server sorts them. The rules are `core/timePollForm.ts`, shared with
  mobile: each time held as the picker's local reading, an empty row
  dropped, a repeated minute, a time not after now and one past a year
  ahead each said under its row by this device's clock (worked out
  again every 15 seconds and at Post; shown at once, said to a screen
reader politely and only once that row's panel has closed), and the
request turning each
  reading into an instant by the device's zone rules and sending `times`
  alone. Cmd or Ctrl with Enter posts, except while a time's panel is
open, where it only settles the panel. The server's own refusal is said
above the actions. On the
  card (`styles/time-polls.css` for what it adds) a time poll has a
  calendar for its glyph, draws each option as `slotLabel` in the
  reader's zone and locale ("Thu, Dec 3, 7:00 PM", the year when it is
  not this year) wherever the text would be (the option, its name for a
  screen reader, the voters list, the announcement after a vote), and
  says "Your time zone: New York (GMT−5)" on the line under the
  question, the offset being the one the poll's times are at in the
  reader's zone, and left out when they are not all at the same one. A time that has gone by while the poll is open is dimmed and
  badged Passed and still takes votes; that is worked out as the card
  draws, with no timer, so it shows at the next redraw.
- **Events** ([messaging.md](messaging.md#events)). An event's card is a
  system message on the wire and a card on screen, as a poll is:
  `isEventCard` in `core/scheduledEvents.ts` picks it out, `items.ts`
  gives it an item of its own (`event`), and `MessageList/EventRow/`
  draws it as a `.message` whose body is the card (`styles/events.css`):
  a calendar with a tick, the title and a badge (Event, Happening now,
  Ended, Cancelled, struck through when cancelled); the time in the
  reader's zone ("Fri, Dec 11, 8:00 PM – 10:30 PM", the end's day too
  when it is another); the place; the details as plain text; up to four
  faces and who is going ("You and 3 others are going · 1 can’t");
  then, while it is live, Join the room (`joinVoice` and the room's
  page, as the sidebar does) or Open link, and Going and Can't go while
  it still takes answers. A voice room is named from the reader's
  channel list; one they cannot see, or any room while voice is off
  here, is "A private room" with no Join. An in-person place is plain
  text with a copy button; a link is shown without its scheme and opens
  in a new tab as a message's link does. Everything that is not drawing
  is in `core/scheduledEvents.ts`, shared with mobile: the live window
  (start to end, or an hour with no end), the state, the badge, the
  reader's answer and the one a press sends (a second press of the
  same answer clears it), the time line and the going line. The state
  is worked out against `useMinuteClock`, so a card turns Happening now
  on the minute with nothing from the server. An answer is not applied
  ahead of the server: `pressEventAnswer` in `api/scheduledEvents.ts`
  marks the pressed button pending, holds the answer (`holdRow`) and
  says a refusal in a notice, as a vote does, and an answer's
  `message_updated` does not refetch a linked copy (`api/ws.ts`,
  `isAnswerOnly`: the card's revision is unchanged from the one held; an
  edit or a cancel raises it and is refetched). The
  card always heads its own group, the reader's own is followed as a
  send is (`isOwnPost`, which counts the change line too), a blocked
  person's card is a placeholder (`isByBlocked`). Where a message is
  shown in brief (a pin, a search result, a linked message's card, the
  report form) it is "Event:" and the title with the calendar
  (`components/EventPreview.tsx`).

  The lines about an event, its start (kind 11) and a change or a
  cancel (kind 12), are an item of their own (`eventLine`) drawn by
  `MessageList/EventLineRow.tsx` (`.event-note-*`) at a delivered reminder's size, with
  the reminder row's metrics (`styles/event-lines.css`): a calendar with
  a tick in the accent in the avatar column, "Event starting", or
  "Event changed" or "Event cancelled" by whoever did it (their card on
  a click), and the time on the head line; under it at a message's size
  the title in bold and then where it is ("in **Lounge**" for a room
  the reader can see, the address, or the link as the card shows it), or
  what it is now ("is now Sat Dec 12 at 8:00 PM to 10:00 PM"), or for a
  cancel the title alone; then View event, the in-list jump to the card
  while there is one. The words are `core/eventLines.ts`, shared with
  mobile. A start line in a voice room the reader can join has
  "Join {room}" before View event, doing what the card's Join does,
  only while the event is happening (`startLineLive`, against the minute
  clock): the card decides when the view holds it; otherwise the start
  and end the line itself carries (an hour with no end), as every change
  line posted after it in the view leaves them, oldest first: a cancel
  or a new place ends it, the last new time is the window. A line from
  before those times were recorded, or whose card is gone, has none. A
  jump to an old range that holds neither the card nor a later cancel
  or move can show a Join that is no longer true; it opens only a room
  the reader can already see, so it is left as it is. A link or in-person event has no
  button on the line. These rows take no reaction, reply, edit or quote;
  a moderator's Delete is a system row's. A pin, a search result, a
  linked card and Activity keep the one-line wording ("Event starting:
  Movie night").

  The card's toolbar (`EventRow/EventActions.tsx`) follows
  `eventPermissions` in `core/scheduledEvents.ts` (shared with mobile):
  its creator, while it is upcoming or live, has an Edit event button and a ⋮ menu (`DotsMenu`)
  of Edit event, Copy link and Cancel event, with no Delete (the server
  refuses it; cancelling tells the people going); once it has ended or
  been cancelled, Delete event. Whoever moderates (`messages.moderate`)
  has Copy link, Cancel event while it is open, and Delete event always.
  Whoever may report a message (`canReportMessage`) has Report message,
  which opens the report form. Pin sits beside for whoever pins; with
  nothing but Copy link to offer, that is its own button. Cancel and
  Delete each ask first (`useRowHandlers`); the delete confirmation says
  nobody is told. A cancel holds the card that comes back, and the card
  draws struck through, badged Cancelled, "Cancelled by … · when", with
  no answers. Edit event opens `EventForm/EditEvent.tsx`, the same form
  headed "Edit event" with Save, holding the event as it stands
  (`eventFormOf`) and judged by `checkEventEdit`: a start left as it was
  is not judged again, and once the event has started the start's
  picker is locked with a line saying why. It sends the whole event
  (`updateEvent`), and a save that changes nothing just closes. A
  refusal that names a field lands on it, as at create. Taking the end
  away from a live event that an hour from its start would already be
  over is said under "Add an end time", which takes focus. An event
  whose voice room was deleted opens with no room chosen and "No place
  set" first in the room list; kept so, the edit sends no place and the
  event stays placeless rather than moving to a room nobody picked.

  Add to calendar (`EventRow/AddToCalendar.tsx`), at the end of the
  card's actions while it is upcoming or live, opens a menu fixed to the
  window: Google Calendar and Outlook are links that open a prefilled
  new event in a new tab, and Download file saves an `.ics` made in the
  browser. All three come from `core/eventCalendar.ts`, shared core: a
  voice room is placed by the channel's share link (`shareUrl` of
  `channelPath`), with "In the … voice room" atop the description; a
  room the reader cannot see is left out. The file's UID is the card's
  id and its SEQUENCE the event's `revision`, so a later download
  replaces an earlier one.

  An event is made from Create an event in the plus's menu or by typing
  `/event` with the title after it, only in a space's text channel:
  `CommandPlace.spaceTextChannel` is set by the channel page alone, so
  a conversation, a voice room's chat and a thread are offered none.
  `EventForm/NewEvent.tsx` opens `components/EventForm/` in the
  `Modal`: Title (with its count), Starts (a `DateTimeField` from today
  to a year ahead), "Add an end time" (an Ends field from the start's
  day to seven days on, with a button that takes it away), Where (Voice
  room, In person or Link, a `.segmented` control) with the one field
  for that kind, Details, and a line on who will see it (the space for
  a public channel, the channel's members for a private one). The voice
  rooms offered are `eventRooms` in `core/eventForm.ts`: public rooms
  for a public channel, any the reader sees for a private one; the
  first is chosen, and with none the form starts on In person. The
  rules are `core/eventForm.ts`, shared with mobile, judged by this
  device's clock every 15 seconds and at Create: a title of 1 to 80
  characters on one line, a start after now and within a year, an end
  after the start and at most seven days after it, an address of up to
  120, a link that starts `http://` or `https://` and names a host, up
  to 500, and details up to 500. A problem that is a slip (too long, a
  control character, a time gone by) is said as it happens; an empty
  field or a link that is not one yet is said once the field is left
  or Create is pressed, and Create checks everything first, says each
  problem under its field and focuses the first, sending nothing. A
  refusal from the server that names a field (`eventFieldOf`) is said
  under that field; any other above the actions. The frame, the keys,
  the pending state and the closing are the poll form's. The form takes
  its values, its words, its check and its submit as props, so editing
  reuses it.

  A space's events are listed on its Events page, `/s/$spaceId/events`
  (`routes/Events/`, `styles/events-page.css`), a child of the space
  route as search is, so the sidebar stays: a channel header ("Events",
  then "What's coming up in" and the space's name), then the cards
  `ListEvents` returns, in three groups, Happening now, This week (a
  start within the next seven days) and Later. The groups are
  `eventGroups` in `core/eventList.ts`, shared with mobile, against
  `useMinuteClock`, so an event moves to Happening now and drops off
  when it ends with the page left open; there is no month grid and no
  past event. A row is a link to the card in its channel (`?m=`, as a
  search result is): a date tile (the start's weekday and day), the
  title, the time in the reader's zone (only the times this week,
  "Started … · ends …" while live, the day too for Later), the place
  as words (a voice room by name or "A private room", as the card
  says; an address; a link without its scheme), the channel
  (`ChannelName`, a lock for a private one), how many are going and the
  reader's own answer. Every action is on the card, Join included,
  with one exception: while the event takes answers, its creator's row
  has Edit event (a pencil, `eventPermissions(...).edit`), a button
  beside the row's link, since a button cannot sit inside one. It opens
  the card's own form, `components/EventForm/EditEvent.tsx` (moved out
  of the channel route so both use it), from the page, so it needs no
  card on screen; on close the page asks for the list again rather
  than wait for the card's update. Nor has the page a way to make an
  event: it ends with "You see events from public channels and from
  private channels you belong to. To add one, type /event in a
  channel.", and with none it says there are no upcoming events above
  the same line.
  The one query is `useEvents` in `api/scheduledEvents.ts`
  (`["events", spaceId]`), which the sidebar's Events button reads too.
  The realtime client drops it (`invalidateEvents`) when a card
  arrives (`message_created`) or changes (`message_updated`: an
  answer, an edit, a cancel), when any message of the space is deleted
  (the tombstone does not say it was a card), and when a channel enters
  or leaves the reader's list (`channel_created`, `channel_deleted`:
  a deleted channel, or a private one joined or left), so the list is
  fetched again rather than patched. The Events button
  (`components/SpaceActions.tsx`) sits before Reports for everyone in
  the space; it is a link, marked `.active` while the page is open,
  and its tooltip adds "{n} coming up" while there are any. While the
  reader is Going to an event happening now (`liveGoingCards` in
  `core/eventList.ts`, shared with mobile, on the minute clock) it
  carries the Reports button's count badge with how many, its name
  says so ("…, 1 happening now that you're going to"), and the tooltip
  adds a line: the event's title ("Happening now: Movie night"), or
  "2 happening now" for several. It comes when the event starts and
  goes when it ends or the answer changes, with no reload. Deleting a
  text channel says in both of its confirmations that its upcoming
  events are removed too (`deleteChannelBody` in `api/channels.ts`).
- **Reminders** ([messaging.md](messaging.md#reminders)). A delivered
  reminder is a system row with a look of its own, so it is seen:
  `MessageList/ReminderRow.tsx` (`.system-row.reminder-row`, in
  `styles/reminders.css`), picked out by `isReminderRow` in
  `core/reminders.ts` before `isSystemRow` would. A bare bell in the
  accent sits in the avatar column (`MessageList/ReminderBell.tsx`). One
  that is new to the reader, past the read marker as it was when the
  channel opened (`newAfterId`, so an arrival and the reader's own
  reminder both count), rings when it is first on screen: three times, six
  seconds apart, then never again until the page is reloaded, and not at
  all under reduced motion. The head line is "Reminder from"
  and the name (the user card's button, through the live-name overlay)
  and the time; the text is under it at message size in full ink, as
  plain text exactly as typed: no Markdown, and a URL is not made a
  link, as a poll's question is not. Its mention tokens, which the
  server has checked, are the one thing drawn: `MessageBody` with
  `plain` (`parseTokens` in `core/markdown`) gives them a message's
  pills, cards and highlight of the reader's own, and `@channel` /
  `@here` their look when the row's flags say so. It never groups with
  the rows round it and is a jump's target as a message is
  (`indexOfMessage`). The one action is Delete, for the person who set
  it and, in a space, `messages.moderate`; in a conversation the person
  who set it alone (`mayDeleteReminder`, shared with mobile), with its
  own confirm (`removeReminder` in `useRowHandlers.ts`). Where a
  message is shown in brief (a search result, a linked message's card)
  it is a bell and "Reminder: " and the text, each mention as its
  `@handle` or `#name` in plain words (`reminderPreview`,
  `components/ReminderPreview.tsx`); it can't be pinned, so a pin
  never shows one.

  One is set from Set a reminder here in the composer's plus menu or by
  typing `/remind` with the text after it
  ([messaging.md](messaging.md#slash-commands)), which opens
  `routes/Channel/ReminderForm/` in the `Modal`, beside the composer's
  form as the poll's is, bound to the channel it was opened in and
  closed when the composer moves. Its rules are
  `core/reminderForm.ts`, shared with mobile: the text under a poll
  question's rules (200 characters, each mention token counted as the
  `@handle` or `#name` it shows, `reminderTextLength`; an opening text
  is cut there without cutting a token), the four presets (in 20 minutes,
  in 1 hour, in 3 hours, tomorrow at 9:00 local), the picked time, the
  checks and their words, the request, and the server's refusals put
  on the field they are about. The request names a preset, or sends the
  picked value as the field holds it (`2026-12-02T09:00`, no offset),
  with the device's IANA zone always (`deviceTimeZone`, which sends
  none for a name the server would not know, such as `Etc/Unknown` or
  `+05:30`); it never carries an instant, and the server works the instant out from its own
  clock ([messaging.md](messaging.md#reminders)). A runtime that names
  no zone sends none: the three waits still work, and the server's
  refusal of "tomorrow at 9:00" or a picked time is said under When.
  When is a radio group of the presets, each with the time it lands on
  by this device's clock ("Today at 4:30 PM", worked out again every 15
  seconds while the form is open), a guide only, and "Pick a date and
  time", which shows the kit's `DateTimeField`
  ([design-system.md](design-system.md#fields)) in
  place of the browser's own date-and-time field, which no theme can
  reach, with the hint or the problem under it in words and tied to it.
  It holds the same value the native field did. Its `min` and `max`
  are a day wider than a minute to a year ahead, so a device clock a
  few hours off never stops a time the server would take; the picker
  applies them by day, so yesterday can be chosen and the form's own
  check says that it has passed. The text is one plain input
  (`ReminderForm/ReminderText.tsx`) with the composer's own
  `MentionPicker` under it, fed the composer's candidates for that
  channel or conversation: typing `@` or `#` opens it (a caret move
  only follows or shuts an open one, and not in code or a spoiler still
  open, read with escapes and code taken into account, `insideCodeOrSpoiler` in `core/reminderText.ts`, shared with mobile), the arrows move in it, Enter or Tab picks, Shift+Tab leaves
  the field as it would with no list, and Escape shuts it without
  closing the dialog. The input is a combobox to a screen reader
  (`aria-expanded`, and `aria-activedescendant` naming the highlighted
  row by `MentionPicker`'s `listId`, which makes the list a listbox of
  options). `/remind` hands the form the composer's mentions as their
  tokens (`parseCommand`, [messaging.md](messaging.md#slash-commands)),
  and the form opens with each as its `@handle`, kept as picked, with a
  space put between it and a word or another mention right against it,
  so it reads back as the same handle (`openingForm` in
  `core/reminderText.ts`, shared with mobile). A pick writes the `@handle` or
  `#name` and a space (none when one follows already), never a token,
  and is remembered, the latest pick of a handle being the one sent; mentions the composer handed over with `/remind` are
  shown the same way and remembered too. On Set the text goes through
  `withTypedMentions` with those picks, so each picked handle, and any
  handle typed in full that one person, group or channel has, goes as
  its token, as the composer would send it. Nothing in the field tells
  a mention from words: the row it posts shows which were kept.
  Nothing is chosen at first, and Set
  reminder is on with text and
  a preset or a real picked date and time. A picked time this device's
  clock reads as gone by, under a minute or over a year away is a
  caution in place of the hint and is still sent, since the server's
  clock decides; the server's refusal, if any, is said under When. Tab goes round the
  dialog; Enter in the text sets it. A refusal is said on the field it
  is about (every refusal of a time on When), or above the actions; one
  that comes after the form was closed is a notice. Each opening of a
  form has its own id, and an
  answer closes only the form that sent it, never one opened since.

  Setting one posts nothing. The composer shows a transient notice
  (below) with the time as the server stored it, rounded down to the
  minute ("Reminder set for today at 4:30 PM", `futureTime` in
  `core/dates.ts`), and Undo, an icon button named "Undo", which calls
  `DeleteReminder`: then it reads "Reminder removed" for three seconds;
  if the reminder was posted meanwhile (`NotFound` on the first try),
  "That reminder has already been posted"; if Undo fails, "Couldn't
  remove the reminder" with Undo still there, and it keeps saying that,
  with Undo busy, while a retry is out. `NotFound` after a failed try
  reads "That reminder is no longer waiting", since the failed try may
  have taken it back itself. The notice is the composer's and belongs
  to the channel it was set in: moving to another channel or
  conversation takes it away, and with it the way back to that
  reminder. A reminder whose answer arrives after the form was
  cancelled still gets its notice; one whose answer arrives after a
  move gets it in the composer now on screen, naming where it posts
  ("Reminder set in #general for …", or "in your conversation with
  …"), with an Undo that takes back that reminder; and one whose
  answer arrives when no composer is on screen (the conversation list,
  search, a channel the person can't post in) is a notice dialog naming
  the place, with no Undo. A reminder is never set without a word.
- **Reporting a message** (`routes/Channel/ReportMessageModal.tsx`,
  `styles/reports.css`). Report, a flag in the toolbar, is on a message
  or a poll in a space's channel or thread that is not the reader's own,
  and never in a conversation, on a placeholder or on another system row:
  `canReportMessage` in `core/permissions.ts`, the server's rule, shared
  with the phone. The dialog, a `<Modal small>` rendered on the body,
  quotes the message, takes one of five reasons (`core/reports.ts`;
  Send report is off until one is picked) and an optional note of up to
  500 characters, and always says that the space's admins will see the
  message and who reported it, and that the author is not told. A
  refusal (the hourly limit, a message deleted meanwhile) is a line
  above the actions. Sent, the same whether or not the message had been
  reported before, the form gives way to a second dialog in its place
  (`components/ReportSentModal.tsx`, its own `<Modal>` so focus lands in it and
  the form cannot be reached or sent again): "Report sent", that the
  admins will look at it and the author is not told. Below the note the
  form has an "Also block {name}" checkbox (`ReportAlsoBlock`): a quiet
  dashed row with the block icon; ticked, it turns danger-coloured, says
  what a block does (`core/reports.ts`'s words) inside the row, and the
  send button becomes the danger variant reading "Send report and
  block" (`sendReportLabel`). It is off by default and not rendered for an
  author blocked already, a deleted account or a row with no author
  (`reportOffersBlock`). Send report sends the report first; only once
  it is in, and only if the box is ticked, does it block (`blockQuietly`,
  the same `setBlocked` a profile's Block uses), with the button reading
  "Sending…" throughout. The confirmation then adds "{name} is blocked."
  or "Couldn't block {name}." with the server's reason, and the report
  still counts as sent; if the report itself fails nothing is blocked and
  the form stays as filled in, tick included. A report answered after its
  dialog was closed gets a notice, with the same block line when it
  applies. The block turns the reported row into a placeholder, so the
  Report button the focus would go back to is gone: the row itself takes
  it.
- **Reporting a person** (`components/UserReportModal.tsx`,
  `UserReportHost.tsx`, `stores/userReport.ts`, `core/userReports.ts`).
  Report is a plain (not danger) item in the shared ⋮ menu of the
  profile page and the user card (`hooks/useUserActions.ts`), directly
  above Block, offered by `canReportUser` (not oneself, a bot or a
  deleted account; the server's rule, shared with mobile). It opens a
  dialog rendered at the root, so the card can close itself and leave it
  standing: the person, the same five reasons, an optional note and the
  line that the server's admins will see the report and the person is
  not told, and the same "Also block {name}" checkbox (off by default,
  none when blocked already or deleted; `userReportOffersBlock`). Sent,
  it becomes the same "Report sent" step as the message report's
  (`ReportSentModal`, given the audience line), with the block's outcome
  when the box was ticked.
  The hourly limit and a person gone meanwhile have their own words
  (`userReportRefusal`); the admins' queue is in the server admin's
  Reports tab.
- **Reports about people** (`routes/Admin/UserReportsSection/`,
  `styles/reports.css`): Server admin → Reports, after Accounts, for
  those with `instance.users.manage`. The server sends no count, so one
  query for the open list (`api/userReports.ts`, limit 100) serves the
  rail's danger dot on Server admin (one dot: danger wins over the
  outdated-server warn dot, whose words stay in the label), the count
  on the tab (the space Reports tab's `.channel-badge`) and the queue
  itself; `userReportsChanged` refetches everything under
  `["user-reports"]` (`api/ws.ts`). Open cases are cards (the space
  queue's `components/ReportFilings` shared, plus an "Earlier reports" block
  worded from the case's counts in `core/userReportQueue.ts`) to
  Dismiss, or Deactivate account after a confirm; the owner and an
  account already deactivated get no Deactivate, and a refusal (the
  last active admin, or another admin closing it at that moment) is a
  line on the card. Closed cases are a `DataTable`, in the order the
  server sends them: by closing time, newest first; a deactivated person who is still deactivated can be
  reactivated from the opened row through `setUserActive`, the call
  Accounts makes. Every action refetches both report lists and
  `["instance-users"]`.
- **Transient notices** (`components/TransientNotice.tsx`,
  `styles/transient-notice.css`): a line over the bottom of a view that
  goes away on its own, with at most one icon button. It stays while
  focus is in it, or the pointer is on it where the pointer hovers
  (`(hover: hover)`: a tap leaves `:hover` set), asked of the element
  when its time is up rather than followed by events, and while its
  action is out. It never takes focus: it is placed in the tab order
  after the control that comes before it (the composer's words), a
  mouse press on its button leaves focus where it was (in every
  browser, Safari included), Escape inside it dismisses it, and focus
  that came into it by keyboard goes back to the words when the
  control that had it goes, kept by focus events so a channel change
  straight after is covered. The words are read out from a
  visually hidden `role="status"` span that is always in the page and
  holds the words alone; the drawn words are `aria-hidden`, and the
  button's tooltip is outside the live region and is not its
  description (`Tooltip describes={false}`), so "Undo" is said once.
  Above the composer it sits under the composer's lists (`@`, `#`, `:`
  and the command list, `z-index` 2 in `mention-picker.css`), which
  stay whole and usable while a notice is up. The reminder notice is
  the only one so far.

The view is bounded by the log's `LOG_CAP` (2,000 shown rows,
`core/channelLog/types.ts`), which is about memory rather than the DOM:
past it the end away from the reader is pruned, and that end's flag is
set, so paging far back makes the view stop being live until "Jump to
latest".

## The side panel

`components/SidePanel` is the right-hand column any page can open. It
shows one kind of content at a time, and is shared so each feature does
not build its own.

- **Where it is.** `AppShell` renders it after the route, so it sits beside
  space channels, DMs and any later page.
- **Its state belongs to the app, not the URL.** `stores/sidePanel.ts` holds
  the open kind and its params and saves them per tab in `sessionStorage`.
  The panel stays open across channel and space changes until it is closed
  or replaced, and a reload keeps it.
- **A link only opens it.** A kind can claim a search parameter in the
  registry (`components/SidePanel/registry.ts`). When a link carries it, the
  panel opens and the parameter leaves the address bar (`links.ts`). A
  channel opened by a thread's link is not read until the reader turns to
  it ([When a channel is read](#the-channel-log-store)).
- **Content draws itself in `SidePanelFrame`.** The frame has the title,
  a subtitle naming where the content came from, Close, the scrolling
  body and an optional footer. Focus moves to the title when it opens and
  back to whatever opened it when it closes, and Escape closes it while
  focus is inside. `SidePanelUnavailable` is what content shows when it
  can no longer be read.
- **It slides in and out.** On close the container keeps the last panel on
  screen, marked `leaving`, until the frame's exit animation ends (a timer
  stands in if it never reports, and reduced motion skips it). Replacing
  the content does not animate.
- **Its width is the reader's.** The frame's left edge is a drag handle
  (`resize.ts`); arrow keys nudge it. The stylesheet's width is the
  floor, the window width minus room for the page (640px) is the
  ceiling, held live by the stylesheet as the window changes, and the
  choice is kept per browser in `localStorage`. Double-click or Home
  puts it back.
- **On a phone it is a screen of its own.** `mobile.css` makes it full
  screen and swaps Close for Back, one DOM as everywhere else.
  `narrowHistory.ts` adds one history entry while it is open, so the
  device's Back closes it, and going to another page closes it too, as that
  page takes the old one's place, so the channel left is not uncovered on
  the way out. The channel under the panel is not being read
  ([When a channel is read](#the-channel-log-store)). On a wide screen
  history is left alone, and Back never closes the panel.

Adding a kind is a registry entry and its component. The muted channels
list (`components/MutedChannels`) is the simplest. A voice room's chat
(`routes/Channel/VoiceChatPanel.tsx`) is the one a page opens and closes
for itself: on a wide screen, while the room's page is open, joined or
not (`useVoiceChat`, [voice.md](voice.md#the-clients-track-registry)).
It lands on a linked message and draws the "New messages" line as the
page's own timeline would, from what the page worked out
(`useLanding`). The first was a
thread (`routes/Channel/ThreadView.tsx`): its root from the channel's
log when the page beside it holds it, otherwise fetched as a one-message
copy (`useThreadRoot`, always a fresh one, for its read marker) and handed
to the log with `holdThreadRoot`, which takes the reader's half with it
(an event may have brought the held root without one) unless the held
root's marker is further on or its reply count differs, when a read or a
reply landed since the fetch and the server is asked instead, so edits and its summary reach it from then
on; then its replies as a view on the same log, through the same
`MessageList` as the channel, and a `Composer` that replies into it. It
holds the channel's log while open (`useOpenView`), and closing it drops the
thread's view and the rows only that view kept (`closeThread` in
`api/channelLog.ts`); the log itself goes only when the last holder leaves.

The summary under a root carries the reader's own half (`participating`,
`muted`, `unreadCount`, `atYou`, `lastReadMessageId`), which
`ThreadChanged` never does, since every viewer gets the same event.
`api/threads.ts` keeps it through `patchThread`: a new summary keeps the
held half and adds others' replies to the count of a thread the reader is
in, or of any in a one-to-one conversation (`dmIsOneToOne`), unless they
muted it, and a first reply works that out from the held root.
`lastReadMessageId` is the reader's read marker in the thread: a new
summary and a mute leave it alone, a read moves it to where `ThreadRead` or
the `MarkThreadRead` answer says, and a patch never moves it back
(`withThreadOverlay`, which mobile uses too).
`atYou` is only ever
the server's: the client keeps it while the thread counts and clears it
when the reader reads or mutes the thread, and asks the server again
(`ListMessages` around the root) whenever it may have changed. That is:
an `ActivityItemCreated` of kind mention or reply in a thread (the
server wrote the reader an item there), a reply gone while the line shows
unread, which may have been the unread one, so the count too (`asksAtYou`,
`core/threadUnread.ts`), an `ActivityRead` or a
conversation's `ChannelRead` for each red line, a space channel's
`ChannelRead` for red lines with a reply also sent there, an unmute,
and a block, for each red line. A `ThreadRead` of a thread whose line
counts replies asks too, for the count as well, when the marker is short
of the open thread's newest reply or nothing here says whether it is
(`applyThreadRead`). A read also asks about any root with a
request already out, whose answer may turn it red. The answer sets
`atYou` either way, and the count and marker when it counts the replies
held here. Per root one request is out at
a time, a trigger meanwhile asks once more when it lands, triggers
within 250 ms go together, and a thread read or mute while a request is
out, or the log being forgotten, wins over its answer (`recheckAtYou`,
`api/threads.ts`). Plain replies cost no request. The line draws the
kit's `.new-chip`, as Activity's cards do. Mobile carries `atYou` from
each fetch and clears it on a mute or a read that leaves nothing, and
asks only when a read or a deleted reply leaves the line unsure
(`askThreadLine`, `mobile/src/screens/Channel/channelEngine.ts`).
`MessageUpdated` and the `EditMessage` answer carry only the shared half
too, so the log keeps the held half when it merges an edited root (`withViewerHalf`,
`core/channelLog/rows.ts`). The open thread marks itself read as the
channel does ([When a thread is read](#the-channel-log-store)); the server
reads the activity each marker passes, which takes the alerts with it, so neither reads feed items
itself.

A reply also sent to the channel is one message in both timelines: one
row in the log, listed by the channel's view and the thread's
(`showsInChannel`, `core/channelLog/rows.ts`). In the channel it carries a line
naming its thread (`Message.thread_root`) that opens the thread on it;
in the thread it is tagged "Also sent to #channel". The thread's box
offers the choice as a checkbox, cleared after each send.

## Custom emoji

The server's one list ([messaging.md](messaging.md#custom-emoji)) is one
query, `customEmojiQuery` in `api/customEmoji.ts`, under
`["custom-emoji"]`. `ws.ts` fetches it again on `custom_emoji_changed`,
and on the reader's own `member_role_changed` or `member_removed`,
because whether they may add (`may_add`) goes with a space's role and no
event says so; a change of server role closes the socket, and Ready
fetches everything again. Between those it is never stale
(`staleTime: Infinity`), so the many messages, chips and editors that
read it never fetch it on mount or focus. No event says the server's
"Who can add emoji" setting changed, so the emoji picker and the Emoji
window each ask for it once as they open (`useCustomEmojiOnOpen`).

The Emoji window (`components/EmojiWindow/`) is where it is managed: the
add row (the image, the name, Add) at the top for someone who may add,
then a search and the list by name, each row's still image loaded lazily
and laid out only near view (`content-visibility`), so 500 rows scroll
as well as ten. Remove shows where the server's `may_remove` says. The
name field types as a name (lower case, spaces and hyphens as
underscores), an empty one is filled from the picked file's name, and an
image over 1 MB is refused before it is sent, in the server's words;
every other refusal is the server's, on the line under the row. It is
opened from Add emoji at the foot of the emoji picker (shown only when
`may_add`) and from Manage emoji beside "Who can add emoji" in Server
admin's Access card; it opens fetching the list afresh, puts the focus
on the image button even when the list answers after it opened, and
Escape in its search empties the search before it closes the window. It is mounted at
the root before `DialogHost`, so the confirm its Remove raises stands
over it.

### Using custom emoji

Every place that draws one reads the list through `useCustomEmojiSet`
(`api/customEmoji.ts`): the list, by ID (`index`) and as tokens by name,
or no index while it has not loaded, and `failed` once it could not. The
rules over it are `core/customEmoji.ts`, shared with mobile.

- **In messages** `MessageBody` draws a token whose ID the list has as
  `CustomEmojiImage`: an `<img>` with `:name:` as its alt text and
  tooltip, so copying the message gives the name. Its box is sized by
  `emoji.css` before the image loads, the size of the emoji around it
  (`--md-emoji-scale`, and `1em` among large emoji), so the line does not
  grow or move. A token the loaded list does not have reads as `:name:`.
  While the list loads, its place is held empty; if it failed, the name
  shows. Pins, search results, linked messages, report cards, reminders
  and the welcome text all draw through `MessageBody`; activity, reply
  quotes and other one-line previews are plain text, where it is
  `:name:` from the server. A poll's question is shown as typed.
- **Reactions.** `ReactionBar` leaves out a reaction whose token the
  loaded list does not have (`shownReactions`): removing an emoji
  restamps no message ([channel-log.md](channel-log.md#the-contract-as-built)),
  so the list, fetched again on `custom_emoji_changed` and on Ready, is
  what takes it off an open page. While the list loads nothing is hidden.
  The chip shows the image and reads as `:name:` in its label and
  tooltip.
- **The picker** has "This server" between Recent and Common, searched
  by name ahead of the standard set; recents hold a token, and one the
  list no longer has drops out (`shownRecent`). Its custom emoji load in
  order (`components/EmojiPicker/emojiLoader.ts`, two
  `IntersectionObserver`s for the whole picker): a still is given its
  address once it is within a few rows of the scroll view; once every
  emoji on screen has answered, loaded or failed, the animated files of
  those on screen load, `ANIMATIONS_AT_ONCE` (3) at a time so the rest of
  the app keeps its connections. Ones scrolled past do not hold up the
  screen. Each is swapped in only after it has loaded and decoded, so
  the swap shows no gap, and a failed one keeps its still (one pointed
  at goes back to it) and is not asked for again. Scrolling does
  the same for what comes into view; one that has left the screen when
  its turn comes is skipped until it is back. Pointing at or focusing one
  plays it at once, ahead of the queue. One that plays keeps playing, on
  screen or off: the browser draws nothing it does not show, so the only
  cost is its file, already loaded. The queue moves on after React's
  commit, so a picker closing or a search replacing the grid starts
  nothing for the emoji it takes away, and each of those drops its
  animated file if it is still loading (the browser cancels the
  request). Search results and Recent work the same way.
- **The composer's emoji button** opens the reactions' picker
  (`components/EmojiPicker/`), labelled Insert emoji, rendered beside
  the composer's form (the box takes a press on its ground for the
  words, and Enter in the search would send). It opens above the box,
  clear of the words, its foot held by `bottom` so no height is guessed,
  and as tall as the room above allows, measured again on every resize
  so it follows the box when an on-screen keyboard shortens the window;
  with less room than the search and a few rows need, it covers the
  box's top instead. A reaction's opens below its button as before. The
  picker hears keys on the window in the capture phase and claims the
  Escape it closes on, so a thread panel it sits in stays open. The button's mousedown is cancelled, so the editor
  keeps its selection while the search has the focus, and a pick goes
  over it (`RichEditor/emoji.ts`): a standard emoji as its character, a
  custom one as the same node a `:name:` pick makes, which in code turns
  to its words and in a code block goes in as `:name:`. A space follows
  only where nothing follows on the line (a paragraph is one line), so a
  pick mid-sentence does not double the space; none is added in a code
  block, which is taken as typed. Escape, a pick and a second press on the button
  close it and give the words the focus back, caret unmoved (the button
  remembers the picker was open at its mousedown, which already closed
  it, so the click closes rather than opens it). A press elsewhere
  closes it without touching the focus, which stays with what was
  pressed: taking it back would cancel a text selection begun by that
  press. Add emoji closes it and opens
  the Emoji window, which gives the focus back to the words.
- **The `:name:` list** (`emojiSuggestions`) in the composer and the
  message editor puts the server's own first. The message editor's is
  held by `FloatingSuggest`, fixed to the window beside the editor, as
  the message list would clip it. Picking one puts a mention node of kind `emoji` in
  the editor, which `RichEditor/mentions.ts` draws as its image (the
  node's DOM is an `<img>`, given its address by a decoration). A
  `:name:` typed in full is sent as the token (`replaceShortcodes` with
  the list's tokens, which reads a name's `__` as the editor escapes it,
  `\_\_`), in the composer, a thread's composer and the message editor.
  The editor's image carries `:name:` as its alt text, so what it copies
  names the emoji in another app and pastes back as the emoji here. In the editor an emoji becomes its words only in code,
  or once the loaded list no longer has it.
- **Reduced motion** (`hooks/useReducedMotion.ts`) shows the still
  everywhere, the picker's pointer included, and the picker then asks
  for no animated file at all.

## Accessibility choices worth knowing

- Spoilers are `<button>` elements, not styled spans — keyboard reachable
  and announced as controls.
- The message editor is a contenteditable with `role="textbox"`,
  `aria-multiline` and its placeholder as `aria-placeholder`.
- Focus is global (`:focus-visible` in `base.css`); fields swap the ring
  for an accent border, and a feature overrides it only for a stated
  reason.
- Reduced motion drops `--dur` and `--dur-fast` in `base.css`, which turns
  off the voice-stage tile animation and every transition at once.

## Keyboard shortcuts

App-wide bindings are declared in one table, `api/shortcuts.ts`, and
dispatched by one `keydown` listener (`useShortcutListener`, mounted in
`routes/Root.tsx`).

| Key | Does | Held by |
| --- | --- | --- |
| Cmd/Ctrl+Shift+M | Mute or unmute | `Root`, while in a call |
| Cmd/Ctrl+Shift+D | Deafen or undeafen | `Root`, while in a call |
| Cmd/Ctrl+Shift+↑ / ↓ | Voice volume up or down, one step | `Root`, while in a call with the volume keys on (Account → Voice), in a browser |
| F | Full screen the stage | `VoiceStage`, while it is on screen |
| Ctrl+` (held) | Push to talk | `Root`, while in a call with push to talk on, in a browser |

- **The table owns the key; the component owns the action.** A component
  calls `useShortcut(id, handler)` while it is mounted. A binding nobody
  holds does nothing and the key passes through, so "not in a call" and
  "no stage" need no checks of their own.
- **`isTypingTarget` is the one answer to "is the user typing?"** A
  binding without a modifier never fires from a field; one with a
  modifier says so with `whileTyping`.
- **Keys a field owns stay with the field.** The composer's formatting
  keys, Enter, and Up arrow in an empty composer (edit your last message)
  depend on the field's own state and are handled in its `onKeyDown`.
- **The desktop shell holds the mute and deafen keys** once it speaks
  bridge 4: its Voice menu binds them so they reach the call from any
  server it has open, and the page leaves them unbound
  ([desktop.md](desktop.md)). **The volume keys are the page's only in a
  browser**, like push to talk; the shell holds them itself from any app
  once it speaks bridge 6 ([voice.md](voice.md#voice-volume)).
- **Push to talk is held, not pressed**, so it is not in the table: the
  key is matched in `api/shortcuts.ts` and listened for on keydown and
  keyup by `usePushToTalk`. It is the physical key above Tab
  (`event.code`), with Ctrl on every platform, since Cmd+` is macOS's own
  "next window". See [voice.md](voice.md#push-to-talk).
- **A browser tab cannot have** Cmd/Ctrl+N, T, W, L, R, 1–9, or
  Cmd/Ctrl+Shift+N, T, P, I, J. Do not bind them.
- There is no "only if nothing else took the key" rule yet: Escape
  handlers across the app do not mark the event as handled. Build that
  when a binding needs it.

## The server's name, icon and description

All three ride on the public `GetInstanceStatus` (`useInstanceStatus()`),
so they are there signed out. Where the web app shows them:

- **The browser tab.** `routes/Root.tsx` sets the title to the name and
  hands the icon's file id to `setFavicon` (`api/favicon.ts`), which
  points `index.html`'s `<link rel="icon">` at `/files/<id>`. The icon is
  loaded first and swapped in only if it loads, so with no icon, before
  the status arrives or when the file will not load the tab keeps Stoop's
  mark. While a mic, camera or screen is live the mark is
  `favicon-live.svg`; a server icon gets the same dot drawn onto it on a
  canvas and shown as a `data:` URL (the CSP's `img-src` allows `'self'`
  and `data:`). The decisions are `faviconUpdater` in `api/serverIcon.ts`,
  which has the unit tests. The apple-touch-icon and the manifest's icons
  stay Stoop's: an installed app is Stoop, whichever server it opens.
- **The empty home** (`routes/Home.tsx`): "Welcome to <name>" under the
  icon, then the description when there is one.
- **The login page** (`routes/Login/`, on the `components/FrontDoor`
  frame): the nameplate at the left, the icon above the name and the
  description under it; the invite landing shows the invited space there
  instead of the description. First-run setup (`routes/Setup/`) is on the
  same frame but has no server to name yet: Stoop's mark, a welcome and
  the wizard's steps take the nameplate's place.
- **The other pages on that frame:** Confirm it's you
  (`routes/Confirm.tsx`), the email confirmation link
  (`routes/ConfirmEmail.tsx`), forgot and reset password
  (`routes/ForgotPassword.tsx`, `routes/ResetPassword/`), both ends of a
  desktop sign-in (`routes/DesktopAuthReturn.tsx`,
  `routes/DesktopAuthComplete.tsx`) and the shared-link gate
  (`components/LinkHandoff.tsx`). Each carries the same nameplate, and
  its own heading on the panel.
- **About this server**, the entry after Security in account settings
  (`routes/Profile/AboutServerSection.tsx`, `?tab=about`): the icon, the
  name and the description, then the server's admins
  ([below](#the-servers-admins)). It is the one place the signed-in app
  shows them, and every host offers it, the desktop shell included. A
  last card, The app, says Stoop is published by getstoop LLC and links
  the publisher's contact page for matters about the app itself
  (`CONTACT_URL` in `core/contact.ts`, which the mobile app's About
  screen opens too; the page is in the website repository).

`<ServerIcon>` (`components/ServerIcon.tsx`, `.server-icon` in the kit)
draws the icon, or the name's first letter (`serverInitial`) when there is
none, while the image loads and when it will not load. Apart from About
this server, the signed-in app shows them nowhere else, on purpose.

The status query never goes stale on its own. It is read again when Server
admin saves, when the gateway's Ready arrives (every query is, on a
connect or reconnect: `api/stale.ts`), and when the tab is come back to:
`Root.tsx` listens for the window's `focus` and the document's
`visibilitychange` and calls `refreshInstanceStatus` (`api/instanceStatus.ts`),
which reads outside the query and writes the answer in only when it
arrives: a failed read leaves the query as it was, so no page shows an
error for it. An answer that says the same keeps the object already held
(`keepUnchangedStatus`, also the query's `structuralSharing`), so nothing
renders again. There is no timer and no realtime event for it.

### The server's admins

Whom a member asks about anything on the server: the people who run it,
reached by direct message. About this server lists them under the
server's card (`ListInstanceAdmins`, any signed-in caller;
`useInstanceAdmins()` in `api/queries.ts`): active person admins, the
owner first and then by name, in the order the server gives.

- **The list** is a `<DataTable>` kept in that order, each row a
  `<PersonCell>` (avatar, name, `@username`) with the `owner` badge on the
  owner. While it loads the table shows its skeleton rows; a read that
  failed says so in place of the table.
- **Message**, on every row but the reader's own, opens the conversation
  the way a person's card does: `message` from `hooks/useUserActions.ts`,
  which calls `OpenDirectMessage` and goes to `/dm/$channelId`. The
  server lets any member open one with a server admin, a shared space or
  not ([permissions.md](permissions.md)).
- **Blocks still apply.** The list includes an admin the reader has
  blocked or is blocked by; Message is then refused and the refusal is
  shown as it is from a card, in a "Couldn't start a conversation"
  notice.
- **The front door never shows the list.** Nothing about the admins is
  given to anyone who has not signed in.

## The platform seam

`api/platform.ts` is the only place the app knows about what is hosting
it. The desktop shell injects a `window.stoop` object from its preload
script; the app feature-detects that object and never reads the user
agent, so a browser, an installed PWA and the shell all run the same
bundle. `BRIDGE` there is the contract level this build speaks and is
published by `GET /version`; it moves together with
`internal/webui/bridge.go`.

What goes through it today: the desktop-notification permission (the
shell grants it itself, and may be reaching a LAN server over plain HTTP,
so the HTTPS rule does not apply), the unread badge (`routes/Root.tsx`
adds up `alertingTotal` over the spaces and conversations in the cache
and calls `setBadge`, a no-op in a browser), and global shortcuts the
shell captured while the
window was not focused. The full contract is in
[desktop.md](desktop.md).

Two things follow the theme without the bridge at all. `theme.ts` keeps
the `theme-color` meta in step with the picked theme's canvas colour, so
an installed app's title bar and the shell's window match the page — and
the shell reads the theme's token values off `:root` for its own pages,
which [desktop.md](desktop.md) lists. And
`routes/Root.tsx` draws an empty strip above every route, sized by
`env(titlebar-area-height)`: inside the shell, which opens windows with
no native title bar, that is the drag region the OS puts its window
controls over, in the rail's colour; in a browser it is zero height.

## Build and embedding

`web/public/` holds the files served as-is from the root: the manifest,
the favicon and the icon set. The manifest is what lets Chrome and Edge
install Stoop as an app (`display: standalone`, start URL `/`). There is
deliberately no service worker: the app is not useful offline, and a
worker that cached the SPA shell would keep an old build running against
a new server, the version skew the embedded build exists to prevent.

**A page left open across an upgrade asks to be refreshed.** Each
production build gets a random id (`web/vite.config.ts`): compiled into
the page and written to `build-id.txt` beside it. The server reads that
file from what it embeds (`webui.BuildID`) and sends it in every realtime
`Ready`, and a restart means a reconnect and a fresh `Ready`. When the id
differs from the page's own (`api/webBuild.ts`), `components/RefreshNotice`
puts a card over the top of the app — "Stoop has been updated." and
Refresh — with no close, so it stays until the page is reloaded. Either
side without an id (the Vite dev server, a binary built without the web
app) is never out of date. The reload Refresh starts skips the shared-link
gate once ([desktop.md](desktop.md)): the page is coming back to where it
was. The desktop shell shows the same page, so it gets the same card;
mobile ships its own code and has none.

```
pnpm build              → web/dist          (tsc -b, then vite build)
make build-web          → internal/webui/dist
make build              → bin/stoop with the SPA inside
```

`build-web` copies the Vite output into `internal/webui/dist` and restores
a tracked `.gitkeep`, so `//go:embed all:dist` always matches something on
a fresh checkout — CI's lint and cross-compile jobs never build the web
app, and an embed directive matching nothing is a compile error.

`internal/webui` serves it with the standard SPA caching rule: `index.html`
is revalidated on every load (otherwise a tab keeps running the previous
build after an upgrade, or points at bundles that no longer exist), while
hashed assets under `assets/` are `immutable` for a year because a new
build references new names. Every other file in the build (icons, the
manifest, large files fetched by a fixed name) is `no-cache` as well, with
an ETag of its content worked out on its first request, so a browser that
already holds the file gets a `304` and not the bytes again. Unknown paths
fall through to `index.html` so client-side routes survive a refresh.

**Rebuild after any web change.** The binary embeds `web/dist`; a Go-only
rebuild ships the previous front end.

## The browser suite

`web/e2e-pw/*.spec.ts`, Playwright driving Chromium against a running
server, with a spec per feature and shared helpers in `lib.ts`. The
instance each one starts from is built over RPC by `web/e2e/seed.mjs`
rather than through the signup wizard. `seed()` accepts the terms for the
people it makes, so they never meet the terms gate; an account a spec
makes through the UI does, the first time it enters the app, and
`pastTerms(page)` from `lib.ts` accepts for it.

It is a real browser because most of what it protects is browser behaviour:
the drawer's transform containment, iOS's input zoom, the composer
overlay's glyph alignment, `Range` requests during video playback, focus
management in modals. None of that is reachable from a unit test.

**The runner wipes the database** in `STOOP_E2E_DATABASE_URL` before each
spec. `make e2e` points it at a throwaway one; anything else pointed at
the dev database needs `make dev-reset` afterwards, and, by the
maintainer's rule, their go-ahead before.

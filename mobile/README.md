# Stoop for phones

> [!CAUTION]
> **Work in progress. Do not build or install this app.**
>
> It is not a finished Stoop client: it reads and writes messages,
> notifies and joins voice rooms, but it is not released, signed for
> distribution or supported. Use Stoop in the browser. The steps below
> are only for people developing the app itself.

The React Native app, built with Expo as a **development build**: a native
app of our own (not Expo Go) that installs from a Mac onto a real iPhone or
Android phone and loads its JavaScript from Metro on that Mac. Everything
builds locally; no Expo cloud services are used.

So far it is the welcome screen, Add a server, which checks a typed
address, and Sign in, by password, a login provider, or a new account
(with an invite code typed in where the server needs one), with Forgot password
asking the server for a reset link, and joining from an invite link,
pasted or handed over by the web's open-in-app page, which also hands
over links to a space, a channel, a conversation, a message or a thread. A signed-in server opens
on four tabs: Spaces, one screen with the server's spaces down a rail
at the left, each with its mention badge, unread mark or mute, and the
selected space's channels beside it, under a row of buttons for the
space (Invite people, for those who may make invites, which makes an
invite link to share, Copy link, Mute space, Events and, for its
moderators, Reports), text channels and
voice rooms,
each with what is waiting in its chat; voice rooms also with who is in
them, each opening its room: a tile
for everyone in it, live, and Join, which joins its call, muted, with
Mute, Camera, Output and Leave in its place (Voice, below); a long
press on either opens its menu, Mute or Unmute, Copy link and, for a channel with a topic,
About this channel, which opens the topic in a sheet; a pull of the
pane, or of a server with no spaces yet, that can't reach the server
keeps what is shown and says "Couldn't reach" the server's host); Activity, one
card per place: For you (Direct messages, one card per conversation,
then Mentions and replies, one card per person per channel, each
section read by the envelope on its heading) and Threads (one card per
thread), new above Seen (or "You're all caught up!" with nothing new);
any card of more than one item a stack that opens in place, with a
link to its place under it; each tab with a dot, red for something for
you, a dot in the accent for a thread's other new replies, and the
tab bar's Activity with a dot too, red or in the accent (on iOS part
of the bell's own icon, on the system's tab bar), a card
opening its conversation or channel, or its thread at the first unread
reply, a swipe reading it, and Mark all read reading the open tab (a
read that fails says "Couldn't mark as read. Try again."); and
a third tab, Reactions, one card per message of yours that others
reacted to in the last 30 days (who reacted, where, a chip per emoji
with its count, the six most used and "+N" for the rest, then your
message on two lines), always in Seen's colours, a card opening the
message, in its thread when it is a reply in one; it has no dot, feeds
no badge, and has no Mark all read, sections or swipe;
Messages, this account's direct messages and groups, newest first, each
opening its conversation, with New message picking who to talk to (Your
notes, a button above the people, opens the conversation with nobody
else in it) and the count of unread messages on its tab; and
You, which says who you are, opens Edit
profile (your names, pronouns, bio and avatar, and whether your profile
shows your local time; leaving with unsaved edits asks first), picks the theme, opens Notifications (do not disturb,
what alerts this phone and from which servers), lists the phone's
servers, each with a Server info screen that lists the people who run
it, each a Message away, lists for a server admin the reports about
people, lists the people blocked on the current server,
each with an Unblock, deletes the account on it, opens About (who publishes the app, how to reach
them, the terms of use and the version; Welcome opens it too), and signs
out.
A channel or a conversation is read and written in: messages with their
Markdown, reactions, replies, threads, files and pins, polls, events
and reminders, a composer that
formats, mentions, attaches, records a voice or a camera clip and keeps
its draft,
and a search of the space. A message or a person can be reported, and a
person's profile opens from a direct message's title menu, the Members
screen or a report about them. A mention, a reply or a direct message
on any saved server rings as a system notification, and tapping it
opens the message, and on iOS the app's icon carries what waits on all of
them (Notifications, below). With the app in the background or closed
it arrives as a push, in a build with a relay set (and, on Android,
its Firebase config), and a server sends
this phone none while the person is using Stoop on another device. Not
there yet: changing the password or the email address, and the list of
sessions.
The screens follow the mobile mockups, one at a time.

## Screens and routes

Navigation is [Expo Router](https://docs.expo.dev/router/introduction/):
each file under `src/app` is a route, and `_layout.tsx` files arrange
them into stacks and tabs. Route files are a few lines that
import a screen; the screens themselves live in `src/screens`, so
`src/app` stays a map of the app.

- A screen gets IDs from its route and looks the rest up; never pass an
  object through route parameters. A notification or a link can open any
  screen cold, so it must work that way anyway.
- A screen that needs something first (a server, a session) gets a
  redirect in its folder's `_layout.tsx`, not a check in the screen. A
  layout sees only its own path segments (`[id]`), never the `?query`:
  a guard on a query parameter goes in the route file instead
  (`src/app/sign-in/index.tsx`).
- No route renders until the saved server list has been read
  (`src/servers/ServersProvider.tsx`). A read the keychain refuses is not an
  empty list: the app says so and tries again when it next becomes active,
  and nothing can write the list until a read has succeeded.
- A server is drawn as its tile (`src/components/ServerTile.tsx`): its
  icon, or the first letter of its name when it has none, while the icon
  loads and when it won't load. The icon is the server's own, a public
  file that needs no session (`src/api/identity.ts`), so the tile is the
  same before sign-in and after: on the server chip, in the servers
  sheet, in You's and Notifications' server lists, on the call bar for
  a call on another server, in the pill over Sign in and Forgot
  password, on Add a server's card and over the sign-in options. What a
  server says of itself is read before sign-in, so it is held to what a
  Stoop server sends: an icon id that is not a file id is no icon, and
  the description is one line of at most 160 characters. An icon that
  wouldn't load is asked for again when the server's socket next says
  Ready (`src/api/iconRetries.ts`). The last two also show the server's description, when
  it has one; nothing else does. A saved server keeps its name, icon id
  and description in the list (`src/api/servers.ts`), from the sign-in,
  and they are asked for again each time its socket says Ready: on
  connecting, on every reconnect and on coming back to the foreground
  (`src/servers/RefreshIdentities.tsx`). A server saved before the icon
  and description were kept shows its letter until then.
- Buttons navigate with `useRouter()` in `onPress`, not by sitting inside
  `<Link asChild>`: the link hands its own props down and drops a
  `Pressable`'s style function, so the button loses its look.
- To land on a server, go to `/`, which opens the first saved server
  (put first by signing in or switching), never `replace` to `/s/<id>`:
  with another server's `/s/<id>` under it, expo-router navigates inside
  that server's stack and the server never changes. The switcher is the
  one exception: it dispatches a plain stack `REPLACE` at the screen
  under its sheet, so the sheet closes onto the new server
  (`src/screens/ServerSwitcher/index.tsx`); a tapped notification for
  another server swaps the same way (Notifications, below). A sign-in
  with a way back (`?back=`, from Delete account's Sign in again) is the
  other: it replaces to that path with `withAnchor: true`, so the tabs
  sit under it, and only to one under the server just signed in to
  (`/s/<id>/…`, `src/screens/SignIn/landing.ts`). Sign in again opens
  the sign-in over that same server's screens, so there is no other
  server's `/s/<id>` under it for expo-router to stay inside.
- Typed routes are off for now: Expo generates their types only while
  Metro runs, and `make mobile-typecheck` runs without it.
- A server shows nothing of itself until its account has accepted the
  terms of use: the terms gate. The wording and its version are
  `web/src/core/terms.ts`, bundled into this app and web alike
  (`docs/architecture/web.md` → The terms gate); the server only
  records the version an account accepted
  (`docs/architecture/identity.md` → Terms of use), so a person accepts
  once per server, not once per device. The server's layout
  (`src/app/s/[id]/_layout.tsx`) wraps its stack in `TermsGated`
  (`src/terms/TermsGated.tsx`), mounted per session
  (`servers/sessionKey.ts`), which asks the server who is signed in
  (`api/me.ts`; the app keeps no account of its own to read) under a
  spinner, and then (`src/terms/gateRules.ts`):
  - an account that accepted the bundled version or a later one gets
    the server's screens, and that session is not asked about again
    while the app runs;
  - one that accepted none, or an older version, gets the gate
    (`src/screens/TermsGate`) in place of the stack: the server's tile
    and name, "Terms of use" or "The terms have changed", the terms
    scrolling in a box (`src/components/TermsText.tsx`, the renderer
    any screen that shows the terms uses, with a "Placeholder wording"
    tag while `TERMS.placeholder` is true; it is false), Accept and "Decline and sign
    out". Accept is never held back; it records the bundled version
    (`api/terms.ts`, `AuthService.AcceptTerms`) and the stack mounts. A
    failure is a line over the buttons, read out too. The terms grow
    with the system's text size; the words around them stop at one and
    a half times, so the box keeps its room. Decline signs out of that
    server as You's Sign out does (`useLeaveServer`), which takes the
    server off the list, and the layout's guard leaves for the next
    server or the start;
  - with no answer (the sign-in has ended, or the server can't be
    reached) the screens show, as before there was a gate: they already
    say which it is and what to do, and the gate has nothing true to
    show. It asks again when the server's socket next says Ready (or
    at once, when a Ready came while the failed question was out), and
    the gate takes the screens' place then if it must.

  Everything the layout starts is under it, so none of it runs before
  the terms are accepted: the activity feed (`ActivityProvider`),
  opening a tapped notification, an invite or the call's room
  (`OpenTappedNotification`, `OpenInviteHere`, `OpenCallRoom`), and the
  ask to notify (`useAskToNotify`). What the root holds for every saved
  server is not behind it: the socket, the badges and the alerts that
  ring from it (`src/app/_layout.tsx`). The terms gate has no way to
  another server (the email step below has): someone with several
  accepts or declines first, and a
  notification or a link tapped meanwhile, for this server or another,
  opens once they have. On Android
  the system's back leaves the app from the gate, as from an app's
  first screen, and never uncovers the server. A server older than
  `AcceptTerms` would show the gate and refuse Accept.
- Past the terms gate, a server that requires an email address holds an
  account without a confirmed one: `EmailGated`
  (`src/email/EmailGated.tsx`) reads GetMe's `email_required` from the
  terms gate's answer and puts the email step (`src/screens/EmailGate`)
  in place of the stack, in the terms gate's look: Send link, then
  "Check your email" with Resend and Use a different address
  (`api/accountEmail.ts`), and Sign out of that server, with Delete
  account, a link under it as on web, which puts the Delete account
  form (`DeleteAccount/DeleteAccountForm.tsx`, below) in the step's
  place under "Delete your account", with Keep my account to come back
  (Android's back too, except while the delete is out). Resend says
  "Sent."; the check button by the server's name asks at once and says
  "Not confirmed yet." or that the server is out of reach, which the
  quiet asking every few seconds on that face never does. Use a
  different address only opens the field, as web's does: the link
  already out stays good, and is asked after as before, until another
  address is sent, and Cancel goes back to it. Coming back to
  the app asks GetMe again, so an address confirmed in the browser lets
  the person in. Any call refused with `Stoop-Email: required`
  (`api/emailHeld.ts`, on every signed-in client) asks again too, and
  so does the server's socket closing with 4002 or refusing a held
  account's dial; that socket then stops dialing until the step finds
  the account let go (`src/realtime/socket.ts`). A
  sign-in older than 30 minutes can't change the address, and mobile
  has no confirm-in-place: the step then offers Sign in again, which
  opens the server's sign-in; the new sign-in replaces the session, and
  the address typed before it is back in the field afterwards, over a
  link still out too (Cancel goes back to it). It is kept in memory, by
  server (`src/email/typedAddress.ts`), and read without being taken,
  since the step can mount under the sign-in screen and again as that
  screen closes. It is forgotten once the person edits the field or
  taps Cancel, once a link is sent, when the session is found ended,
  when the server is signed out of and when the step lets the account
  go;
  nothing is sent until Send link is tapped. Sign out asks first, as the
  You tab's does (`src/servers/confirmSignOut.ts`).
  Unlike the terms gate, the step has a way to another server: with
  more than one saved, the tabs' server switcher row
  (`components/ServerChip.tsx`) is docked at its foot, under all three
  of its faces, and opens the same sheet; the held server shows the
  step again when it is next opened. The row is put away while the
  keyboard is up, and is never the call bar: the step holds the
  server's screens, the call's room among them. So the step leaves a
  call on its server while it shows, a join on the way in included
  (`emailStepLeavesCall` in `src/call/call.ts`), as web's does; a call
  on another server is untouched.
- When the email step asks GetMe again is `shouldAsk`
  (`src/email/gateRules.ts`), and the answer to the newest question
  wins (`answerWins`):
  - while "Check your email" shows and the app is in the foreground,
    every 5 seconds (`WAITING_GAP_MS`): the link may be opened on
    another device, and a held account's socket is stopped, so nothing
    else would say. A question already out answers for it, and only an
    answer that is the account counts (`waitingAnswerCounts`): a server
    out of reach, or a sign-in that has ended, changes nothing here;
  - at once from the check button, which "Check your email" shows at
    the top right of the server's row ("Check again" to a screen
    reader); it spins until the server has answered;
  - again after 1, 3 and 8 seconds when a question asked with the step
    up couldn't reach the server (`retryGap`), and then no more until
    something else asks: coming back to the app, the check button or
    the next 5-second question. The step stays up meanwhile
    (`gateAfterAsking`) rather than opening onto screens the server
    would refuse. The 5-second questions start no retries: the next one
    is the retry.
- A server (`src/app/s/[id]/_layout.tsx`) is a stack with its tabs at
  the bottom, in the `(tabs)` group, so the URLs don't name it. The
  Spaces tab is one screen (`src/screens/Spaces`), in a stack of its own
  only so the tabs can anchor on its folder: a rail of the server's
  spaces down the left (`Rail.tsx`,
  `RailItem.tsx`; what each button shows and says is `railRules.ts`),
  and the selected space's channels in the pane beside it (`Pane.tsx`;
  a text channel's row is `ChannelRow.tsx`, a voice room's
  `VoiceRoom.tsx`, and both end in the same mark for what waits in
  their chat, a mention count or the muted icon, with the name bold
  while something is unread (unread messages alone have no mark):
  `RowMark.tsx`, rules in `rowMarkRules.ts`),
  under the space's name, how many are in it and what it is, a
  button that searches it and, beside that, three dots that open the
  space's menu (`PaneHeader.tsx`; Leave space, below), and under those a row of
  equal buttons, as web's in the space's sidebar header
  (`SpaceActions.tsx`; which it holds is `spaceActionRules.ts`): Invite
  people for those who may make invites (the New invite sheet,
  `Spaces/NewInvite`: web's fields and rules, then the made invite's
  link to share or copy, on the server's public address when it has one
  (`api/invites.ts` `inviteOrigin`), which stays up until Done, mobile having no
  list of invites to find it in again), Copy link (the space's link, a green check
  for a moment), Mute space (a toggle, tinted danger while muted;
  `SetSpaceMuted`, shown once the rail's list has reloaded), Events
  (everyone's: the space's Events screen, described after the event
  card below; a count on its corner, as Reports' is, of the events
  happening now that the reader is going to, also said to a screen
  reader: `useLiveGoing.ts`, held by the row so only it redraws, asks
  `ListEvents` as the pane shows, again on the pane's pull and on
  coming back to the app, and a moment after a card or channel change
  in the space while the tab is in sight (the Events screen's
  `eventsStaleAfter`); the reader (GetMe) is asked once per session for
  the app's run, not per space; it judges what is live on the minute
  clock with
  `core/eventList` `liveGoingCards`; a server without events shows no
  count) and, for a moderator, Reports. Picking a space on the
  rail changes the pane; nothing is pushed, and no route names the
  space. The selection is the space last picked on that server
  (`useSelectedSpace.ts`), remembered across restarts and switches of
  server: one map of server to space, kept on the phone alone, in the
  keychain (`src/lastSpace`), read as the app starts and cleared of a
  server as it is removed. A server with nothing remembered opens on
  its first space, a space the account is no longer in gives way to
  the first (which is then the one remembered), and opening a channel
  from search, Activity or a notification leaves it alone. The rail
  first shows scrolled to the selected space (`railRules.ts`
  `railOffset`), and scrolls again only when another space becomes the
  selected one out of sight, to bring it into view (`railReveal`). While the spaces load, and until the remembered space
  is read, the rail and the pane are skeletons
  (`src/components/Skeleton.tsx`), and the pane is again while a
  picked space's channels load. The rail and the channel list each
  scroll, their content padded by what lies over the bottom of the
  screen (on iOS the tab bar and home indicator, measured by a
  `SafeAreaProvider` around the tab's body, `useBottomObstruction.ts`;
  nothing on Android, whose bar is below the screen), so their last
  rows always come clear. The server chip, when it shows, is counted
  the same way (below). The rail's last button, under a hairline after
  the spaces (`RailAdd.tsx`), and a button in the pane of a server with
  no spaces yet, open Add a space (`s/[id]/add-space`,
  `src/screens/AddSpace`): a sheet over the tabs, as New message is,
  for joining a space with an invite link. A pasted
  link is looked up (`api/invites.ts` `findInvite`) and shown on the
  Invite screen's card before Join commits anything; a link that isn't
  one, an invite that can't be used and a join the server refuses are
  each said on a card, the last two in the server's words;
  an invite to a
  space the account is already in says so, and the button goes there.
  A link to another server the phone is signed in to (`pasted.ts`;
  matched by its exact address) is looked up and joined with that
  server's session, the button saying "Join on" it, and the app then
  swaps to that server as the switcher does, on the space (a sign-in
  there that has ended is said, and signing in again carries the
  invite); a link to a
  server the phone isn't signed in to is checked as the Invite screen
  checks one and handed to that screen. Once joined on this server, the
  sheet asks the tab under it for the space (the last-space store's
  `ask`, `landed.ts`) and stays up, saying "Joining…", until the tab
  holds it, then closes on it selected; after five seconds it closes
  anyway, and the tab picks the space when its list arrives. Closed by
  hand before that, the space still turns up on the rail, unselected.
  While the Invite link field is empty, an account that may create spaces
  on the server (`core/permissions` `canCreateSpace`) is also offered
  "Create a new space", which swaps the sheet to a second step
  (`CreateStep.tsx`) asking only for its name; the new space is landed on
  as a joined one is. The row stays hidden until what decides it has
  loaded, and for a sheet opened with a link. When a create gets no
  answer, the account's spaces are loaded again before anything is said:
  a space it owns that wasn't there when the sheet opened is taken for
  the new one and landed on (`createRules.ts`). If there is none, or
  they can't be loaded either, the next Create looks again first, and
  creates only once the list has loaded without one (`createOnce.ts`).
  Android's system back returns to the first step, as Back does, or
  closes the sheet while a create is out.
  A channel (`s/[id]/space/[spaceId]/channel/[channelId]`) pushes over the
  tabs, as a conversation does in the system's own apps, leaving
  the bottom of the screen for its composer; back returns to the tab.
- The composer (`src/screens/Channel/Composer.tsx`) is one control in
  two states: at rest a pill floating over the list, which scrolls under
  it; tapped, a card above the keyboard with the field, Attach, Aa (the
  formatting row), @, the microphone and the camera (a voice clip and a
  camera clip, below) and Send.
  Losing focus returns it to the pill with the
  draft kept. The draft is also kept on the device
  (`src/api/drafts.ts`, a file per server and account under the
  documents folder; `src/screens/Channel/useSavedDraft.ts`), under its
  account, channel and thread, so going back, a session ending or the
  app being killed loses nothing: the field opens on what was there,
  with its quote if that message is loaded, and the words are saved a
  moment after they stop changing, as the app leaves the front and as
  the composer goes. Emptying the field and leaving discards it; a draft
  untouched for seven days expires; signing out of a server, or removing
  it, deletes every account's drafts for it (`useLeaveServer`). During an
  edit the draft set aside is what is saved, never the edit. On iOS the
  documents folder is in device backups (`expo-file-system` can't leave
  a folder out), so a backup carries draft text; one restored to another
  phone has no saved servers, and the sweep at first start deletes it.
  On Android no backup or device transfer carries it: the rules
  `expo-secure-store`'s plugin installs include shared preferences only
  (less its own), and a rule that includes anything leaves the rest
  out, files among them. `android.allowBackup` is left at its default,
  since turning it off would change nothing we keep. On iOS 26
  the surface is Liquid Glass
  (`expo-glass-effect`); older iOS and Android draw it with the theme's
  panel and border under a light shadow. The channel's header, and the
  thread's, is the same kind of surface, drawn by the screen with no
  navigation bar (`src/screens/Channel/ScreenHeader.tsx`), the same on
  both platforms: a round back button, the title in a pill of the same
  make taking the room between (`TitlePill.tsx`), and one capsule
  holding Search and the bell. The channel's title is also a button, a
  small chevron at its right end: a tap grows the pill, in place, into
  a card over the head of the screen (`TitleMenu.tsx`), which widens to
  the screen's edges over the back button and the capsule (both fade
  out, and are hidden from a screen reader) and grows down, the title's
  words staying where they are. It is one surface throughout, the
  header's, the glass less clear while open so its words read over the
  messages. The header's row keeps the pill's place and holds the card
  after it, between the back button and the capsule as a screen reader
  goes, and with a menu is as tall as the screen (and over the call
  pill and the list's edges), so the card's touches are inside it on
  Android; the title is laid out at the pill's width and what the
  card holds at the open card's, so nothing wraps again on the way.
  Every part is drawn from one number, how far open the card is
  (`useTitleMenu.ts`), moved on a sheet's curve and at once under
  Reduce Motion. What the card holds is built and laid out, unseen, on
  the tap that opens it, and the card moves only once that has given
  its height, so it knows how far down it grows on every open; it goes
  when the card has closed. An X stands in the card where the back button was
  ("Close channel menu"); it, a tap anywhere outside the card (nothing
  is dimmed, and the catcher is no stop for a screen reader), a tap on
  the title, Android's back, the screen losing focus and the channel
  changing under it close it, so the screen comes back with it closed.
  Closed by the reader, a screen reader's focus goes back to the title.
  While it is open VoiceOver is kept to the header
  (`accessibilityViewIsModal`); TalkBack can still reach the messages
  behind. What the card holds is the
  screen's to give (`ScreenHeader`'s `menu`, a name and its contents);
  the channel and a conversation give one, and a thread's and a voice
  room's titles are plain pills. The channel's
  (`ChannelTitleMenu.tsx`) is its topic, where it has one, in two lines
  at most (a tap opens About this channel over the menu), over a row of
  three equal buttons: Mute or Unmute, the header's bell with its
  waiting and its "muted by its space"; Search, the header's; and Copy
  link, the channel's link as its row's menu on the Spaces tab copies
  it, with a refusal said in the channel's notice. Search and Copy link
  close the menu. Under the buttons, ruled off as a sheet's rows are,
  is the Pinned messages row (`PinnedRow.tsx`): a pin, the words, how
  many the channel keeps and a chevron; it closes the menu and pushes
  the channel's pins (below). Nothing the channel's screen holds says
  how many pins there are, so the row is drawn at once without the
  number, the list is asked for as the menu opens, and the number
  shows when it answers (0 included; none if the request fails). The
  card never waits for it, and the row is the same height either way.
  Under it, the same row (`TitleMenuRow.tsx`, which both are), is
  Members: people, the word, the count the title shows (the header's
  `memberCount`, so nothing is asked for it) and a chevron; it closes
  the menu and pushes who is in the channel (below). A private
  channel's menu ends with Leave channel (below), the same row in the
  danger colour with no chevron.
  Where the card stands and what it says are
  `titleMenuRules.ts`. A conversation's (`useConversationMenu.tsx`,
  `ConversationTitleMenu.tsx`; "conversation menu" to a screen reader)
  is one muted line, the other person's presence in words and their
  pronouns (`GetUserProfile`, asked as the conversation opens so the
  card opens at its full height; either left out when not known), or
  everyone a group holds by name; two equal buttons, Mute or Unmute
  (the header's bell) and Copy link (the conversation's link, as its
  row's menu on the Messages tab copies it); and the channel's kind of
  row (`TitleMenuRow.tsx`): for one other person View profile,
  Close conversation and Block, in the danger colour (no Block of an
  account the server has no record of, which it could not block; a
  deleted account can be); for a group
  People with their count, and Close conversation; for the reader's own
  notes Close conversation alone. View profile closes the menu and
  pushes the person's profile (below). People closes it and pushes who is in
  the group (`s/[id]/dm/[channelId]/people`): the Members screen (below)
  with no space, filled from the conversation's own participants, so it is not asked for
  again as a channel's is: a new name or face shows when the conversation
  is next loaded. Close conversation is the
  Messages tab's; Block asks first (the system's confirm, in web's
  words, plus the channel messages and the groups it hides and where it is undone) and calls `BlockUser`. Neither shows before the server has
  answered: the menu stays open meanwhile, the row pressed turning a
  spinner and no row taking a press. Then the Messages tab under the
  screen drops the row and asks for its list again (`api/conversations`
  `conversationsChanged`; no event says a close or a block), a block is
  noted in the server's held block list (`src/blocks`, below), the badges are
  asked for again, the conversation's notifications leave the system's
  list, its threads' replies too (`notifications/clear.ts`
  `goneChannelId`), and after a block the activity feed is loaded afresh, older
  pages and all; the menu closes and the screen goes back. A refusal
  closes the menu and is said in the screen's notice, nothing changed.
  Either only if the screen still shows that conversation and is in
  front: under another screen the answer waits for the reader to be
  back to it, and on another conversation by then it is dropped
  (`conversationMenuRules.ts` `answerDue`). A block is undone from the person's
  profile (below) where a member list still reaches it, or from Blocked
  people on the You tab (below), which is the only way for a deleted account
  or someone the reader shares no space with. No Search and no pins in a conversation, which
  has no space. What each conversation is offered and what it says are
  `conversationMenuRules.ts`. While the app is in a call, the call
  pill is a second row under it (`CallPill.tsx`, Voice below). The list
  scrolls under all of it, padded by the
  header's reach at its head (and the pill's, while it shows), and
  fading out at both ends, under the
  status bar so the time stays readable and under the home indicator up
  to the composer's foot (`EdgeFade.tsx`). On iOS 26 the list is marked
  to have none of the system's own fade under the bar
  (`ScrollViewMarker`), which on an upside-down list dims the whole
  list. A round button of the same surface over the composer's right end
  (`JumpToLatest.tsx`) fades in once the reader has scrolled away from
  the newest message and takes them back to it; while the page shown
  stops short of the newest message (below) it stays, and reloads the
  newest page. Messages that arrive while it shows are counted on it
  ("3 new", in the accent, `unseen.ts`; not quiet rows, the reader's own, a blocked
  person's, or any the read marker is past, nor any there before the
  screen opened, unread or not) and are not read: the channel
  stays unread, here and on the reader's other devices, until they tap it
  or scroll back to the newest message, which moves the marker and takes
  the count away. One that arrives while the reader is at the newest
  message is shown and read at once. The
  list follows a row by itself but stops partway when rows land in quick
  succession or many are drawn at once, as on coming back to the app, so
  it is held at that edge while they are drawn (`edgeHold.ts`),
  unless the reader drags it. It does not follow the page that brings a
  range up to the newest message: the reader stays at the row they were
  on, and it follows again once they are at the newest message
  (`useEdgeHold.ts`). Nothing is read while the screen is
  covered or the app is away. A channel opens at its "New" line, in the middle with the
  first new message under it, or lower where the newest message is nearer
  than that; at the newest message when nothing is new. When more is new
  than the newest page holds, it opens on the page around the read
  marker instead (`api/openingPage.ts`; the page after it when the
  marker's message is gone), and from there goes on as when opened at a
  message (below). A channel never opened, with more than a page in it,
  opens at its newest message; a direct message, a group or the reader's
  own notes never opened opens on its oldest page (`afterId`, the
  retention floor, or the nil UUID with none), at its first message under
  the line, however long it is, since everything in it was sent to them.
  It lands on the line once, as the first page comes
  (`core/channelScreen` `landOn`), placed as a message opened at is
  (below) and not ringed. Opened at a message (`?focus=`, the search's
  row, or a link), the channel opens on the page around it (`ListMessages`
  `around_id`, through `channelEngine` `jumpTo`; a channel already
  open under the search jumps there without opening again, and a row
  the log holds and shows needs no request), scrolled to the middle, or
  by its top to just under the header when it is too tall for its top to
  stay clear of it there (`landing.ts` `rowPlacement`, so a long message
  shows how it starts), and
  ringed in the accent for a moment and a half (`useFlash.ts`; the row
  is labelled "Found message"), with no landing on the "New" line. The
  row is placed by where the list has laid it out, not by an estimate
  (`useLanding.ts`; the list's cells tell of each row's height,
  `components/RowCell.tsx`): the page that replaced the range is a list
  mounted afresh (keyed by the log's generation), since the list keeps
  what it knew of the rows before and would scroll and hold its place by
  that; it draws the whole page at once, unseen, and shows once the row
  is placed. A row of the range held that the list has not drawn is
  scrolled near first and placed once drawn. What happens in what order
  is `landing.ts` `landingNext`, which the hook only carries out; the
  wait for a row is timed once per landing, so the list is never left
  unseen. While such a list is unseen it does not follow its newest
  edge: Android's scroll there runs over some frames, and would undo it. A
  reply that shows only in its thread lands on its root and pushes the
  thread on the reply, which lands on it and rings it the same way when
  it is among the replies loaded (the thread item below), and a message
  the server no longer has (deleted, a stale link) opens the newest page
  and says "Couldn't find that message" over the composer (one the
  server couldn't be asked about, "Couldn't open that message"; a jump
  a later one takes the place of says nothing). From such a page the
  range stops short of the newest message: scrolling down loads the
  page after it (`afterId`, `onStartReached` on the upside-down list,
  with the rows in view kept in place; the list's snap to its newest
  edge is off the while, and through the render that brings the last
  such page, and no newer page is asked for while a landing
  is owed, since the list reports that edge reached as a replaced range
  lays out, before the landing scroll: the landing is owed until the
  list has told of that scroll, as otherwise the next page came at once
  and its rows moved the one landed on out of view). Nor for having
  landed near that edge: the page after is asked for once the reader
  scrolls toward the newest from there (`newerAsk.ts`), and is asked for
  then even where the list, having asked while the landing was owed,
  would not ask again. A landing at the very edge leaves nowhere to
  scroll, so it asks for the page after at once. The whole channel is
  marked read, up to its last message, once the newest message in the
  range is after the reader's marker (`readPass.ts`): so on opening at
  the "New" line, however much is new beyond the page, and not from a page
  wholly before the marker until scrolling down loads one that passes it.
  A channel never opened has no marker, and nothing in it is read yet: a
  page that stops short of its newest message marks nothing, so opened at
  an old message, or a long direct message at its first, it stays unread,
  its mentions too, until the range reaches the newest, by scrolling down to it or by the jump button.
  Nothing is marked while the channel is still on its way to the message
  it is opened at (`focusAsk.ts` `askPending`): a thread under it may hold
  the newest page already, which the reader is not shown.
  What arrives beyond the range after that is unread until a page passes
  the marker again. It is counted on the jump button rather than shown,
  and the button, or the
  reader's own send (as web's composer does, so they see it), reloads
  the newest page in the range's place and lands at the bottom. A page
  that fails at either edge, here or in a thread, leaves a "Couldn't load,
  tap to retry" row at that edge (`PageRetry.tsx`), and the list's own
  asking there gets no request for ten seconds after it (`channelEngine`
  `PAGE_COOLDOWN_MS`), since the list asks again each time its content
  length changes, which a spinner going does. A refusal a retry can't
  help (the sign-in ended, the channel or the thread gone, a permission
  refusal included) shows as such instead. Any thread screen sharing
  the log keeps its own range. A result in the
  channel under the search dismisses to that screen with the new
  `focus`, which it jumps to once per value, without mounting again.
  Scrolling the list leaves
  the keyboard and the card in place; on iOS a drag down into the
  keyboard puts it away, the card riding down on it, and on Android the
  back gesture does: the keyboard's going closes the card there, when
  it is a keyboard that had come up for the card and stayed a moment
  (`cardKeyboard.ts`). Android says a keyboard has gone as it starts to
  go, says the next has come as soon as it is asked for, and may say
  "gone" once more as the first finishes, the second never having
  shown; a card opened while the last keyboard is still going (a Stop
  within half a second of a recording's start) meets that. Such a
  going is ignored and the field asks for its keyboard again, and a
  few more times while none has shown. The card rides the keyboard frame by frame, off the
  JavaScript thread (`react-native-keyboard-controller`'s avoiding view
  in `ComposerDock.tsx`, under a `KeyboardProvider` at the app's root;
  a native module, so a build on the phone needs `make mobile-ios`
  again), and the screen is not drawn again as the keyboard moves.
  Under the composer, or the card that stands in its place where
  nothing can be written, is a line saying who is typing there, in web's
  words (`TypingLine.tsx`): in a channel or a conversation never a
  thread's typing, and in a thread only its own. Nobody the reader
  blocked is named, and nobody at all before the block list has loaded.
  Its room is kept whether or not anyone types, so nothing moves when
  someone starts or stops. With the keyboard down it is just over the
  home indicator, or over Android's buttons, and with it up between the
  composer and the keys (`composerPlace.ts`), where the screen's surface
  is drawn behind it and fades out behind the composer, so rows scrolled
  under it don't show through the words (`TypingBacking.tsx`). Names too
  long for the line are cut at its end.
  A message being quoted (Quote in reply, below) is the card's first line
  under any files (below), the reply strip: a small accent reply arrow,
  "Replying to NAME · " and the first words of the message
  (`core/markdown` `plainText`, as the server previews a reply; a file's
  name when it has none), on one line, with a round Cancel reply at its
  right, which drops the quote and keeps the draft; the pill shows the
  same arrow with "Replying to NAME", or the draft, so the quote is seen
  with the keyboard down. The eleven formats are placed for the step
  that gives them work.
- Attach (the + in the pill or the card) puts the keyboard away and
  opens the app's own sheet (`src/screens/Channel/AttachSheet.tsx`),
  drawn as the message menu's is, with Photo library, Camera and Files,
  and under a rule Poll, Find a time and Reminder, in a channel's or a
  conversation's composer (never a thread's; nor where the reader can't
  post, which has no composer), with Event between Find a time and
  Reminder in a space's text channel only (not a conversation, a voice
  room's chat or a thread: the composer's `textChannel`, core/commands
  `spaceTextChannel`). Each opens its form once the sheet has gone
  (below).
  Each opens its system picker (`src/screens/Channel/pickers.ts`;
  `expo-image-picker` and `expo-document-picker`, native modules, so a
  build on the phone needs `make mobile-ios` again) once the sheet's
  modal has gone, since a picker presented over it would go with it (or
  after a second, should iOS never say so). Photo library is PHPicker on
  iOS, which asks for no permission: several can be picked, up to the
  room left of ten. iPhone photos are HEIC, which the server can't
  sniff, so the picker is asked for its most compatible form and hands
  over a JPEG; that form covers the whole selection, so an HEVC video
  may come as H.264 (accepted, as it plays in every browser), and
  nothing is stripped from either (where a photo was taken goes if the
  phone puts it in). Camera asks for the camera first and, refused, says
  "Stoop doesn't have permission to use the camera." in the card,
  nothing more. On an iPhone it takes one photo, as a JPEG, or one
  video, as recorded (no export preset), the microphone being the
  system's to ask for as a video starts recording. On Android it takes
  a photo only: asked for both kinds, `expo-image-picker` opens the
  system camera to take a picture (`ACTION_IMAGE_CAPTURE`; it asks for
  a video only when videos alone are named), and that camera offers no
  switch to video. The simulator's camera opens but takes
  nothing, so only the refusal is tested there. Files is the system's
  document picker, several at once (the first that fit are kept, as the
  library's room is), each copied to the app's cache for the upload to
  read; it needs no iCloud entitlement. The card comes back with the
  files along its top (`AttachmentStrip.tsx`): a photo as a 64pt
  thumbnail, a video as a play mark with its length, any other file as a
  chip with its name and size, a spinner over each thumbnail while it
  uploads, and a remove × on each. Each uploads as it is picked
  (`src/api/files.ts`: `POST /files/upload` with the bearer token,
  through the three-slot queue web uses, `core/attachments`), as a
  multipart part React Native's networking streams from disk: the global
  `fetch` is Expo's, which refuses such a part, so this one request is
  an `XMLHttpRequest` with credentials off (`api/fetch.ts`
  `uploadWithoutCookies`, which settles on every ending, a timeout and
  an abort included, so its upload slot always comes back). That is the
  path for a file no larger than one of the server's parts
  (`GetInstanceStatus` `upload_part_bytes`, read as the screen opens
  beside the cap; an upload waits for that answer, so a file picked
  before it still takes the right path), and for every file on a server
  that reports none, as one from before chunked uploads does, or that
  did not answer. A larger file goes in parts
  through the loop web runs (`core/chunkedUpload`;
  `docs/architecture/files.md` → Chunked uploads), still in one slot
  for the whole file. `api/files.ts` gives the loop its two functions:
  `readPart` opens the file at its uri (`expo-file-system`
  `File.open()`), sets the handle's offset, reads one part into a byte
  array and closes the handle; `uploadRequests` sends it with the global
  `fetch`, which takes a byte array as a body, under the bearer token
  with no cookies. The server's part size only picks the path: a request
  from this app carries 4 MiB at most (`REQUEST_BYTES`), which the
  server takes as it takes any length up to its part size. That is for
  memory. What an upload holds is not one part but several copies of the
  part in flight (the bytes in JS, and on Android about two more on the
  Java heap: the request's body and the bytes as they were read), times
  the three uploads that run at once, and then every body already sent
  that has not been let go: Expo's `fetch` keeps a request's body in
  native memory until the JS object behind the request is garbage
  collected, which Hermes is slow to do for so small an object. On the
  Pixel, with 16 MiB requests and nothing done about it, the sent parts
  piled up in the Java heap (256 MB at most) and the app ran out of
  memory about 400 MB into a run of uploads. So Hermes is asked to
  collect once for every 16 MiB read and once more when the upload has
  settled (`releaseSentParts`; `globalThis.gc`, which a Hermes release
  build has, and without which nothing is asked). The
  loop needs the size before it starts and sends exactly that many
  bytes, so it is measured from the file, the picker's number standing
  in only when the file can't be measured; the name goes in the JSON
  that starts the upload, as it is. Expo's `fetch` reports no upload
  progress, so the idle watchdog can't be used here: each part has 90
  seconds to be answered (4 MiB takes about 75 on an uplink of
  450 kbit/s) and the small requests around it thirty, and one that
  runs over is a network failure to the loop, which asks the server
  what it kept and carries on. The item
  shows how far it is: on a thumbnail the percentage in the spinner's
  place, on a chip "Uploading… 42%", and a thin bar along the bottom
  edge of either (`UploadBar.tsx`), with the percentage as the item's
  accessibility value. While the loop waits out a dropped connection
  the bar keeps its place and turns muted and the chip reads
  "Reconnecting…". Nothing watches the app going to the background: the
  system suspends it mid-part, the part fails or times out, and the loop
  carries on when the app is back. An upload the server has not heard
  from for an hour is removed there: the loop then ends, the item fails
  with "The upload expired; try again", and Retry starts it again from
  nothing. A
  file over
  the server's cap (`GetInstanceStatus` `max_upload_bytes`, read as the
  screen opens), or an empty one, fails before uploading; a failure
  turns the item into a red chip with the reason ("Too big — 500 MB
  max", or the server's words; an upload the loop gave up on reads
  "Upload failed"), removed by hand. A file whose upload failed also
  has a round retry button (`recording.ts` `canRetry`), which uploads
  the file again from where it was picked: one that went as the single
  request is sent whole once more, and one in parts carries on
  from the bytes the server kept (the item keeps the upload's id, which
  the loop is handed as `resumeId`), or starts afresh when the server
  holds no upload for it, as when the request that starts one was lost.
  A send leaves it in the composer, as it does a failed clip, and goes
  without it. One that failed before uploading has no retry and goes
  with the send to be dropped. Send
  waits, dimmed and labelled "Send, waiting for uploads", while any
  uploads; failed ones are left out, and a message may be files alone.
  With the keyboard down the pill shows a paperclip and the count before
  the draft. A refused send puts the files back with the draft, ahead of
  any picked since (`core/attachments` `restoreFiles`, which web runs
  too); leaving the channel or the thread drops them, stopping any
  upload still going (as removing one does; one in parts is removed
  from the server too, in flight or failed), and a picker answering
  after that is ignored; and while a message is edited they are out of
  sight and Attach is dimmed. A sent file shows in the row as the next
  item says.
- The microphone in the card's buttons, after @, records a voice clip
  and holds it as one of the message's files
  ([messaging.md](../docs/architecture/messaging.md#recording-a-voice-clip)
  is web's side; the rules both follow are `core/clips`). A tap starts
  and a tap stops; nothing is held down. It asks for the microphone
  first (`expo-audio`, a native module, so a build on the phone needs
  `make mobile-ios` again; it is used for recording alone), and refused,
  the card says "Allow the microphone to record." beside an Open
  Settings link, as a call's refusal does. Once the microphone is open
  the keyboard goes and the card holds the recording strip in the
  field's and the buttons' place (`RecordingStrip.tsx`): a dot, the time
  so far, the level as bars, the limit ("10:00 max"), and under them
  Discard and Stop. A clip may run ten minutes, or less where a file
  that long would not fit the server's cap (`clipLimitMs`); for its last
  thirty seconds the limit reads as what is left ("0:29 left") in the
  accent, and at the limit the recording stops itself and keeps the
  clip. There is no Send while it runs, nor in the moment after it
  until the clip has reached the composer, so words typed before are
  never sent without it. Stop brings the card back with
  the clip among its files, uploading at once with the upload's clip
  fields (`clip`, `duration_ms` and the 64 bars as `waveform`,
  `core/clips` `clipFormFields`); Discard brings it back without, the
  recording deleted. The clip's chip (`PendingClip.tsx`) has Play or
  Pause, its bars (`core/clipPlayer` `normaliseBars`, those played in
  the accent; `Attachments/ClipBars.tsx`, which the timeline's player
  draws them with too) and its length, a spinner in the length's place
  while it
  uploads, and the remove × every file has. It plays from the recording
  still on the phone, on the screen's one audio player (the audio item
  below; `toggleLocal`), so it and a file in the timeline are never
  heard together, and it stops when the card goes back to the pill. An
  upload that failed says why over Try again, which uploads the same
  recording once more; a send leaves that clip in the composer and goes
  without it, as on web (`core/attachments` `splitForSend`). One refused
  before any upload (over the cap) has no Try again and goes with the
  send, as a picked file does. The
  recording is AAC in an `.m4a`, one channel at 48 kbit/s and 44.1 kHz
  (`useVoiceRecorder.ts`, over `expo-audio`'s high quality preset),
  written to the app's cache and deleted when its clip is removed, when
  its message is sent and when the composer goes; the copies the
  pickers make are the system's and are left to it. The level is read
  ten times a second, in dBFS, and drawn over web's meter range, -50 to
  -10 (`recording.ts` `levelFromDb`; an iPhone reports the average
  power and Android the peak since the last reading, so Android's bars
  stand a little taller), and the clip's bars are those readings through
  `core/clips` `reduceWaveform`. The rules:
  - **A call has the microphone.** In a call, or on the way into one,
    the button is dimmed and a press says "Leave the call to record" in
    the card. A call joined while a clip is recorded stops the recording
    and keeps the clip. The button stays so after a call is left until
    its connection has closed and its sound is given back (`closing` on
    the call's holder, `callHasAudio` in `call/callBar.ts`): the call is
    gone from the screen before that, and a recording begun in between
    would lose the audio session as the call let go of it.
  - **One recording at a time, in the whole app** (the guard at the top
    of `useVoiceRecorder.ts`): while a composer records, or is still
    stopping, another's button (a thread opened over its channel) is
    dimmed and a press says "Already recording".
  - **A recording does not run behind a covered screen.** A screen
    pushed over the composer's (a thread, the search), the viewer
    opening over it, or leaving it for another tab stops the recording
    and keeps the clip, which waits in the pill's count: the card is
    not opened and the field takes no focus on a screen that is not in
    front.
  - **Under half a second is not a clip.** A recording stopped that
    soon is deleted and the card says "That was too short to keep."; one
    whose file is missing or empty, or that the recorder says failed
    with nothing worth keeping, is deleted with "The recording could
    not be saved." (`recording.ts` `keepable`). No clip is held that
    could only fail to upload. A recorder that fails mid-way
    (`recordingStatusUpdate` with an error: Android's media server
    dying, an encoder error) ends the recording, and what it had is
    kept when it passes the same test.
  - **Starting a recording pauses what plays**, in the timeline or in
    the strip, since it would be recorded. Nothing stops a file being
    played while the recording runs: it is heard, and recorded.
  - **Nothing records in the background.** The app leaving the front
    stops the recording and keeps what it has, and gives up one that
    was still starting; the clip waits in the
    pill's count. The app's audio background mode is for calls. On iOS
    the system taking the microphone (a phone call ringing, an alarm)
    does the same:
    `expo-audio` pauses its recorder at the audio session's
    interruption, and the recorder reading as paused ends the
    recording with its clip kept. That is read from `expo-audio`'s
    source and not yet tried on a phone. On Android nothing pauses the
    recorder for a phone call and what it does then is not known (it
    may go on, record silence, or fail, which the rule above ends):
    try it on a phone.
  - **Leaving the channel or the thread drops a held clip**, as it drops
    any file, and deletes its recording; leaving while one is recorded
    discards it.
  - **A recording takes one of the ten files** as it starts: with ten
    held the button is dimmed and a press says there is no room, and
    nothing can be picked while one runs. It is disabled during an
    edit, while a send is out and while the camera button's camera is
    coming up or open. What the button says is a line in
    the card, gone when the card closes or a message is sent.
  - **A cap too small for a second of sound** says "This server's file
    size limit is too small for a clip.", in web's words.
  - **On iOS the audio session is put in the recording category** as a
    recording starts (play and record, to the loudspeaker, other apps'
    sound stopped) and back in the playback one as it ends, so a file
    played afterwards comes out of the loudspeaker and not the earpiece:
    `expo-video` keeps a recording category it finds, and sets its own
    options only from the playback one. The session stays active after
    a recording, so music another app was playing does not come back on
    its own, as after a file played. A recording that ends because a
    call was joined leaves the session to the call. Android has no such
    session and is told nothing.
  The start and the end are said to a screen reader ("Recording a voice
  clip, 10:00 at most", "Voice clip recorded, 0:42", "Recording
  discarded"); the ticking time is not. The iPhone simulator has no
  microphone to record from, so recording is checked on a phone. Not
  yet: choosing among microphones.
- The camera in the card's buttons, after the microphone, takes a
  camera clip: a video from the system's own camera, opened for video
  alone (`pickers.ts`, `launchCameraAsync` asked for `videos`, which on
  Android is what makes `expo-image-picker` open the camera to record:
  `ACTION_VIDEO_CAPTURE`; the attach sheet's Camera, which takes a photo
  or, on an iPhone, a video and marks neither, is unchanged, so on
  Android this button is the app's only way to record a video). It asks
  for the camera as that row does and, refused, says the same "Stoop
  doesn't have permission to use the camera." in the card. The keyboard
  goes, the camera comes up, and the card comes back as it does after a
  recording (once that keyboard says it has gone, and kept up on
  Android by `cardKeyboard.ts`) with the video among its files, drawn as any picked
  video (a play mark with its length) and uploading at once, marked a
  camera clip (`cameraClip.ts` `asCameraClip`): the upload says
  `clip=camera` and `duration_ms`, the length the camera gave (none is
  sent when it gave none), so the timeline and web word it "Camera clip,
  0:18" and draw its length on it. The app has no camera of its own
  (`expo-camera` is a dependency nothing imports) and puts no limit on
  the length: a clip over the server's cap fails as any file too big
  does, "Too big — 500 MB max". The file is the system camera's, not the
  app's (`recording.ts` `isRecording` is true of a voice clip alone), so
  nothing of a voice clip's applies: it is never deleted by the app, a
  failed upload has a picked file's retry button, not Try again,
  and it does not play in the strip. What plays is paused as the camera
  is opened. Nothing is recorded in a call, of any kind, so the button
  follows the microphone's rules (`cameraBlocked` is `micBlocked`): in a
  call, and until one left has closed, it is dimmed and a press says
  "Leave the call to record"; while another composer records, "Already
  recording"; with ten files held, that there is no room. A press that
  only says why pauses nothing. The attach sheet's Camera has none of
  these rules but the ten files. The microphone and the camera are both
  disabled during an edit, while a send is out, and from the press of
  either until it is done with (the recorder starting, recording or
  stopping; the camera on its way up or open), so the two never run
  together (`captureOff`). It says "Record a camera clip"
  to a screen reader, and the held clip reads "Camera clip, 0:18"
  (`pendingName`). The simulator's camera takes nothing, so this is
  checked on a phone.
- A colon and two letters or more after a space or at a line's start
  list the emoji they may name over the card, as the mention list is
  (`useEmojiQuery`, `EmojiList.tsx`): web's order (`core/customEmoji`
  `emojiSuggestions`: the name typed in full first, then the server's
  own, then standard ones, which keep a few places), each row the emoji
  (a custom one's still image) and its `:name:`, touch only, no row
  chosen ahead. It stays shut while a @handle or #name is typed, in code
  and in a link's words, and for a time like 10:30. A pick puts a custom
  emoji in as a pill the field draws as its image, the size a message
  draws it, or a standard one as itself, then a space. A `:name:` typed
  in full goes as its emoji on send and save, a custom one's as its
  token and a standard one's as the emoji (`core/shortcodes`
  `replaceShortcodes`, as web's composer and editor; a name's `__`
  included), and so does one pasted, which stays words in the field
  until then. Copy gives a pill's `:name:`. An
  emoji the server no longer has is its `:name:` words in the field, as
  on web; a draft keeps the rest.
- The emoji button after @ (labelled Emoji, as on web) opens the
  picker More reactions opens (`EmojiPicker.tsx`), as a sheet of its
  own over a scrim (`ComposerEmojiPicker.tsx`), read as Insert emoji:
  the keyboard goes, the card stays open under it, and nothing in the
  grid is filled. A pick is remembered as a recent one, as a
  reaction's is, and goes in at the caret by web's rules
  (`emojiInsert.ts`, web's `RichEditor/emoji.ts`): a standard emoji
  as itself, a custom one as its pill, or as its `:name:` in code, a
  code block or a link's words; a space after it only at the end of a
  line (over a selection, where the selection ends), and never in a
  code block. Over a selection it takes the selection's place, any pill
  it cuts into whole (`replaceSelection`, both platforms). The field
  has the keyboard back once the sheet has gone, picked or not (a tap
  on the scrim, a swipe down, Android's back). It is
  there in the channel's, a thread's and an edit's card. There is no
  Add emoji: adding custom emoji is web's.
- A draft of `/` and letters lists the commands offered over the card,
  as the mention list is (`useCommandQuery`, `CommandList.tsx`;
  [messaging.md](../docs/architecture/messaging.md#slash-commands)):
  touch only, no row chosen ahead, and shut while a @handle, #name or
  :name is typed. A tap on `/poll`, `/when`, `/event` (in a space's text channel
  only) or `/remind`, or Send on one and its words, sends nothing: the
  card goes down at once and, once the keyboard has gone
  (`afterKeyboard.ts`), its form opens as from Poll, Find a time, Event
  or Reminder in the attach sheet, the poll's question filled and the
  first option taking the caret, the time poll's question filled, the
  event's title filled, or the reminder's text filled (dropped instead if
  the reader has moved on meanwhile: Attach tapped, a menu, a sheet,
  the viewer or another screen opened). The words leave the field for
  good, and a send's old refusal with them, while files and a quote
  stay. A thread's composer offers none, and its attach sheet neither
  form, and sends `/poll` as typed; an edit never runs one.
- A message's files are drawn under its words, in the channel and the
  thread (`src/components/Attachments`, sized before layout by its
  `layout.ts` from the width and height the server measured, so a row
  never jumps; `docs/architecture/files.md` → Attachment image sizes): one
  image at its own size, shrunk to the words' width and 320 high, on
  the panel; one the server has no size for in a fixed 4:3 box with
  the image fitted inside; one video as web's frame, 280 by 158 on
  black with its round play badge and its name and size in a bar over
  its foot (a clip's kind and length for its name, "Camera clip, 0:18",
  `core/attachments` `attachmentLabel`), over the video's first frame
  once the phone has read it
  (the server makes no still, so `src/api/posters.ts` asks the system's
  player for one from `/files`, two at a time, keeps it as a JPEG in
  the app's cache and clears it on sign-out; `expo-video-thumbnails`,
  patched in `mobile/patches/` to read at most 1024 px on a side and, on
  iOS, off the queue other modules share; a tile stays black until the
  frame comes, and one that fails isn't asked for again for a minute;
  nothing plays in the list); two or more images and videos in a grid
  of square tiles, two to a row, all shown, a video's its first frame
  filling the tile under the badge, and the other files after them; an audio file as web's player, its name and
  size over a player of the app's own (below); any other file as
  web's card; an expired file as web's dashed placeholder, which
  fetches nothing. A video whose length the server knows (`duration_ms`,
  which a clip carries) wears it as m:ss at the lower left of its tile,
  alone or in a grid, over the name's bar: white on a dark pill whatever
  the theme, as web's, with a small screen before it on a screen
  recording (`ScreenIcon`, web's path). An image loads from
  `/files` with the session through `expo-image` (a native module, so
  a build on the phone needs `make mobile-ios` again), decoded at the
  size it is drawn and cached on disk, over a faint image glyph until
  it lands; one that won't load becomes a card saying "Couldn't load ·
  tap to retry" (in a grid, the tile says so), and a tap tries again.
  A tap on a card downloads the file into the app's cache, counting
  what has arrived in its size's place over an accent line, and opens
  the system share sheet on it (`src/api/downloads.ts`, with
  `expo-file-system` and `expo-sharing`; the server's file id must be a
  UUID and the name is made safe and short, `api/fileNames.ts`, and the
  file is written beside its place and moved in whole); a failure says "Couldn't
  download" there until the next tap. Signing out or removing a server,
  or signing in over a session saved for it, forgets every cached picture
  and downloaded file, for every server. Each file is its own
  element for a screen reader, named by its kind and name ("Image 2 of
  4, IMG_2111.jpg", "Video, IMG_2042.mov, 18.6 MB. Plays full
  screen"), a clip by its kind and length wherever a name would be
  ("Camera clip, 0:18, 4.1 MB. Plays full screen", "Video 3 of 4, Screen
  recording, 2:31"; `Attachments/words.ts`): on the tile's bar, the
  menu's card, the viewer's foot and page, the search's rows and the
  share card. A long press on any of them is the row's, and the
  menu's card draws the files small, in the composer strip's look. A
  tap on an image or a video opens it full screen (`src/components/Viewer`, a
  modal over the channel or the thread, as the message menu is): on
  black, shrunk to fit and never enlarged, as web's preview, its
  thumbnail drawn in the same box until the original lands (decoded
  whole only up to 16 MP), with every other picture the screen has
  loaded a swipe sideways away (a pan of its own, not a paging list,
  which on Android never pages under the pictures' gestures),
  oldest first across messages, as web's preview steps through them
  (`core/attachments` `galleryMedia`, videos among them). Pinch zooms, a double tap zooms in on that spot or back out,
  and a drag pans while zoomed; a drag down follows the finger as the
  black fades and closes it once far or fast enough, or springs back.
  A single tap hides and shows the bars: Close (×, or ← on Android,
  whose back closes it too), who sent it and when, Save and Share at the
  top; its name, size and "2 of 4" at the foot. Share hands the
  original to the system's sheet, from `expo-image`'s cache when it is
  there and otherwise downloaded as a card's file is. Save adds the same
  original, as it is, to the phone's photo library
  (`src/api/photoLibrary.ts`, `expo-media-library`, a native module with
  a config plugin, so a build on the phone needs `make mobile-prebuild`
  and `make mobile-ios` or `make mobile-android` again), and the foot
  says "Saved" for two seconds, "Couldn't save", or that Stoop isn't
  allowed to (on two lines where one is too narrow, the bar growing by
  the second), in the size's place (`Viewer/words.ts`). Save and Share
  work one at a time; the other is dimmed meanwhile. The app only adds to
  the library and never reads it: iOS asks the first time, for adding
  alone; Android 11 and later ask nothing, and 10 and earlier ask for
  storage. The library goes by a file's extension, so a name without one
  is given its type's, and punctuation Android can't read a name past
  (an apostrophe, an ampersand) becomes "_" (`api/fileNames.ts`
  `libraryName`): "John's dog.jpg" is saved as "John_s dog.jpg",
  "IMG_2041" as "IMG_2041.jpg". The package's own manifest declares
  READ_MEDIA_VISUAL_USER_SELECTED and its plugin the other READ_MEDIA
  permissions, which `app.json` keeps out (`blockedPermissions`, and an
  empty `granularPermissions`); saving needs none of them. For a screen
  reader the picture is one adjustable element ("IMG_2041.jpg, image 2
  of 4, from NAME, 9:31 AM") whose increment and decrement page, and
  the bars stay. A video's page plays it (`expo-video`, a native
  module, so a build on the phone needs `make mobile-ios` again), with
  no background playback (the player's `staysActiveInBackground` is left
  off, so it pauses there) and no picture in picture
  (`allowsPictureInPicture` is off): from `/files` with the session, by Range
  requests, with sound and the platform's own controls, starting as
  its page comes on screen and pausing as it leaves or as the viewer
  closes; a neighbour fetches nothing until it is paged to, and a page
  left behind by more than one releases it. The video is drawn in the
  box between the bars, which stay up over a video's page, so they
  cover none of its controls. Every touch on the video is its
  controls': a gesture over it keeps them from showing, so while it
  plays the pager pages only from swipes on the bars (everything on
  them but Close, Save and Share lets the touch through to the pager's strips
  under them), and there is no drag down to close. For a screen reader
  the page is adjustable as a picture's is ("…, video 5 of 5, …"), and
  activating it plays or pauses. When the player gives up before the
  file has loaded, its first byte is asked for with the session (an
  error after it loaded is the network's, and on Android a file whose
  video tracks the phone says it can't decode is known as it loads):
  one that answers is a file the phone can't play (a WebM on an
  iPhone, HEVC on some Androids), which shows web's card and "This
  phone can't play this video. Share it to open it elsewhere."; the
  card's tap shares it as Share does, and
  for as long as the app runs the page opens that way and the timeline
  draws it as that card, which a tap shares, as web turns a video it
  can't decode into its download card. One that doesn't answer
  (offline, refused, gone) says "Couldn't load this video." over Try
  again, and is tried afresh next time. The gestures are
  `react-native-gesture-handler` and `react-native-reanimated` (native
  modules, so a build on the phone needs `make mobile-ios` again),
  under a `GestureHandlerRootView` at the app's root, and one of
  their own in each modal (the viewer, the sheets);
  `babel-preset-expo` adds the worklets plugin on its own.
  An audio file plays in the row (`Attachments/AudioPlayer.tsx`): a
  round Play in the accent, the track and the time, its length at rest
  once it has been played and "0:27 / 1:12" once started; nothing plays
  until Play is tapped, which says "Play NAME" or "Pause NAME" to a
  screen reader, and once it has started a tap or a drag along the
  track, or a screen reader's adjusting, moves it. A voice clip
  (`clip` on the attachment) is web's clip player in the same frame
  instead, with no name over it: Play, its bars in the track's place
  (`core/clipPlayer` `normaliseBars`, the 64 drawn as the 16 to 64 that
  fit beside the controls, `Attachments/bars.ts`; those played in the
  accent), the time against the length the clip carries ("0:15 / 0:42",
  `clipTimes`, before the player has read the file too), and a speed
  button. A tap or a drag across the bars seeks as on the track, once
  it has started. The speed cycles 1x, 1.5x, 2x (`nextSpeed`) for every
  voice clip, with the pitch kept on both platforms (`preservesPitch`
  is set on a voice clip's player: `expo-video` keeps the pitch by
  default on iOS only, and on Android a rate would otherwise raise it),
  and is kept for as long as the app runs
  (`Attachments/clipSpeed.ts`; web keeps its own in the browser); an
  ordinary audio file always plays at 1x on its plain track, and so
  does the composer's pending clip. The rate is set only on a player
  that is to play, since on iOS `expo-video` sets AVPlayer's rate with
  it and that starts a paused one: a speed picked while a clip is
  paused reaches it as it resumes. A clip with no bars keeps the plain
  track, with the time and the speed. One that couldn't play says so in
  the time's place with no speed button beside it, until Play is tapped
  again. To a screen reader: "Play voice
  clip" or "Pause voice clip", the bars an adjustable "Position in
  voice clip" with "15 seconds of 42", and "Playback speed, 1.5 times".
  At a large text size on a narrow phone the time is cut short before
  the bars lose a finger's width or the speed button leaves the frame.
  The screen plays one
  file at a time on one `expo-video` player with no view (playing needs
  no audio module: AVPlayer and ExoPlayer play audio files too, and
  `expo-audio` is in for recording alone),
  released when another starts and with the screen
  (`Attachments/audio.ts`, `useAudioPlayback`); the composer's recorded
  clip plays on the same one. It pauses when the
  screen is covered or left, the viewer opens, or the app leaves the
  front: the system pauses a player only when it has a view. It keeps
  `expo-video`'s audio session, so on an iPhone it is heard with the
  silent switch on and stops other apps' sound, as a video does. A file
  the phone can't decode (Ogg on an iPhone) becomes the card, which a
  tap shares, as an unplayable video does (a clip's card reads "Voice
  clip, 1:04", "Camera clip, 0:18" or "Screen recording, 2:31" in its
  name's place over "This phone can't play it. Tap to share or save.");
  told apart from a failure a
  retry may mend (offline, a session ended, a dropped connection) by
  asking the server for the file's first byte (`fileAnswers`, as the
  viewer's video does); one it can mend says "Couldn't play · tap to retry" in the
  time's place instead. Two known limits: nothing keeps the screen
  awake for a player with no view, so a long file stops when the phone
  locks itself; and `expo-video` leaves the audio session active after
  a pause, so music another app was playing doesn't come back on its
  own (the viewer's video is the same).
- Not yet, for files: an in-app preview (a tap on a file only shares
  it), Save to Photos, pausing a GIF under the system's Reduce Motion,
  picking a download up where it stopped, uploading while the app is in
  the background, and carrying an upload on after the app restarts. On
  the server:
  thumbnails for images uploaded before thumbnails were made, and a
  video's size and length read at upload, which is why a lone video is
  a fixed frame, with no length on it unless it is a clip, whose
  recorder said. Web doesn't yet reserve an image's
  space from the sizes the server measures.
- A long press on a message opens its menu
  (`src/screens/Channel/MessageMenu.tsx`): the channel under a scrim, the
  message drawn once more as a card, and a sheet of five quick reactions
  (the first of web's common row, `core/emoji.ts`, one the reader has
  already given filled in) with More reactions, then Reply in thread
  (with the reply count), Quote in reply, Copy text, Copy link, Pin
  message where the reader may pin (below), Edit
  message on the reader's own, Report message on someone else's in a
  space (below), and Delete message on their own or, where
  they moderate the space, anyone's (`core/permissions`
  `canDeleteAnyMessage`, as web decides it). A tap on the scrim, a swipe
  down or Android's back closes it, as does the message being deleted or
  the channel going while it is open; opening it taps the phone
  (`expo-haptics`). While the keyboard is up a long press first puts it
  away (the list takes that first touch), and a second one opens the
  menu. A screen reader can't open it yet: an accessibility action on
  the row is a follow-up. All ten of its items work. A quick reaction
  toggles itself on the message and closes the sheet, as web does it:
  the held row takes the reader's toggle at once (`core/reactions`
  `toggledReactions`, through the screen reducer's `reacted`, at the
  row's own seq so the event that follows replaces it), `ToggleReaction`
  goes out, and its answer merges like a send's; a refusal puts the
  reactions back. Copy text puts the message's words on the clipboard
  (`expo-clipboard`, a native module, so a build on the phone needs
  `make mobile-ios` again) as the row draws them, a mention as its
  name and a link as its words or address (`core/markdown`
  `plainLines`), and says "Couldn't copy the text" over the composer
  when the clipboard refuses. More reactions puts web's emoji picker in the sheet's
  place (`src/screens/Channel/EmojiPicker.tsx`, under the same scrim and
  card): a search field over every emoji's name and keywords and the
  server's custom emoji, ranked as web ranks them (`core/customEmoji`
  `pickerResults`: the name typed in full first, then the server's own,
  then the standard ones), and with nothing typed, what this phone used
  recently on this server (`src/api/emoji.ts`, newest first, sixteen at
  most, kept in the keychain per server as the theme is, since a custom
  emoji belongs to one; one the server has since removed drops out,
  `shownRecent`), the server's own custom emoji under "This server", the
  common row and every group, in a grid of 48pt cells with the reader's
  own filled in (the recent list is read before the picker opens, so its
  grid is drawn final). A custom emoji shows its still image first,
  read as `:name:`; the grid is a list of rows drawn only a couple of
  screens around the one shown, so only those stills load, and the
  server's 500 scroll as smoothly as ten. The animated ones then play
  in web's order (`src/screens/Channel/emojiPlay.ts`, one queue per
  picker; `EmojiPickerImage.tsx` draws a cell): once every still in the
  rows on screen has answered, loaded or failed, the animated files of
  those rows load, three at a time, each in the view that holds its
  still, which keeps the still up until the animation is drawn. On
  screen is what the list's viewability callback reports: a row any
  part of which is in view, once the set of rows in view has not
  changed for 250 ms. A fling starts nothing until it settles; a slow
  drag that keeps a row in view that long may start its animations
  while the list moves, as on web, three at a time. Recently used, This
  server and search results are all rows alike. Every cell starts with
  its still and waits its turn, even for an emoji another cell has
  played, so a row mounting again goes through the queue too. One that
  has left the screen when its turn comes is skipped until it is back;
  one scrolled off is stopped (`stopAnimating`, so it decodes no
  frames, keeping the frame it was on and its file until the list
  unmounts its row) and starts again when it is back. Everything on
  screen plays, up to fifty-six cells on an iPhone 16: each is a 32pt
  image of a few frames, and the list unmounts rows a couple of screens
  away, so no further limit was set. A failed animation keeps its still
  and is not asked for again in any cell while the picker is open; a
  cell that unmounts before its animation has loaded gives its place
  back. The queue moves on after the commit, so closing the picker or a
  search replacing the grid starts nothing, and it holds no timer (the
  list's own viewability timers go with it). Under Reduce Motion (iOS)
  or Remove animations (Android) only stills are drawn and no animated
  file is fetched. Adding and removing custom emoji is web's. A tap
  toggles that reaction as a quick one does, remembers it and closes
  the sheet, and a second tap while it is closing does nothing, on the
  quick row too. The sheet
  rises with the keyboard while the field has it; on Android that
  offset is unverified (the system's Modal may resize for the keyboard
  on its own, and then the sheet would rise twice). Copy link puts the
  message's link on the clipboard (`src/api/shareLinks.ts` over
  `core/shareLinks`, with the path web builds: the address the phone
  was given for the server, then `/s/<space>/c/<channel>?m=<message>`,
  a `/dm/` path for a direct message, and `?t=<root>&m=<reply>` for a
  reply that stays in its thread, so the browser opens the thread on
  it) and says "Couldn't copy the link" over the composer when the
  clipboard refuses. Web puts the instance's public address on its
  links instead, so a server added by its LAN address gives links
  others can't follow yet: keeping that address with the saved server
  is a follow-up. Delete message asks first, in the system's confirm,
  then `DeleteMessage`; the row goes at once (`deleted`, the same way)
  as the server's event makes it, and a root with replies stays as its
  placeholder when that event says so. What the server refuses is said
  in a line over the composer for a few seconds, with its reason. Quote
  in reply makes the message the composer's quote: the sheet closes,
  the row is ringed in the accent on the panel surface (the ring stays
  while the reader scrolls or puts the keyboard away), and the composer
  opens on the reply strip with the field focused and, once the keyboard
  is up, the row scrolled to the middle of what it leaves (once; a later
  keyboard leaves the list where the reader put it). The screen holds
  the quote by id, for this channel only, and reads the row from the log, so it goes, silently
  and with the draft kept, when the message is deleted or left as a
  placeholder; a second Quote in reply replaces it, and a send or
  Cancel reply clears it. The reply goes out with `reply_to_message_id`
  and lands as the server's row, which says "↳ Replying to NAME: the
  first words" over its byline, as web's row does (the server's
  preview, `core/messagePreview` on the strip; "a deleted message" once
  that is gone). A refused send puts
  the quote back with the draft, unless another was picked meanwhile,
  as web does. Edit message, on the reader's own, puts the composer
  into editing mode the same way: the sheet closes, the row is ringed
  as a quoted one is (labelled "Editing this message"), and the
  composer opens with the draft set aside and the message's words in
  the field, under a strip that says "Editing message" with an accent
  pencil and a round Cancel editing; Send is Save (a check in the same
  accent circle), and Attach is dimmed, since an edit changes words
  only. The screen holds the edit by id as it holds the quote, one of
  the two at a time: an edit begun drops a quote, Quote in reply ends
  an edit, and the message going (deleted, or left as a placeholder)
  ends it silently, the edited words dropped. Cancel editing or Save
  ends it with the set-aside draft back in the field. The field loads
  the message through core's `fromMarkdown`, its mentions as pills and
  its blocks as blocks, and Save writes `toMarkdown` of what it holds.
  Save with the words unchanged (the content as stored, or as the field
  writes it back) ends the edit with nothing sent; with
  none at all it is refused in web's words ("A message can't be empty —
  delete it instead.") under the field, the edit going on; otherwise
  `EditMessage` goes out and its answer merges like a send's, the row
  then marked "(edited)". A refusal keeps the edited words with the
  server's reason under them. The same message edited elsewhere
  meanwhile leaves the field's words alone; saving then replaces it,
  last write wins, as on web. Under a message its reactions are chips
  (`src/screens/Channel/Reactions.tsx`), each the emoji and how many,
  and a tap toggles the reader's own. A custom emoji's chip draws its
  image at the size of the emoji in the chip beside it, playing when it
  is animated and still under Reduce Motion, and is read as `:name:`.
  Removing an emoji restamps no message, so a reaction whose emoji the
  server's list no longer has is left out once the list has loaded;
  while it loads, the chip's image place is held empty, and a list that
  could not load leaves the name. Reply in thread opens the message's thread once
  the sheet has gone (below), an empty one on a message that has none
  yet. As on web it is only where the reader may start a thread
  (`core/permissions` `canStartThreads`: not in an announcement
  channel) and not on a reply also sent to the channel.
- Report message (a flag, above the deletes) sends the message to its
  space's moderators. It is on someone else's message or poll in a
  space's channel or thread, never in a direct message, on a
  placeholder or on another system row (`core/permissions`
  `canReportMessage`, web's and the server's rule), on the message
  menu and the poll menu alike, with no check of the server's version.
  It puts the report sheet in the menu's place, as More reactions puts
  the picker (`src/screens/Channel/ReportSheet.tsx`; the poll menu
  through `Sheet`'s `instead`), under the same scrim and card: "Report
  message", the five reasons of web's dialog (`core/reports`), Send
  report off until one is picked, an optional note of up to 500
  characters counted as the server counts them (`core/reports`), the
  line saying the space's admins will see the message and who reported
  it and that its author is not told, then Send report and Cancel. The
  sheet sits on the keyboard while the note has it, the buttons with
  it, the note scrolled into view. While `ReportMessage` is out Send
  report reads "Sending…" and a second press sends nothing. A refusal
  is said over Send report (`reportRefusal.ts`: the hourly limit and a
  message no longer there in web's words), everything chosen kept until
  the reason or the note changes; Cancel works while the request is
  out, and an answer after the sheet has gone is said over the
  composer. A moderator's Delete message closes any open report on it,
  on the server.
- Below the note, above the line saying who will see the report, the sheet
  has a checkbox row, "Also block <author>", off until ticked
  (`AlsoBlockRow.tsx`, test ID `report-also-block`). Unticked it is one
  quiet row set apart from the form, a dashed border, an empty mark and a
  block icon, with no explanation on screen (a screen reader gets a
  hint). Ticked it turns solid and danger-coloured and says inside it what
  a block does and where mobile undoes one (Blocked people on the You
  tab), in web's words but for that last sentence (`core/reports`), the
  fields scrolling so the whole row is in view; Send report turns the
  danger colour and reads "Send report and block" (`reportSent.ts`
  `sendLabel`; mobile's own wording). It is not there where
  there is nobody to block (`reportSent.ts` `alsoBlockShown`, `core/reports`
  `reportOffersBlock`: the author is blocked already, their account is
  deleted, or the message has none); a block list not loaded yet counts as
  nobody blocked. Send report sends the report first, and only once the
  server has it, with the box ticked, asks for the block, then tells what a
  block from the profile tells (the held block list, the Messages tab, the
  badges, the activity feed). It reads "Sending…" through both requests and
  takes no second press. The sheet then goes and the composer says "Report
  sent", with "<author> is blocked." or "Couldn't block <author>." after
  it when the box was ticked; a refused block leaves the report sent and
  the sheet gone. A refused report blocks nobody and leaves the sheet as
  filled in, tick included. The notice is also announced to screen
  readers (`announceForAccessibility`), and the box stays put while the
  sheet reads "Sending…". The sheet's fields scroll where the box and a
  large text size leave them no room, over Send report and Cancel.
- Report on a person's profile (the menu's flag above Block; the server's
  admins see it, not a space's moderators) puts the same sheet in the
  menu's place, under the menu's own scrim, as the message menu does
  (`src/screens/Profile/ProfileReportSheet.tsx`, through `MenuSheet`'s
  `instead`: no second modal opens while the menu's is closing). `ReportSheet.tsx` is the
  shared form: `MessageReportSheet.tsx` and `ProfileReportSheet.tsx`
  give it their words, what it sends and what its block does. The
  words are `core/userReports`: "Report <name>", "What is wrong?", and
  the lines saying the server's admins (by the server's name) will see
  who was reported and why, or will look at it, and that the person is
  not told; the test IDs start `user-report-`. It sends `ReportUser`
  (`api/reports.ts` `reportUser`); a repeat succeeds silently. The
  hourly limit and a person no longer there are said in web's words
  (`reportRefusal.ts` `userReportFailure`), anything else as the
  message report's refusals. The same "Also block <name>" box is in it
  (test ID `user-report-also-block`), and its block does what Block on the
  profile does (`useProfileActions` `blockNow`), leaving the conversation
  under it too, but 1.8 seconds late (`linger`) so the profile's
  notice, "Report sent. <name> is blocked.", is read before the screens
  go, its actions held busy meanwhile and the exit cancelled by an
  Unblock or by leaving; the profile (`ProfileNotice.tsx`) says "Report sent" the same way
  when the box is off or absent, and a report or block refused after the
  sheet has gone.

### Reports

A space's moderators (`messages.moderate`, its admins and owner) review
the messages members reported there on the Reports screen
(`s/[id]/space/[spaceId]/reports`, `src/screens/Reports`), web's Space
settings → Reports, Open, as a screen of its own, since mobile has no
Space settings (`docs/architecture/messaging.md` → Reports). Closed
cases are web's alone.

- The way in is the Reports button in the row under the space's name
  (`src/screens/Spaces/SpaceActions.tsx`): a flag, always there for a
  moderator, with the count on its corner while
  `Space.openReportCount` is above zero, which
  the server fills for a moderator alone. The count is the rail's
  list's, which ReportsChanged and MemberRoleChanged reload
  (`api/spaces.ts` `touchesSpaces`; a promotion or a demotion sends no
  ReportsChanged). A report's notification opens the same screen.
- The screen loads the space, its channels and its open cases together
  (`api/reports.ts` `loadOpenReports`, `ListMessageReports`, at most a
  hundred: a full page says "Showing the latest 100."), and again when
  it comes back to the front, on a pull, after each of the moderator's
  own actions, and, while it is in front, on ReportsChanged for the
  space, a role or a member removed in it, the space or one of its
  channels changed (the reader added to or taken out of a private one
  among them), a held case's message edited (while a request is out,
  any edit in the space), and Ready
  (`reportRules.ts` `reportsStaleAfter`; `useReports.ts`). Its title's
  pill says "Reports" over the space and how many are open.
- One card per case (`ReportCard.tsx`), newest first: the author, the
  channel (a lock for a private one: one in the reader's list, or one
  the server gave no way into) and when it was sent; the copy in a well
  (`ReportCopy.tsx`), drawn by `MessageBody` with no channel links, so
  nothing opens a channel from it (a web link in it that won't open
  gets an alert, "Couldn't open the link"), and its files' names; with
  `currentText` set, "As reported" and "As it reads now, edited since";
  a copy the retention sweep emptied says "This message is no longer
  kept on this server." and offers only Dismiss; then each reporter with
  the reason as a badge and the note (`ReportFilings.tsx`), or
  "Whoever reported this has since deleted their account." View in
  channel is there when the server sent the message's id, and pushes
  the channel opened at it (a voice room's chat on the room's screen); a private channel the moderator is not in
  says "You are not in this private channel, so there is no link to it."
- Dismiss and Remove message go through `ResolveMessageReport`; Remove
  asks first with the system's alert. While a case's action is out its
  buttons are off and a second press sends nothing; a refusal is said
  on its card, and the list is asked again either way. The last case
  closed leaves "Nothing is waiting for review." The sign-in ended, the
  reports no longer the reader's (`NotFound`, `PermissionDenied`) and
  the server out of reach are said in the list's place.
- Pin message pins the message to its channel, and Unpin message, on
  one already pinned, takes it off again. The item is where web puts
  the pin: in the channel (not in a thread), on a message that is not a
  reply, for a reader who manages channels (`core/permissions`
  `canManageChannels`). The held row takes the flag at once, at its own
  seq, so the `message_pinned` that follows replaces it
  (`core/channelScreen` `pinned`, as a reaction is taken), and a refusal
  puts it back and says "Couldn't pin" or "Couldn't unpin" over the
  composer with the server's reason. A pinned message says "Pinned"
  with a small pin over its byline (`MessageRow`), as web's eyebrow
  does, in a channel and in a thread alike; a screen reader hears it
  before the name.
- Pinned messages, in the channel's title menu, pushes the channel's
  pins (`s/[id]/space/[spaceId]/channel/[channelId]/pins`,
  `src/screens/Pins`): web's pins panel as a screen, for every member
  of a space channel (a direct message has no pins). The thread's
  floating header with a plain title, "Pinned messages" over the
  channel's name (a lock for a private one), and nothing at its right.
  The list is `ListPinnedMessages`, most recently pinned first, all of
  it (the server keeps at most fifty to a channel, so there are no
  pages). A row (`PinRow.tsx`) is laid out as a search result: the
  author's face, name and when (`core/dates` `shortDateTime`), the
  words as the channel draws them, cut off after three lines under a
  fade, a muted line per file, a poll or a delivered reminder as its
  preview line, and "Pinned by" whoever did after a small pin
  (`core/pins`, shared with web). A tap goes back to the channel under
  the list with `?focus=` naming the message, which opens around it
  and rings it, as a search result in that channel does: a dismiss to
  the one channel screen, never a second copy of it, so the list is
  gone and the title menu reaches it again. `?focusAt=` goes with it,
  different on every tap, so the same pin tapped again later is gone
  to again (the channel jumps once per ask, not once per message,
  `focusAsk.ts`; the search's rows send none, and the same result
  twice is still one jump). There is no unpinning here: that stays in the message's menu.
  The screen holds the channel's log too (`useChannelLog`), for the
  channel's name, the session, and the channel's own loss. While the
  list loads a skeleton stands in; an empty one says "Nothing pinned
  yet.", with where to pin for a reader who may; the sign-in ended,
  the channel gone and the server out of reach are said as the channel
  says them, the last with Try again. The list is asked for again
  whenever the screen comes back to the front and, while it is in
  front, on every `message_pinned` for the channel (the event carries
  the change, not the list, as web's panel treats it), when a message
  it holds is deleted (the server drops the pin with no event of its
  own) or edited, and on Ready after a reconnect (`usePins.ts`,
  `pinRules.ts` `staleAfter`). While a request is out, any message of
  the channel deleted or edited asks again, since the answer on its
  way may predate it; a vote on a poll, which is an update of its
  message and changes nothing a row shows, never does, as on web; a list already shown stays when
  such a request can't reach the server. Nothing in a row takes a
  touch of its own: a link or a spoiler in the words is for the
  channel, and a screen reader hears the row's one label. A
  notification tapped for the channel while its pins are in front
  goes back to the channel under them, as from one of its threads
  (`notifications/open.ts` `placeOf`). What it shows for what it
  holds is `pinRules.ts`. The call pill is not drawn on this screen,
  as it is not on the search's.
- Members, under it in the channel's title menu, pushes who is in the
  channel (`s/[id]/space/[spaceId]/channel/[channelId]/members`,
  `src/screens/Members`), for a space channel only. The same floating
  header, "Members" over the channel's name. A public channel lists its
  space's members (`ListMembers`, in the server's role order); a
  private one its own people (`ListChannelMembers`' ids, in the order
  they were added, joined with the space's members: `core/members`
  `channelPeople`, as web's People panel builds them;
  `api/members.ts`). They are drawn in web's members panel's groups,
  Online, Offline and Bots, each under a small heading with its count
  and a group of nobody left out (`core/members`, shared with web;
  `memberRules.ts` `memberSections`): someone on do not disturb is
  online, a bot is never either. The groups don't fold and there is no
  search. A row (`MemberRow.tsx`) is the person's avatar with their
  presence on its corner (`PresenceDot`; none for a bot), their name,
  "you" after the reader's own, a bot's mark, `@handle` under it, and
  at the right the role of anyone who is not a plain member, in web's
  badge and words (`core/permissions` `roleLabel`). A tap on a
  row pushes the person's profile (below), the reader's own included; a
  screen reader stops once on each and hears the name, handle, role and
  presence (`memberRowLabel`). Who is online is the
  socket's whole roster for the server (`usePresenceRoster`), so a
  dot, and the group a person is in, change as people come and go with
  nothing asked of the server. While the socket has no roster to give
  (the app back from the background, the socket dropped, a reconnect
  not yet answered) the screen keeps the last one it was given
  (`memberRules.ts` `shownRoster`), so the list does not fall to Offline
  and come back; only before any has been known is everyone under
  Offline with no dot. A group's heading is `GroupHeading.tsx`. The list is a `SectionList` of memoized
  rows keyed by user. It is asked for again whenever the screen comes
  back to the front and, while it is in front, on the events web's
  member queries go stale on: `member_joined`, `member_role_changed`,
  `member_updated` and `member_removed` for the space,
  `channel_member_joined` and `channel_member_left` for a private
  channel, and Ready after a reconnect (`useMembers.ts`,
  `memberRules.ts` `staleAfter`); never on presence. The skeleton, the
  sign-in ended, the channel gone, the server out of reach with Try
  again, a list already shown staying when a later request fails, and
  a notification tapped while it is in front are all as the Pinned
  messages screen's.
- A person's profile (`s/[id]/user/[userId]`, `src/screens/Profile`) is
  web's profile page as a screen, pushed from View profile in a
  conversation's title menu and from a row of the Members screen. Under
  the floating header: their avatar, name, handle and pronouns, their
  presence in words and their local time (`GetUserProfile` `time_zone`;
  nothing without one); Message and a button for the rest; their bio
  with its web addresses as links, one that nothing on the phone will
  open saying "Couldn't open the link" in the profile's notice; how
  long they have been on the
  server; and the spaces shared with the reader, with their role and
  joining date in each (`ListSpaces`, then one `GetMember` per space).
  The words and rules are web's (`core/tenure`, `core/bioLinks`,
  `core/profile`). The reader's own has Edit profile and Your notes in
  Message's place, and lists all their spaces; a bot has no Message, nor
  does an account an admin deactivated (`profileRules` `offersMessage`,
  with nothing more said of it); a deleted account has no buttons.
  The rest (`ProfileMenu.tsx`) is Copy mention, Report (a flag, in the
  muted colour, above Block; on someone else's profile that is not a
  bot's or a deleted account's, `core/userReports` `canReportUser`; see
  Reports, below), and Block or
  Unblock once the server's held block list
  (`src/blocks`, below) says which: neither is drawn before that list
  has loaded, and the profile asks for it only while it never has.
  Message opens the conversation, going back to it when the profile was
  opened from it (`dmId`); a block from there, or from a group's
  people (`overPeople`), leaves the conversation too, which the server
  hides from the reader. It is loaded each time the screen comes to the front and on the
  events about that person or the reader's spaces (`useProfile.ts`, `profileRules.ts`
  `staleAfter`). A notification tapped while it is in front is pushed
  over it.
- Who the account has blocked is held per server (`src/blocks`), at the
  root of the app inside the realtime provider
  (`BlocksProvider.tsx`; the rules are `store.ts`): the rows
  `ListBlockedUsers` returns, newest block first. A server's list is
  asked for when it is signed in to and on every Ready of its socket,
  which is how a block made on another device arrives (no event says
  one). A load that fails keeps what was held and the next Ready tries
  again; only the latest load asked counts. A block or an unblock made
  in the app is noted by the screen that made it (`useBlocks`
  `noteBlocked`, `noteUnblocked`: the conversation's title menu, the
  profile, the Blocked people screen, the report sheet's offer) and
  shows at once, a blocked person's row going first (the profile makes
  one with `blockedRow.ts`; the report sheet has the message's author)
  and an unblocked person's leaving; where the list
  has never loaded only the ID is held. The list is then asked for
  again and the server's answer stands; a load already out when the
  change was noted is dropped, so it can't put the old state back.
  A session's list goes when its server is forgotten or signed in to
  again. Screens read it with `useBlockedPeople(serverId)` (the rows,
  undefined before the first load), `useBlockedIds(serverId)` (a set
  that stays the same object while who is blocked does) and
  `useBlockedLoadFailure(serverId)` (what the latest load failed with).
- The server's custom emoji are held per server the same way
  (`src/customEmoji`, `CustomEmojiProvider.tsx` over `store.ts`, as
  web's one query, `docs/architecture/web.md` → Custom emoji): the list
  `ListCustomEmoji` returns, loaded as the session mounts and kept,
  asked for again on every Ready of its socket (which follows a
  reconnect) and on `custom_emoji_changed`; the phone keeps nothing a
  role changes, so a role change asks for nothing. A server from before
  custom emoji answers `Unimplemented` and has none. A load that fails
  keeps what was held; only the latest load asked counts. Screens read
  it with `useCustomEmoji(serverId)`: the list, `index` (by ID, null
  until the first load answers, so nothing is judged removed before
  then) and `failed` (the list never loaded and the latest try failed).
  `CustomEmojiImage.tsx` draws one with the session's bearer token. In a
  message's words, and in the composer's field, the native views draw it
  instead, from images `src/api/emojiImages.ts` loads for the whole app
  (`customEmoji/useEmojiImages.ts`; `docs/architecture/messaging.md` →
  The phone's rows, The phone's field). An animated one plays in a
  message's words, from a GIF `src/api/movingEmoji.ts` loads after its
  still, unless the phone asks for less motion
  (`src/hooks/useReduceMotion.ts`, which follows the setting as it
  changes); the composer's field shows its still.
- What a blocked person wrote is hidden by the app, from that list
  (`docs/architecture/permissions.md` → Blocks; the rule is
  `core/blocks.ts`, shared with web): nothing the server is asked or
  told changes, so the reader's marker, the badges and the counts are as
  they were and the blocked person cannot tell. On the channel screen
  and the thread screen of a space (not in a direct message or a group
  conversation, where a conversation with someone blocked is not shown
  at all), each message, poll or delivered reminder of theirs is a
  placeholder (`src/screens/Channel/BlockedMessage.tsx`, the `blocked`
  row of `core/grouping.ts`): a 44pt line, one button, with a muted
  circle and bar where an avatar goes, "Message from someone you
  blocked" in muted italics and Show; no name, avatar or time, one row
  for each message, and nothing on a long press. Their other system
  rows (joined, renamed, pinned, poll closed) and a deleted root's
  placeholder are as before. Show opens that one message as its own
  row, never run on from the row before, with a small bordered
  "Blocked" after its time (`BlockedTag.tsx`); its long-press menu is
  its usual one plus Hide message (`MessageMenu.tsx`, `PollMenu.tsx`,
  `ReminderMenu.tsx`), which puts the placeholder back. Which rows are
  opened is held by the screen (`src/blocks/useBlockedRows.ts`, the
  rules in `openedRows.ts`), since a list's rows come and go, in memory
  only: for the channel or the thread shown, and gone when the screen
  is left. A root of theirs keeps its thread's line under the
  placeholder, with the server's reply count, and the line leaves
  blocked people's faces out wherever it is drawn (`ThreadLine.tsx`);
  on the thread screen the root is a placeholder too
  (`src/screens/Thread/ThreadHead.tsx`). A jump to a hidden message (a
  reply's quote, a link, a search result, a pin) lands on its
  placeholder and rings it, and the viewer does not step through a
  hidden message's pictures. A block or an unblock, made in the app or
  arriving with a Ready's reload, redraws the open screens at once.
  Neither screen draws a row, or marks anything read, before the
  server's block list has answered (`useBlockedRows` `ready`), so a
  cold start never shows theirs for the length of a request; a load
  that failed counts as an answer and everything shows. Search results,
  the pins list, quotes of their messages, their reactions, the menu's
  card of an opened message, Activity and notifications are as before.
- Blocked people (`s/[id]/blocked-people`, `src/screens/BlockedPeople`)
  is pushed from the You tab, whose section named for the current
  server, between Servers and This phone, has the row "Blocked
  people" (under Reports, for a server admin: Reports for server
  admins, below), with the count once anyone is blocked and nothing before the
  list has loaded or for none. Under the floating header (the title
  over the server's name), one muted line says what a block does
  ("Their messages in channels are hidden from you, there are no direct
  messages either way, and no alerts from them."), then one card lists
  the held block list: each person's avatar, name and handle, a deleted
  account marked "(deleted)" as a message's author is, and Unblock
  (`BlockedRow.tsx`). Unblock asks nothing first, as web's list:
  `UnblockUser`, the button a spinner meanwhile and a second press
  ignored; then the row leaves, and the Messages tab, the badges and
  the activity feed are told as after a profile's Unblock. A refusal is
  one line under that row in the danger colour, until the next press
  there. "You haven't blocked anyone." stands in for an empty card. The
  list is asked for again each time the screen comes to the front and
  on a pull; before it has ever loaded the screen is a spinner, or
  "Couldn't reach" the server with Try again once that load has failed,
  and a sign-in that has ended (the socket, the list's load or an
  Unblock said so) says so with Sign in again in the list's place.
- Delete account (`s/[id]/delete-account`, `src/screens/DeleteAccount`)
  is pushed from the row "Delete account", in the danger colour, last in
  the You tab's section named for the current server. Under the stack's
  own header it says what stays and what goes, in web's words, then
  "This can’t be undone, not even by an admin." in bold and the danger
  colour; a server admin also sees the bots of theirs that still run,
  which deactivate with the account (`ListBots`, `api/bots.ts`;
  `core/botAccess` `botsGoing`), and the button waits until that list is in or has
  failed, and until the server has said how recent the sign-in is.
  That comes from the account's sessions (`ListSessions`,
  `api/sessions.ts`; `hooks/useRecentSignIn.ts`, with web's rule from
  `core/recentSignIn`): a sign-in too old for it (over 30 minutes, or
  past the session's `recent_until`) is said from the start, "Sign in
  again to confirm your identity, then delete your account.", with Sign
  in again in the button's place (`formFace.ts`), so nobody begins a
  delete the server would refuse; a timer turns the screen so when the
  window closes on it, unless a delete is out. The window is judged on
  the server's clock, from the answer's Date header, so a phone whose
  clock is wrong still agrees. With no answer, the button is offered and the
  server judges. "Delete my account…" asks again in a system alert ("Delete
  your account on NAME?", Keep my account or Delete, `confirmDelete.ts`)
  and calls `DeleteAccount` (`api/deleteAccount.ts`); while it is out the
  screen can't be left (no back button or swipe, Android's back
  ignored), and a delete the server took removes the server even if the
  screen has gone. The server's own refusal of a sign-in too old (its
  `stoop-confirm`, as at the email step) puts Sign in again in the
  button's place too, and so does a sign-in that has
  ended; any other refusal (the server's owner, its last admin) is said
  under the paragraph in the server's words. Signing in again comes back
  to Delete account, now with the button: Sign in again carries the
  screen's path (`/sign-in?server=…&back=/s/<id>/delete-account`,
  `useSignInAgain`), and the sign-in replaces to it rather than to the
  start, with the tabs under it (`withAnchor`), since a new session's
  screens mount afresh (`SignIn/landing.ts`, which takes only a path
  on the server just signed in to). Every other sign-in lands on
  the start as before. Once deleted, the server
  comes off this phone as a sign-out takes it (`useLeaveServer`, drafts
  and all), and the route's guard leaves for the next server or the
  start.
- Leave space is in the space's menu, a sheet behind the three dots
  beside the search in the pane's header on the Spaces tab ("Options
  for NAME" to a screen reader, as web's; `useSpaceMenu.tsx`, what it
  holds `spaceMenuRules.ts` `spaceMenuItems`). It is the menu's one
  item, in the danger colour, for everyone but the space's owner, whom
  the server refuses until ownership is transferred: the owner has no
  three dots. Picked, the sheet goes and a system alert asks ("Leave
  NAME?", `leaveConfirm`); confirmed, `LeaveSpace` is called and
  nothing changes until it answers, the three dots dimmed and taking no
  press meanwhile and a second leave of the space never sent. Once the
  server has taken it the space is taken off the rail at once
  (`reloads.ts` `withoutSpace`) and the rail's list reloaded, so the tab moves to the first space left, or to Add a
  space when there is none (`useSelectedSpace.ts`). The server tells
  the space `member_removed`, and this device is told the same without
  waiting for it (`spaceLeftEvent`, through `useLocalEvent`), which
  the rail, the pane, the badges and Activity (once it has loaded and
  knows the reader) reload on; the space's
  notifications, in any of its channels and threads, are taken out of
  the system's list (`src/notifications/clear.ts` `goneSpaceId`).
  Neither is done once the server has been signed in to again
  meanwhile. A call in one of the space's rooms ends as it does for
  someone removed: the server takes the account out of the room and
  the call ends without a notice. Refused, or the server not reached,
  "Couldn't leave the space" is said with the server's reason while the
  space's pane is still showing, and nothing has changed.
- Leave channel, last in a private channel's title menu, is web's
  People panel's: anyone in a private text channel of a space can
  leave it (`leaveRules.ts` `offersLeave`; web offers it in a private
  voice room too, whose chat has no title menu here yet). A public channel never has
  the row (the server has no leaving one), nor does a direct message
  or a voice room. It asks first in a
  system alert with web's words ("Leave NAME?", `leaveConfirm`), then
  calls `LeaveChannel` and waits for the answer, changing nothing
  until it has it (`useLeaveChannel.ts`): the menu stays open with a
  spinner at the row's right, the row busy and disabled to a screen
  reader, Pinned messages and Members dimmed and taking no press, the
  buttons, the topic and the ways to close the menu as they were, and
  a second press ignored, from this screen or another of the same
  channel in the stack. Once the server has taken it the menu
  closes and the screen goes back to where the reader came from.
  Refused, or the server not reached, the menu closes and "Couldn't
  leave the channel" is said over the composer with the server's
  reason, and nothing has changed; the app adds no rule of its own,
  so the last person in a channel may leave it, as the server allows.
  An answer that lands while another screen is over the channel's
  (the menu closed and a thread opened meanwhile) waits until the
  reader is back on it, then goes back or says the refusal; one for a
  channel the screen no longer shows, or after it has gone, does
  nothing on screen (`afterLeaveAnswer`). The server tells the
  reader's devices `channel_deleted`, as for a channel deleted, which
  is what puts the rest right: every screen holding the channel's log
  (the channel, its threads, its pins, its members) says it isn't
  available any more, the Spaces tab asks for the space's channels
  and the rail's badges again when it is next in sight, the badges
  are counted again, and the Activity tab's cards are fetched again.
  So that none of it depends on the socket, a leave the server took
  hands this device's listeners the same event itself
  (`leaveRules.ts` `channelLeftEvent`, `RealtimeProvider`'s
  `useLocalEvent`), always, since it can't know whether the server's
  has come; both arriving does nothing twice (the screens are gone
  already, and the reloads are asked for once more at most). The
  channel's delivered notifications, its threads' replies too, are
  taken out of the system's list (`notifications/clear.ts`, a channel
  read as `goneChannelId`). Neither is done once the server has been
  signed in to again meanwhile (`servers/sessionKey.ts` `sessionLives`):
  its ID would be another account's by then.
- In an announcement channel, someone who can't post there
  (`core/permissions` `canPost`) has a card in the composer's place
  saying so in web's words (`src/screens/Channel/PostingClosed.tsx`),
  and a menu with no Quote in reply or Edit message, both of which act
  through the composer; a quote or an edit begun goes as that starts,
  and an unsent draft waits on the device, back if posting reopens. They
  can still react, copy, and delete their own. Admins have the composer
  as in any channel.
- A one-to-one conversation with someone who has deleted their account,
  or whose account an admin deactivated (the other participant's
  `deleted` or `deactivated`, `readOnlyPartner.ts`), is read-only the
  same way: a card with a lock in the composer's place says "NAME
  deleted their account. You can still read this conversation.", or
  "NAME's account is deactivated. You can still read this
  conversation." (`AccountClosed.tsx`), and the menu has no Quote in reply or Edit
  message, nor Reply in thread; a thread there has the same card in its
  composer's place. Nor is anything else that writes offered there, which
  the server refuses: no reactions row or picker in the menu, reaction
  chips that only show, no voting on a poll or Close poll, no Going or
  Can't go on an event, no Edit or Cancel event. Copy, delete and the
  rest stay. A group with a deleted or deactivated account in it is
  unchanged, though a deactivated person is not offered as a mention
  there (`api/conversationMembers.ts`). Deactivating or reactivating
  someone sends `memberUpdated` to each of their spaces (space ID set)
  and to their own devices (space ID empty); a conversation partner who
  shares no space with them gets it with an empty space ID too. An open
  conversation loads its header again on any `memberUpdated` naming one
  of its people, whatever the space ID (`conversationPeople.ts`), so it
  turns read-only and back live in place, threads included.
- A root with replies has a line under it, as the server summarises the
  thread (`message.thread`; nothing is counted on the phone): the two
  who replied last, "N replies" in the accent, an "N new" chip while
  the reader has replies unread (neutral, or red and "@ · N new" when
  one of them mentions the reader), and "Last reply" with its time on
  the right (`src/screens/Channel/ThreadLine.tsx`). The line is one button
  ("4 replies, 2 new, open the thread"), and a root deleted while its
  replies live keeps it under its placeholder, as on web. It pushes the
  thread (`s/[id]/space/[spaceId]/channel/[channelId]/thread/[rootId]`,
  `src/screens/Thread`) over the channel: "Thread" with the channel and
  the space under it, the root at the top ruled off once nothing older
  is left to load, "N replies" (or "No replies yet"; one divider with
  the "New" line, "N replies · New", when that comes right under it,
  `src/screens/Thread/countLine.ts`), and the replies,
  each time with its day and no day lines, as web's thread draws them.
  It opens at the "New" line above the first reply the reader hadn't
  read, by their read marker in the thread as it was on opening
  (`core/channelScreen` `newAfter`), or at the newest reply when nothing
  is unread or they muted the thread (`core/threadUnread`
  `threadNewAfterId`, web's rule). When more is new than the newest page holds, it opens on the
  page around the marker, as a channel does (`api/openingPage.ts`
  `openingReplies`), or on its oldest page when the reader has never read
  it, whether or not they are in it. The list lands on the line as the channel's does (`useLanding.ts`),
  the page after the range loads as the reader scrolls down
  (`newerAsk.ts`), and their own reply brings the newest page back. The
  channel's button (`JumpToLatest.tsx`) is here too: while the reader is
  away from the newest reply, or the replies loaded stop short of it, it
  takes them there, and counts the replies that arrive out of view
  meanwhile by the channel's rules (`unseen.ts`), the thread's own read
  marker for the channel's. With the reader at the newest reply,
  the list is held there while replies arrive in quick succession,
  as the channel's is (`useEdgeHold.ts`). Opened on a reply, it opens on the
  page that holds it (the newest, or else the page around the reply) and
  lands on the reply, saying "Couldn't find that message" and opening as
  it would with none named when the reply is gone; a tapped
  notification or link for a reply in the thread already open lands on
  it there, loading the page around it when the range doesn't hold it,
  as the channel goes to a message. It marks the thread read
  (`MarkThreadRead`) while on screen with the app open, by the channel's
  rule and code (`readPass.ts`): whole, up to its newest reply, once the
  replies loaded pass the marker; in a thread never read, only once they
  reach the newest reply; and up to each new reply as it arrives with
  the reader at the newest. One that arrives while they are scrolled
  away reads nothing: it raises its notification (Notifications, below),
  and the thread stays unread until they are back at the newest. The
  count on the channel's line follows, as it does on a ThreadRead from
  another device, which may stop short of the newest reply too: what is
  left is counted from the replies held when they are all there, and
  otherwise the thread's root is asked for again and the line keeps its
  count until the answer
  (`channelEngine.ts` `askThreadLine`). A reply deleted while the line
  counts unread is settled the same way. A new reply's event carries
  only the shared half of the summary, so the reader's count moves on by
  web's rule (`core/threadUnread`, which web runs too): a reply by
  someone else adds to a thread the reader is in, or to any in a
  one-to-one conversation, unless they muted it. A
  read wins over a page read on the server before it: a marker that page
  puts back is moved again while the thread is on screen. A read that
  fails is asked for again, as the channel's, the next time something
  changes on screen (a reply, the reader coming back to it) or the
  socket is back, which loads the channel's header again
  (`src/screens/Thread/useThreadRead.ts`). After a reconnect's catch-up
  the channel's newest page, and each open thread's with its root, are
  asked for again, for reads and mutes made elsewhere meanwhile. The
  thread has the channel's composer (`inThread`): the pill reads "Reply
  in thread", and the card has "Also send to #channel" over the field, a
  checkbox (the whole line toggles it) that sends the reply to the
  channel's timeline too (`also_send_to_channel`); as on web each send
  clears it and a refusal sets it back. Sending is the channel's,
  `SendMessage` with `thread_root_id`, the answer merged as `sent`. A
  deleted root or an announcement channel takes no replies, and the
  composer's place says so in web's words (`core/threadReplies`); the
  menu there has no Quote in reply or Edit message, and a quote or an
  edit begun goes as the thread closes (web edits inline there; the
  phone can't yet). A send refused as not found with a root or a quote
  named asks for the channel's header before calling the channel gone,
  and with the channel there, a root the server no longer has is the
  thread gone. A long
  press on the root or a reply opens the channel's menu, without Reply
  in thread, as web's thread offers none; Quote in reply and Edit
  message act on the thread's composer (the menu, the quote, the edit
  and the refusal line are `src/screens/Channel/useMessageActions.ts`,
  the layout `ComposerDock.tsx`, both shared with the channel), and
  Copy link gives a reply the thread opened on it, as web's thread
  does. On the root's menu here, under Delete message, whoever moderates
  the space also has Delete thread (`src/screens/Thread/deleteThread.ts`:
  the thread's screen only, the root only, never in a direct message;
  `core/permissions` `canDeleteAnyMessage`, as web's thread panel
  decides it). It asks first in web's words ("Delete this thread?"),
  then `DeleteThread` with the root's id, awaited: once the server has
  answered, the held root becomes a tombstone with no summary
  (`core/channelScreen` `threadDeleted`, at the row's own seq so the
  root's `message_deleted` replaces it; the replies' tombstones come
  with the catch-up that event's seq asks for), so the channel shows
  nothing of it, and the screen closes back to the channel, still
  drawing the thread as it stood on its way out (`logWhileDeleting`;
  a thread someone else deletes shows as gone, as before). An answer
  that lands after the reader has left the thread closes nothing. A
  refusal
  leaves the thread as it was and says "Couldn't delete the thread"
  over the composer with the server's reason; a root deleted from
  under the confirm is not asked for again, as with Delete message.
  Nothing shows while the server is asked, and no flow covers it yet.
  A reply also sent to the channel says so under it in the thread
  ("Also sent to #channel"), and in the channel it has a line over its
  byline, "↳ replied to a thread:" with the root's author and first
  words, as web's row has it, which pushes the thread landing on that
  reply when it is among the replies loaded (otherwise the
  thread opens as usual). The bell at the right of the thread's header
  mutes it (Mute thread, then Unmute thread under the slashed bell), as
  web's thread panel does: `SetThreadMuted`, awaited with the bell
  dimmed, then the root's summary muted with its count cleared
  (`core/threadUnread` `mutedOverlay`, which web runs too), so a reply
  there counts as nothing new until it is unmuted (replying leaves it
  muted); a refusal leaves it as it was and says so over the composer.
  Another device's mute arrives as ThreadMuted and lands the same way.
  As on web the bell shows once the thread has replies, and under a
  muted channel it shows the thread muted by its channel and does
  nothing (the header follows ChannelMuted for that). A channel's
  header and a conversation's have the bell too (Mute channel, Mute
  conversation): `SetChannelMuted` through the channel's engine
  (`muteChannel`), awaited the same way; in a muted space it shows the
  channel muted by its space and does nothing.
- Search, at the right of the channel's header and before the thread's
  bell (in the header's capsule, `ScreenHeader.tsx`), pushes the space's search
  (`s/[id]/space/[spaceId]/search`, `src/screens/Search`): web's search
  page on the phone, with a header row of its own floating over the list
  (the native one is hidden), a round back button and the field in a
  pill of the same surface. The field arrives with `in:#channel ` for
  the channel it was opened from (`?c=`), and the keyboard up; the
  return key runs the search, and the server parses the query
  (`docs/architecture/messaging.md` → Search), so the words, phrases,
  `-word`, `from:`, `in:`, `before:` and `after:` are its. Two chips
  under the header act on the query that ran, or the field before one
  has: All channels drops every `in:` filter and This channel puts the
  channel's back, each running what is left (`core/search`
  `withoutChannelFilter` and `toggleInChannel`, shared with web, as are
  the words to highlight, which the phone's rows don't mark yet); the
  one the query satisfies is lit, a filter without the `#` or in quotes
  counting as the server reads it, and neither while it names another
  channel; at their right the count, "4+ messages" while older matches
  may still be out there. Rows come newest first: the author's face and
  name, "in #channel", the day (the time today), the words as the
  channel draws them (a link in them that won't open gets an alert,
  "Couldn't open the link"; one that reads as a message here is part
  of the row) and a muted line per file;
  reaching the end asks
  for the page before the last match while the server says there is one
  (`beforeId`), a page that failed is said under the list with a tap to
  ask again, and a new search drops the older pages. A tap pushes the message's channel with `?focus=` naming
  the message, which opens around it (the composer item above); a
  match in a voice room's chat opens the room on its Chat side
  instead (Voice, below). A
  refusal is said in the server's words, the rate limit
  and the timeout in core's (`SEARCH_REFUSALS`).
- A message's links get the cards the server fetched for them
  (`link_previews`), under its words and files, in the channel and the
  thread but not on the menu's card, as web's row draws them
  (`src/components/LinkPreviews`, with web's rules in
  `core/linkPreviews` and its values from `link-previews.css` through
  `theme/generated.ts`): the site, the title in the accent and three
  lines of description beside the accent bar, a squarish image as a
  thumbnail beside them and a wide one under them, or an image alone.
  The image is the server's copy from `/files` with the session, as an
  avatar is. A link to a message on this server gets that message's card
  instead, over these (below). A tap opens the link in the
  browser, saying "Couldn't open the link" over the composer when
  nothing on the phone will open it, and a long press is the row's. A
  link in the message's words that won't open says the same there
  (`MessageBody` `onLinkFailed`, which the row gives the cards'
  `openFailed`). The author, or whoever
  moderates the space, gets web's × on each card, which asks first and
  takes it off for everyone (`DismissLinkPreview`); the server's update
  for the message redraws the row. An edited message with files or
  cards says "(edited)" after them, as web's row does, rather than
  after its words.
- The first three messages on this server a message links to are shown
  as cards, as web's are (`src/components/LinkedMessages`, which ones by
  `core/linkedMessages`; the server's origins are the address the phone
  was given and the instance's public one, `src/api/instance.ts`): the
  author's face and name and the time, "Posted in #channel", the words
  on up to two lines and up to four images as small squares. There is
  none for a private channel, a space the reader isn't in, a direct
  message or a message that is gone. A tap anywhere on the card goes to
  the message (`useOpenLinkedMessage.ts`): on the screen in front when it
  is there, back to the channel under a thread, and otherwise its
  channel, voice room or thread pushed at it. The × is a preview card's,
  and dismisses every link to that message. A bare link to such a
  message, past the third too, reads in the words as "Casey Nolan in
  #general" after a speech bubble and goes where the card does
  (`MessageBody/useMessageLinks.ts`); a search result and a pin read it
  so too, with no card, and a tap on it there is the row's. The messages
  are held at the root of the app (`src/linkedMessages`;
  `docs/architecture/messaging.md` → Links to messages).
- On iOS the server's tabs are the system tab bar (`NativeTabs`,
  `src/app/s/[id]/(tabs)/_layout.ios.tsx`): Liquid Glass from iOS 26, SF
  Symbols for icons. Android keeps the drawn bar in `(tabs)/_layout.tsx`,
  with icons of its own. A screen reached by pressing a tab gets none
  of the layout's route params, so everything under a server reads it
  from `CurrentServer`.
- With more than one server saved, the server chip sits by the tab bar
  on all four tabs (`src/components/ServerChip.tsx`): the current
  server's tile and name, a badge for what waits on the other servers
  added up (the app icon's number less this server's, `src/alerts`), and
  a chevron up. It opens the server switcher, a sheet that rises from
  the same end of the screen and lists every server on the phone with
  its badge count or a sign-in that has ended, and Add a server. The
  sheet is as tall as its list up to three quarters of the window; past
  that it scrolls, title and Add a server with the servers. It is
  the only way to the switcher: the tabs have no server header. With one
  server there is no chip, the screens take its room, and a second
  server is added from You. Where it is drawn depends on the tab bar
  (`src/hooks/useServerChipRoom.ts`): from iOS 26 in the system tab
  bar's own slot over it (`NativeTabs.BottomAccessory`,
  `ServerChipSlot.tsx`), on glass, and
  the system counts it into each tab's safe area; on an older iOS, which
  has no slot, each tab's screen draws it as a row over its own foot, on
  top of the tab bar (`TabRowOverlay.tsx`), and pads its lists by
  the row's height; on Android as a row on top of the drawn tab bar,
  part of it, below the screen. The system tab bar is told never to
  shrink on a scroll, which would shrink the slot into it. In a voice
  call the call bar has the chip's place (Voice, below).
- Server info (`/server-info/<id>`, `src/screens/ServerInfo`) says what
  a saved server is and who runs it; web's is About this server in
  account settings. It opens from a server's long-press
  menu on the You tab (`src/screens/You/ServerMenu.tsx`: Server info,
  in the menu's plain style, over Remove in its danger one), and from
  the row's own action for a screen reader. The route is at the app's
  root, as `/theme` is, and takes the saved server's ID, so it works
  for a server other than the current one. The icon, name and
  description are the saved ones, so they show whatever the server
  answers. Under them, Server admins lists the people who run the
  server, the owner first, as the server lists them: the server tells
  a signed-in caller alone (`ListInstanceAdmins`), so
  `src/api/admins.ts` asks with that server's own session, and asks who
  is signed in with it. `instanceClient(origin, token)` in
  `src/api/clients.ts` carries the session as the chat and account
  clients carry theirs; called with no token, as the probe, sign-in and
  the identity refresh call it, it sends no credential. A row
  (`AdminRow.tsx`) is drawn as a row of the Members screen is: the
  avatar, the name, "you" after the reader's own, an Owner badge, the
  handle under it. Every row but the reader's own ends in Message
  (`useMessageAdmin.ts`), which asks that server for the conversation
  with that admin (a server admin can be messaged with no space in
  common) and opens it as a shared link to a conversation is opened:
  left as a tap for the server's layout
  (`notifications/OpenTappedNotification.tsx`), which closes Server
  info and pushes the conversation, swapping to that server first when
  the app is on another. As any tap, it waits ten seconds for that
  layout and is then let go: a server swapped to that stops at its terms
  gate shows no conversation, though the server has made it, and it is
  on the Messages tab after. Under the list a caption says who they are
  and, when any can be messaged, what for. A refusal (a block either way: blocked admins
  are still listed) is an alert in the server's words, and Server info
  stays. While the list loads the group holds a spinner; a sign-in to
  that server that has ended (no session kept, or the server saying it
  is over) says "Sign in to (server) to see its admins." with Sign in
  again, which pushes sign-in as the other ended-sign-in notices do;
  anything else (the server out of reach, a server from before the
  call, a keychain that won't give up the session) says "Couldn't load
  the server admins." with Try again.
- About (`/about`, `src/screens/About`) is about the app, not a server,
  so it is at the app's root, as `/theme` is, and opens with no server
  added: from "About Stoop", a text link at the foot of Welcome, and
  from the About row of the You tab's This phone, whose value is the
  app's version (`src/appVersion.ts`, the version in `app.json`). It
  says the app is by getstoop LLC, and that getstoop LLC does not run
  the person's server or see what is on it. "Contact getstoop LLC"
  opens the publisher's contact page in the browser
  (`Linking.openURL`), an alert saying "Couldn't open the link" when
  nothing on the phone will: the app holds no address to write to, only the
  page's, `CONTACT_URL` in `web/src/core/contact.ts`, shared with web.
  The page is in the website repository and is the Support URL of the
  store listings. A matter on a server is pointed to Server info
  instead. Terms of use pushes `/terms` (`src/screens/Terms`): the
  bundled terms through `TermsText`, to read, with nothing to answer.
  The last row is the version.
- The app tells the system it is light or dark as the theme is
  (`Appearance.setColorScheme`), so what the system draws matches. The
  navigator is told as well (its own theme, set in `src/app/_layout.tsx`):
  it puts light or dark on every navigation bar from that, whatever the
  system was told, and paints its colours behind a screen still arriving.

### Reports for server admins

A server admin (`GetMe`'s `role` is `InstanceRole.ADMIN`) reviews the
people members reported on the server's Reports screen
(`s/[id]/user-reports`, `src/screens/UserReports`), web's server
settings → Reports, Open. Closed cases and undo are web's alone.
Filing a report from a profile is not part of this screen.

- The way in is a Reports row on the You tab, first in the section
  named for the current server, above Blocked people, shown to a server
  admin always, even with nothing open. Its count is the open list's
  length (the server keeps no count) in the pill a server's count has,
  nothing at zero. A person report's notification opens the same
  screen.
- The list is `ListUserReports` (`api/userReports.ts`, open cases, at
  most a hundred: a full page says "Showing the latest 100."). The You
  row and the screen each hold their own (`useUserReports.ts`), asked
  for when they come to the front, and, while in front, on
  UserReportsChanged and Ready (`userReportRules.ts`
  `userReportsStaleAfter`); the screen also on a pull and after each
  action. The title's pill says "Reports" over the server's name and
  how many are open.
- One card per case (`UserReportCard.tsx`), newest first: the person
  (avatar, name, an owner or admin badge, a deactivated badge, handle
  and "Member since"), which opens their profile; each reporter with
  the reason as a badge and the note (the space screen's
  `ReportFilings.tsx`), or "Whoever reported this has since deleted
  their account."; then, when any count is above zero, one muted line
  of the last 90 days (`earlierReportsLine`: earlier cases by outcome,
  their reported messages by where each stands, always "their").
- Dismiss closes the case with no question. Deactivate account asks in
  the system's alert ("Deactivate @name?"), then `ResolveUserReport`
  deactivates the account and closes the case on the server; a notice
  at the foot says "@name is deactivated. The report is closed." A
  refusal (the last active admin) is the server's sentence on the card,
  and the case stays open. The owner's card, and an account deactivated
  already, offer Dismiss alone; the owner's says "The owner's account
  can't be deactivated." The empty list, an ended sign-in, the reports
  not the reader's (`PermissionDenied`, `NotFound`) and the server out
  of reach read as on the space's Reports screen.

## Realtime

While the app is in the foreground it holds the realtime socket
(`docs/architecture/realtime.md`) to every saved server, not only the
one on screen, so the person shows online wherever they are signed in
(`src/realtime/RealtimeProvider.tsx`). Each opens `/ws?client=mobile`
with the session as a bearer token, so the server announces them as
online on mobile while that is all they have open, and web draws a
phone in place of their dot. Going to the background closes every
socket at once, but for the server a voice call is on, whose socket
stays open until the call ends (Voice, below); the server's grace period
(`STOOP_PRESENCE_GRACE`) keeps a quick trip to another app from showing
them offline. For the sockets and a call's camera, `src/inFront.ts` says
what the background is: on iOS AppState's `background`, and on Android
the app's activity having stopped (`AppInFront.kt` in
`modules/stoop-call-service`). Android's AppState says `background` at
every pause, and a tap on a notification with the app in front is one:
the activity pauses for a moment, never stops, and nothing is closed. A
socket
reopens after a backoff when it drops. The session is read from the
keychain at each dial: a read the keychain refuses (it is closed while
the phone is locked, which the socket kept for a call can meet) is tried
again on the same backoff, and of the reads only one that finds no
session kept for the server stops the socket. The server pings a mobile socket
every 30 s, so one that has heard nothing for 70 s since it opened is
redialled at once, which is how a network that died without a close is
noticed. While the app is in front, each
socket tells its server the person is here (`active`): as it opens, on
coming back from the app switcher or a system sheet, and once a minute,
so that server sends no push to their other devices meanwhile. A voice
call on a server counts too, even while the app is not in front
(`src/realtime/activeReport.ts`). While someone writes in a composer, its
server is told they are typing there, in the channel or the thread, at
most every 2.5 s, and never for an edit, as web does
(`src/realtime/typing.ts`). Who else is typing on each server is kept
with who is online, each hint dropped a few seconds after it last
arrived (`src/realtime/typingHints.ts`, over `core/typing`), and all of
them when the socket closes. Each server is also told the phone's
time zone (`AuthService.ReportTimeZone`, the device's IANA name from
`deviceTimeZone`), for the local time on the person's profile, on the
rule web follows: every time its socket opens, and again when the app
comes back to the front in a zone other than the last one sent, which a
socket that stayed open would not say. A phone with no zone name sends
nothing, and a report that fails is dropped and tried again on the next
return or reopen (`src/realtime/timeZoneReport.ts`). Nothing is loaded
again when a report lands; the person's own profile shows the new time
the next time it comes to the front. A socket stops once its session has ended,
which it is told by close code 4001 on a live connection. A refusal at the
upgrade (HTTP 401) looks to React Native like any other close, so a dial
that never opened asks the server with GetMe: at once on a socket's first
dial, 30 s into a failure after a drop, then at most every 5 minutes, and
only the server's own `Unauthenticated` counts, so an outage just keeps
retrying. Either way
the screens on that server hear CredentialRevoked through `useServerEvents`
and show that the sign-in has ended. A sign-in to a server already
saved keeps its ID, and may be another account's, so it starts everything
held for the session before: its socket reopens on the new token, the
server's stack mounts again, a channel's log is a new
one, the old session is logged out, best effort, and the cached files go,
as on signing out (`session` in `src/api/servers.ts`). Who is in each voice room is
kept there (Ready, then VoiceStateChanged); a screen that needs other
events listens with `useServerEvents`. The Spaces tab's pane
reloads, after a moment's quiet, whenever one touches its space, as
when a channel is created, renamed, deleted or read, and its rail
whenever one touches any of the server's spaces or one comes or goes
(`api/channels` `touchesSpace`, `api/spaces` `touchesSpaces`). Both
reload only while the tab is in sight: under a pushed channel or behind
another tab a change is remembered and reloaded once on return, and a
reload that fails keeps what is shown
(`src/screens/Spaces/reloads.ts`). Each server's
Activity is held once, in its stack (`src/activity`): the open tab's
cards from ListActivityCards and what both tabs' badges show (flags),
loaded on opening, on coming back to the app, on Ready and on switching
tabs, and loaded again a moment after any event that may have changed
them (`activity/feed.ts` `refetchesActivity`: an item, a read marker
moving (the reader's own post from the app moves theirs and says so
first), a deletion, a mute, the reader's role or membership); nothing
is merged on the phone. The Reactions tab is no part of that feed
(`screens/Activity/useReactionCards.ts`): the screen holds what
ListReactionCards answers, at most 50 cards with no paging, asked for
when the tab opens and whenever it comes back into sight (the app from
the background, the screen from under a channel or another tab), on a
pull, and never on an event; a load that fails keeps what was shown.
Who a card names and which emoji it shows are web's rules
(`core/reactionCards`), a reaction whose custom emoji the server no
longer has is left out as under a message (`core/customEmoji`
`shownReactions`), and opening a card reads nothing. Picking it leaves
the feed's open tab as it was; that it is picked is the screen's own to
hold, and nothing saves it. The Activity tab's badge
is a dot: red for an alert on either tab, else the accent colour for a
thread's new replies (`activity/feed.ts` `activityBadge`; on iOS the
dot is drawn into the bell's icon, an image in its own colours
(`components/DottedBellImage.tsx`), since the system's badge can't be
drawn small or in a second colour and the bar draws a symbol in one
tint). The
Messages tab's badge is the unread messages in the
conversations, less the muted and closed ones, as web's DM pill counts
them (`core/dms` `dmUnreadTotal`). A server's total, for the app's
icon, is `core/alerts` `alertingTotal`: the spaces' counts plus the
Messages tab's. A store at the root of the app (`src/alerts`) holds the
two (`store.ts` `serverBadges`) for
every saved server, not only the one on screen, one loader per session
(`loader.ts`): it asks for the two lists on
opening, on coming back to the app and on Ready, and again, after a
moment's quiet, on any event of that server's socket that could change
a badge
(`api/alerts` `touchesAlerts`: a message anywhere, a marker moving,
Activity read here or elsewhere (ActivityRead), a mute, a deletion, a
space or a conversation coming or going, a space's settings changing,
as its voice switch drops or restores its voice rooms' mentions), and when
the Messages tab closes a conversation, or a conversation's own menu
closes it or blocks its person, which no event says. A load
that fails keeps the last badges, and a session that has ended holds
none and is asked no more. The two tabs read their own server's
(`useAlerts`), and the app's icon shows every server's total added up
(Notifications, below). The
switcher and You still ask the other servers the same two lists
themselves, as they open, for their
badges (`src/servers/useWaiting`). A channel screen reads nothing of
the feed: moving the reader's marker reads, on the server, the
activity it passes, and the red counts are of unread mentions and
replies, so they follow both the markers and Activity. A channel runs on
the channel log web's timeline runs on (`core/channelLog`,
`docs/architecture/realtime.md` → The channel log on the client): one
log for the channel, every row by id, merged by the `seq` the server
stamps on each change, so a page, an event and a catch-up can arrive in
any order and the higher seq wins. Messages created, edited and deleted
reach it as events (a deletion as a tombstone, which hides the row, or
leaves a placeholder for a root whose thread still has replies), an
event whose seq is not the next one marks a gap, and after a gap or a
reconnect the screen asks `ListChanges` from the position it holds,
page after page while the server has more, instead of fetching what it
holds again; rows below the server's retention floor go unless pinned.
The channel, and each open thread, holds at most 2,000 rows: paging older
past that drops the newest, so the range stops short of the newest
message or reply, and the jump button brings the reader back (above).
The header's rules (a rename, the member count, the events that mean the
channel is gone) are `core/channelHeader.ts`, and the screen's state
over both (the header, why the channel can't be shown, the "New" line's
marker) is `core/channelScreen.ts`, a reducer with its tests beside it.
The screens' own part is small: `src/screens/Channel/channelEngine.ts`
makes the requests and dispatches each answer and event to it, one per
channel, shared by the channel screen and a thread screen pushed over
it (`useChannelLog`, which holds it while a screen is mounted and lets
it go with the last), so a reply, an edit or a read lands once for both;
a thread screen opens its view on the thread's newest replies, or those
around the reader's marker (above), with the root fetched each time for
that marker and its unread count as the server has them, pages older and
newer ones, and closes the view as it goes. The screens (`src/screens/Channel`,
`src/screens/Thread`) mark read and draw the rows `core/grouping.ts`
groups (day lines, the "New" line, which message continues the one
before). A system message (a channel renamed, its topic set,
announcement mode switched, people added to a private channel or gone
from it) is a row of its own
(`src/screens/Channel/SystemRow.tsx`), in the wording
`core/systemMessages.ts` shares with web: a 16pt glyph for its kind in
the avatar column, the sentence in muted text with the people it names
and a renamed channel's new name in full ink (a deleted account marked
"(deleted)", as an author is), and the time in a right-aligned column
on its first line, so a sentence that wraps never strands it. Names are
plain text (the app has no user card). A row with a long list ("3
others") unfolds to every name on a tap anywhere on it, and folds again
on the next, with "Show fewer" after the names; a row with nothing to
fold takes no tap. A pin's excerpt, with a muted View after it, goes to
the pinned message when tapped: the channel engine's `jumpTo`, as
opening the screen at a message does, so a message the server no longer
has is said over the composer (deleting the message removes the row),
and a long press on the excerpt is never taken as a tap. A screen reader hears the row as one element, the sentence as it
is now drawn and the time, marked expanded or collapsed when it has a
long list, which its activate action (a double tap, with a hint saying
what it does) unfolds or folds; a pin row offers the jump as an action,
View message, and for a moderator any row offers the menu as another,
Delete. The glyph stays
centred on the first line at any text size. A long press opens a menu
only for someone who may moderate messages (`core/permissions`
`canDeleteAnyMessage`; being the row's author grants nothing, so it is
not the message menu): the row as a card over a sheet with Delete alone
(`SystemMenu.tsx`), which asks first in web's words ("Delete this line
from the channel?") and says "Couldn't delete it" over the composer
when the server refuses. Anyone else's long press does nothing. The
channel screen leaves out quiet rows of a kind the app does not know
before grouping, and compares the reader's marker with the newest row
that is not quiet (`readPass.ts` `newestToRead`): a quiet row marks
nothing unread, so marking the channel read for one would cost a call and
the refetches its `channelRead` brings for nothing. A system message recording the
reader's own action is not a send, so the activity feed does not treat
it as one (`ActivityProvider`); a poll and its closing row are not
quiet, and the server moves their author's marker, so those are.

A poll ([messaging.md](../docs/architecture/messaging.md#polls)) is a
system message on the wire but a card on screen: `core/grouping`
gives it a row kind of its own (`poll`, asked before `system`), and
`src/screens/Channel/PollRow.tsx` draws it as the design's 2.16 to 2.20
draw it: the author's face, name and time, the question with a Poll or
Closed badge, and the card across the row's whole width under them.
Each option (`PollOption.tsx`) has its share of the voters as a bar
behind it (which moves to a new share as votes change while the card is
up, a Reanimated transition of its scale over `tokens.dur`, not on first
draw and not under Reduce Motion), its text and count, and who chose it under them (the
reader first as "You", up to three named by display name, past that two
and "N others", after the first three faces); everything that is not
drawing is `core/polls`, shared with web. While the poll is open an
option is a radio (one choice) or a checkbox (several) to a screen
reader, read with its count and "your vote", and a tap sends the
reader's whole selection (`SetPollVote`; one choice moves or takes back
the vote, several adds or removes that one). Nothing is shown ahead of
the server: the option's edge goes dashed while the vote is out, the
card takes no other tap meanwhile, and the answer is merged as a send's
is (`sent`), since a vote that changed nothing has no event to settle
it (`pendingVotes.ts` holds the vote by poll, so a card the list drew
again still shows it). A refusal is said over the composer ("Couldn't
vote"). A screen reader hears "Voted for …" or "Vote for … taken back".
The foot says "No votes yet", how many voted (and "You can change your
vote" once the reader has), or who closed it and when; View votes opens
the votes sheet (`PollVotes.tsx`): every option with its count and the
people who chose it, the reader marked "(you)", following the votes as
they arrive and going with the poll. Closed, the card is the final
results: the reader's own vote ticked, the winner or each tied option
badged with its bar in the accent. A long press opens `PollMenu.tsx`:
the card over a sheet with Copy link, Pin message (where the reader
pins, never in a conversation), Close poll (its author, or a moderator
in a space; the one place mobile offers it), Report message (someone
else's poll in a space, as a message's, above) and Delete poll (the
same people as Close poll), each asking first where it can't be undone, in web's words;
no reactions, reply, thread, quote, edit or Copy text. A screen reader
reaches the menu from the question, one element with a Poll actions
action, open or closed, voted or not; the menu's card is cut at its
foot past 45% of the screen. Deleting takes
the poll's closing row from the reader's view at once
(`withOwnDelete`). The closing row is a system row ("closed the poll:",
the question and the outcome, from its own snapshot), whose View lands
on the card and rings it, and which a screen reader is offered as View
poll. Poll in the attach sheet, or
`/poll` in the composer (above), opens `PollForm.tsx`, a sheet that sits
on the keyboard: "Create a poll" and Cancel, the question, one option or
several directly under it, the options with "N of 10", Add option and a
remove button each (`PollFormOptions.tsx`), and Post poll on a strip of
the sheet's own under the fields, which fade into it (EdgeFade) while
they scroll under it; a field taking the caret is scrolled clear of the
fade, the last one with Add option under it, with web's
rules (`core/pollForm`): a field the server would refuse says why under
it, and Post is on only for a question and two options with nothing
wrong. While the request is out Post reads "Posting…" and the fields
are locked; it has no client deadline, as on web, since there is no
idempotency key and a create given up on while the server saved it
would invite a second. A refusal is said over Post with everything
kept; Cancel works while the request is out, and a refusal landing after
the sheet has gone is said over the composer, while a poll saved then
simply appears. The question takes the caret a moment after the
modal shows (autoFocus, in a modal on Android, focused it with no
keyboard), or the first option when `/poll` filled the question. The
form is held with the channel it was opened in, posts there, and goes when the screen shows another. The list follows
the new poll as it follows a send. A vote's `message_updated` does not mark the conversations,
channels or alerts lists stale (`touchesConversations`,
`eventSpaceId`, `touchesAlerts`), and a search result shows a poll as
its preview line, "Poll: " and the question as typed.

A time poll ("Find a time") is a poll whose options are times
(messaging.md → Polls). Find a time in the attach sheet, between Poll
and Reminder, or `/when` in the composer opens `TimePollForm.tsx`, a
sheet drawn as the poll's form: "Find a time" and Cancel, the question
(taking the caret unless `/when` filled it), one time or several
directly under it (`PollChoice.tsx`, shared with the poll's form;
several to start), then "Times" with "N of 10", a row per time with its
date and time fields and a remove button (off at two), Add time (off at
ten), and the line naming the reader's zone ("Times are in your time
zone: New York (GMT−5). Everyone sees them in their own.",
`zoneLabel`: the offset the picked times are at, none when they sit
either side of a clock change, today's while none is picked), all in `TimePollSlots.tsx`; then Post poll on the strip
the poll's form has. Each row's fields are the reminder's
(`ReminderDateTime.tsx`, `compact`): the system's pickers, bounded by
day from today to a year ahead (`slotBounds`); a row shown empty opens
nothing by itself, and on iOS only one picker is open across the rows,
opening another closing the one before; on Android each is the
system's dialog. The state and the rules are `core/timePollForm`,
shared with web: a row this device's clock reads as gone by, more than
a year away or the same minute as an earlier one says so under it,
judged again every 15 seconds and once more as Post is pressed. The
request sends each picked time as an instant by the device's zone rules
(`CreatePoll` `times`, never with `options`: `createTimePoll` in
`api/polls.ts` and the channel engine); posting, Cancel and refusals are
as on the poll's form. The card takes a calendar for its mark, says
"Your time zone: …" under its kind line, and words each option as its
time in the reader's zone and locale (`pollResults` `label`), in its
screen reader label, the votes sheet (`optionLabel`) and the "Voted
for …" announcement too. A time gone by while the poll is open is
dimmed and badged Passed (", passed" to a screen reader), and still
takes votes; that is worked out as the card draws, with no timer. The
closing row names a winning time with `slotPhrase`, shared with web.

An event ([messaging.md](../docs/architecture/messaging.md#events)) is a
system message on the wire and a card on screen, as a poll is:
`core/grouping` gives it a row kind of its own (`scheduledEvent`, asked
before `system`), and `src/screens/Channel/EventRow.tsx` draws it as the
mockup does: the author's face, name and time, the title after a
calendar with a tick and a badge for where it stands (Event, Happening
now, Ended, or Cancelled with the title struck through), and the card
under them (`EventCard.tsx`): when it is, in the device's zone ("Fri 11
Dec, 8:00 PM – 10:30 PM"); where (`EventPlaceLine.tsx`): a voice room by
its name with "voice room" after it, found among the space's rooms the
channel's header holds (`rooms`, kept current by the channel events),
or "A private room" for one the reader can't see or while the space's
voice is off; an in-person place after a map pin, which opens the
phone's maps app searching for it; a link without its scheme in the
accent, which the system opens; or "No place set" once its room was
deleted; then the details as typed and who is going ("You and 3 others
are going", up to three faces). Everything that is not drawing (the
live window, an hour when there is no end; where an event stands; the
reader's answer; the line of who is going) is `core/scheduledEvents`,
shared with web, and where it stands is read from the minute clock
(`useMinuteClock`), so the card turns to Happening now and to Ended as
the minute turns. While it takes answers (upcoming or happening) the
buttons (`EventButtons.tsx`) are Going and Can't go, the reader's own
ticked and in the accent, and Add to calendar; while it is happening a
full-width "Join {room}" above them pushes the voice room as its row on
the Spaces tab does, or "Open link" opens a link. A press on an answer
sends it (`SetEventResponse`, the channel engine's `respond`); pressing
the reader's own takes it back. As with a poll's vote nothing is shown
ahead of the server: the button's edge goes dashed while the answer is
out (`pendingAnswers.ts`), the card takes no other answer meanwhile,
and a refusal is said over the composer ("Couldn't answer"; a server
without the call, saved before the minimum below rose, says it needs an
update). Add to calendar opens the device's own new-event screen
filled with the title, the start, the end (an hour after the start
when there is none), the location and the details. The location is an
in-person place's text, a link itself, or for a voice room the reader
can see the room's channel link, the one its Copy link gives
(`api/shareLinks` `channelLink`), with "In the {room} voice room" above
the details; a room the reader can't see, or any room while voice is
off, gives no location and no room line (`addToCalendar.ts`, `createEventInCalendarAsync` from
`expo-calendar/legacy`, a native module, so a build on the phone needs
`make mobile-ios` or `make mobile-android` again; `eventPlace.ts`
`calendarEntry`): the
system's sheet on iOS, the calendar app's screen on Android. The app
reads and writes no calendar itself, so it asks for no calendar
permission. Prebuild applies `expo-calendar`'s own config whether it is
listed or not: on Android that declares READ_CALENDAR and
WRITE_CALENDAR, which `app.json` takes out again (`blockedPermissions`);
on iOS it adds only the usage strings for calendars and reminders,
which nothing shows. Apple's upload check wants them in a build that
links the calendar code, so they stay, and `app.json` lists the plugin
to give them our own words in place of the package's ("Allow Stoop to
access your calendars"); `expo-secure-store`'s Face ID string, which
nothing shows either, is worded there the same way. It works
with no prompt on iOS 17 and later and on Android. On iOS 16 it is left
as is, by the operator's decision: the sheet refuses without the full
permission, which the app does not ask for, so there it says "Couldn't
open the calendar", as a phone with no calendar app does. A long press
opens `EventMenu.tsx`, the card over a sheet with Add to calendar (while
it takes answers, opened once the sheet's modal has been dismissed:
`Sheet` `afterDismissed`, since on iOS a system sheet presented while
the modal is still going is torn down with it), Copy link, Pin message
where the reader pins, Edit event for its creator while it takes
answers, Hide message on a blocked person's card they opened, Report
message on someone else's, then under a rule Cancel event for its
creator or a moderator while it takes answers, and Delete event for a
moderator whatever its state, or its creator once it has ended or been
cancelled (`core/scheduledEvents` `eventPermissions`, shared with web).
So the creator of an
upcoming event sees Edit and Cancel and no Delete, which the server
refuses them, and a moderator who is not the creator sees Cancel and
Delete and no Edit. Cancel asks first ("The card stays, marked
cancelled, and everyone going is told.") and sends `CancelEvent` (the
channel engine's `cancelEvent`; the cancelled card is merged as a
send's answer, the line saying so arrives as a message); Delete asks
first too, and for an event still open says nobody is told and that
cancelling tells people. A refusal of either is said over the composer.
A screen reader reaches the menu from the title, one element with an
Event actions action.

Event in the attach sheet, or `/event` in a space's text channel, opens
`EventForm.tsx`, a sheet drawn as the poll's form: "Create an event"
and Cancel, the title (the words after `/event`, or empty and taking
the caret), when (`EventTimeFields.tsx`): Starts, a date and a time on
the reminder's fields (`ReminderDateTime.tsx`, the system's pickers),
from today to a year ahead and opening only when tapped, then "Add an
end time", which shows Ends (from the start's day to seven days on,
its date's picker opening at once) with Remove beside its label; on
iOS one picker is open across the two, and a date picked with no time,
or the other way round, says "Pick a date and a time." once its picker
is closed. The end's pickers open on an hour after the start
(`ReminderDateTime` `defaultAt`; the reminder's and a time poll's open
on the next whole hour, as before), so its day is the start's. Then
where (`EventPlaceFields.tsx`): Voice room, In person or Link as three
segments of one control (`Segmented.tsx`, which the polls'
one-or-several now draws with, unchanged; with three segments it keeps
to one line, with tighter sides and no tick, so "Voice room" fits a
375-point phone), and under it the one field
for that kind: the voice room (`EventRoomPicker.tsx`, a field naming
the room that opens the rooms as a list under it; the rooms are the
space's voice rooms the header holds, through `core/eventForm`
`eventRooms`: public rooms for a public channel, any the reader can see
for a private one, none while the space's voice is off), the place as
text after a map pin, or the link after a link mark, with the URL
keyboard. Then Details (optional, a few lines), the line saying who
will see the event (the whole space for a public channel, the
channel's members for a private one), and Create event at the foot on
the strip the poll's form has. The first room the event may use is
chosen for the reader; with none, a new event starts on In person. The
rules are web's, shared (`core/eventForm`): a problem is said under its
field, at once for one typing can't mend (too long, a start gone by),
otherwise once the field is left or the main button is pressed
(`eventFormRules.ts`), so a link that is not one says "Enter a web
address starting with http:// or https://." once the field is left.
The button looks dimmed while anything is wrong; pressed then, it
says every problem, scrolls to the first and sends nothing. The times
are judged again every 15 seconds and as the button is pressed. It
sends `CreateEvent` (`api/events.ts` `createEvent`, with no client
deadline, as a poll's create has none, and the channel engine's
`createEvent`, merged as a send's answer, the list following it as it
follows a send). While it is out the button reads "Creating…" and the
fields are locked; a refusal that names a field (`eventFieldOf`) is
said under it, any other over the button, everything kept, and a
server without the call says "This server needs an update first.".
Cancel, posting from the channel it was opened in, and a refusal after
the sheet has gone are as on the poll's form (`useEventForm.tsx`).

Edit event opens the same form once the menu has gone, headed "Edit
event" with Save, holding the event as it stands (`core/eventEdit`
`eventFormOf`) and judged by `checkEventEdit`: a start left as it was
is not judged again, and a changed end must leave the event not yet
over. Once the event has started, its start's fields are shown but
locked, with "It has started, so the start can't change." under them;
taking the end away from a live event that would then already be over
says so under Add an end time. An event whose voice room was deleted
opens on Voice room with "No place set" chosen and first in the room
list, and no room is chosen for the reader: a save keeps it placeless
unless they pick a place (`placeless`, `eventUpdate` sends no place).
It sends the whole event (`UpdateEvent`, `eventUpdate`; the card that
comes back is merged as a send's answer, and a change line, when the
time or place changed, arrives as a message); a save that changes
nothing just closes (`sameEvent`). An event by someone the reader blocked is a
placeholder as their poll is (`core/blocks`); its start and change
lines stay shown. Those lines are rows of their own (`EventLineRow`,
`eventLine` in `core/grouping`), drawn at a delivered reminder's size
in the words `core/eventLines` gives both apps: a calendar in the
accent, "Event starting", "Event changed by Ana" or "Event cancelled by
Ana" and the time, then the title with where it is or what it is now,
and View event, which goes to the card. A start line in a voice room
the reader can join has Join under it while the event is happening
(`startLineLive`: the card when the screen holds it, else the line's own
times as the change lines posted after it leave them), which opens the room as the card's
Join does. A long press is a system row's: Delete, for a moderator. An answer's `message_updated` does not mark the
conversations, channels or alerts lists stale, and a pin's row and a
search result show the card as its preview line, "Event: " and the
title, after the same calendar with a tick.

A space's events are listed on its Events screen
(`s/[id]/space/[spaceId]/events`, `src/screens/Events`), web's Events
page as a screen pushed over the tabs, opened by the Events button (the
calendar with a tick) in the row under the space's name on the Spaces
tab, which everyone in the space has, between Mute space and Reports.
Its floating header's pill says "Events" over the space's name. The
screen loads the space, its channels, `ListEvents` and who the reader
is (`GetMe`, for the ticks) together (`api/events.ts`
`loadSpaceEvents`: the cards of events happening now or to come, not
cancelled, in the channels the reader can read, earliest first, at most
a hundred). The space's channels are asked for here
rather than taken from the Spaces tab, which holds them only while its
pane is in sight and keeps them current only then. The cards are put in
Happening now, This week (starting within the next seven days) and
Later by the minute clock (`core/eventList` `eventGroups`, web's Events
page's rules, as are the row's tile and time), so an
event moves up and leaves the list as the minute turns; past events are
never listed. A row (`EventListRow.tsx`) is a card as an Activity row
is: a date tile with the start's weekday and day (green while it is
happening), the title, the time in the device's zone ("Started 6:30
PM · ends 7:30 PM" while it is on, only the times this week, the day
too later on, the tile having no month; never cut short), the place
(beside the time while both fit, under it otherwise) as the event's
card words it (a
voice room by name, "A private room" for one the reader can't see or
while the space's voice is off, an in-person place, a link without its
scheme; nothing once its room was deleted), the channel (a lock for a
private one) and how many are going, and a tick in the accent when the
reader is going. A press opens the channel at the card, ringed, as a
report's View in channel does; every action is on the card but one:
on the reader's own row, while the event is upcoming or happening
(`core/scheduledEvents` `eventPermissions` `edit`), a long press opens
a menu (`EventRowMenu.tsx`, the row over a sheet) with Edit event,
which opens the card's own form in edit mode once the sheet has gone
(`EventEditForm.tsx`: the start locked once it has begun, a save that
changes nothing just closing, the rooms the space's by the channel's
rules, all from what the screen loaded); a screen reader has Edit
event as an action on the row. A save asks the list again at once; one
refused after its form began to go is said in an alert once the form,
and the menu or another form if one is up by then, has gone
(`hooks/useSheetNotice.ts`).
Anyone else's row has no long press. A row happening now in a room the reader can join
has a Join button that pushes the room, as the card's Join does (a live
link has no shortcut: the card's Open link is a press away). Under the
list, and on its own after "No upcoming events." when there are none, a
note says the list holds events from public channels and the private
ones the reader is in, and that one is added from a channel's plus
button. The list is asked for again on a pull (one that can't reach the
server keeps the list and says "Couldn't reach" its host, once the menu
or the form has gone if one is up: `hooks/useSheetNotice.ts`) and, a moment after a
burst, on a card posted, answered, edited, cancelled or deleted in the
space, the space or its channels changed, a member removed and Ready
(`eventListRules.ts` `eventsStaleAfter`, `useEvents.ts`); one owed while
a channel opened from it covered the screen is asked once on coming
back. A server saved before the minimum rose answers Unimplemented and
the screen says "This server needs an update first."; the sign-in
ended, the space no longer the reader's and the server out of reach
are said in the list's place.

A reminder ([messaging.md](../docs/architecture/messaging.md#reminders))
is set from Reminder in the attach sheet, under Find a time, or `/remind` in
the composer (above), which opens `ReminderForm.tsx`, a sheet drawn as
the poll's: "Set a reminder" and Cancel, where it posts, the text (the
words after `/remind`, or empty and taking the caret), and When
(`ReminderWhen.tsx`), one choice of the four presets, each with the time
it lands on by this device's clock, worked out again every 15 seconds,
and "Pick a date and time", which shows a date field and a time field
(`ReminderDateTime.tsx`) that open the system's pickers
(`@react-native-community/datetimepicker`, a native module): on iOS in
the sheet under the fields, the calendar for the date (the wheels with
large text) and the wheels for the time, one at a time; on Android the
system's dialogs, the date's going on to the time's when no time is
picked yet. Nothing is chosen at first, and Set reminder is on with
text and a preset or both a date and a time.

The text takes mentions as the composer does. A @handle or #name being
typed opens the composer's own mention list (`useMentionQuery`,
`MentionList.tsx`, the same candidates the composer offers there) right
under the field, inside the sheet, so it sits over the keyboard; as it
opens the fields scroll to put the text's field at their top. A tap
picks, as in the composer. No list opens in code or a spoiler still
open (`insideCodeOrSpoiler` in `core/reminderText`, shared with web),
since the server keeps a token there as words. A mention handed over
right against a word or another mention gets a space between them, so
it reads back as the same handle (`openingForm`, the same file). The field stays a plain one-line field, so a
mention in it reads as its `@handle` or `#name`, never a token: the
mentions picked are kept beside it (`reminderMentions.ts`), and as Set
is pressed `withTypedMentions` (core, web's form uses it too) makes
each handle typed in full its token, the latest pick of that handle
first, else the one person, group or channel that has it. A pick is
what tells a person from a group that shares a handle. The words after
`/remind` arrive with the composer's mention tokens kept (`parseCommand`,
the command `keepsMentions`; a handle typed in full is already a token by
then) and open through `openingForm`: each shown as its handle, kept as
picked, so a group pill whose handle a person shares, or a pill pressed
against a word, sets the mention it was. The 200 counts a mention as the `@handle` or `#name` it shows
(`reminderTextLength`). The rules are web's
(`core/reminderForm`): a picked time this device's clock reads as gone
by, under a minute or over a year away is a caution in words under When
that stops nothing; the request is made as Set is pressed and names the
preset, or the picked wall-clock time, with the device's IANA zone
(`deviceTimeZone`), never an instant; the server's refusal is said on
the field it is about, or over Set. Cancel works while the request is
out, and either answer is still said. Once the server has it, a notice
over the composer (`ReminderNotice.tsx`, in ComposerDock's `standing`
place, under the mention and command lists) says when, from the
server's answer, with Undo, an icon button: it goes after about six
seconds, not while touched or while Undo is out, and is read out once;
Undo calls `DeleteReminder` and then says "Reminder removed", or that
the reminder was already posted (not found on a first try) or is no
longer waiting (after a failed one), or that it couldn't be removed,
with Undo kept. Moving to another channel takes the notice away. An
answer that comes after the screen moved names where it posts; one
that comes when the channel screen is covered or gone is a system
alert naming the place, with no Undo; a late refusal is said over the
composer, or as an alert when the screen has moved on.

A delivered reminder is a row of its own (`ReminderRow.tsx`, kind
`reminder` from `core/grouping`, never run on from its neighbours): a
bare bell in the accent where an avatar goes, "Reminder from" the name
and the time, and the text under it at a message's size as typed: not
Markdown, and an address is not made a link, but each mention token the
server kept in it is drawn as a message's mention (`tokenLine` in
`components/MessageBody/lines.ts`, core's `parseTokens`, then
MessageBody's `Paragraph`): a
pill, the reader's own filled, `@channel` and `@here` when the row
carries them, a channel link that opens the channel. A screen reader
hears each as its words. A long press opens `ReminderMenu.tsx`: the row
as a card, Copy text (each mention as its `@handle` or `#name`;
"Couldn't copy the text" over the composer when the clipboard refuses), and
Delete for the person who set it and, in a space, a moderator
(`mayDeleteReminder`), asking first in web's words; nothing else. A
search result shows one as a bell and "Reminder: " and the text, each
mention as its handle (`reminderPreview`). The conversation list words
one the reader set as "You: Reminder: …" (`dmPreview`, shared with web;
the list item does not say which kind a message is), and the Activity
row lights the reader's handle in one as in a message's preview
(`splitPreview`).

Sending is send-then-merge, as on web: the
composer clears the draft, awaits `SendMessage`, and the answer's row is
dispatched as `sent` and merged by seq like an event's (the socket's
copy usually lands first; either order leaves one row). There are no
pending rows in the model. A refusal puts the draft back ahead of
anything typed since, with the server's words under the field, and
pressing Send again is the retry. A permission refusal (a block, an
announcement channel) is one of these: it leaves the screen as it is.
While the send is out its words are held on the device apart from the
draft (`core/drafts.ts`, the `sending` slot), so a refusal after the
screen was left joins them to the stored draft, there on return, and a
send the app died during comes back as a draft once it has had its time
(`SEND_STALL_MS`, which is also the send's timeout).

## Notifications

Each activity item a saved server's socket delivers while the app is in
front (ActivityItemCreated: a mention, a reply, a thread's reply, a
direct message, a report for a moderator) is shown as a system notification, a banner with the
default sound that stays in the notification list
(`src/notifications`, `expo-notifications`, a native module with a
config plugin, so a build on the phone needs `make mobile-prebuild` and
`make mobile-ios` again). Every saved server rings, not only the one on
screen (`NotificationsProvider.tsx`, one listener per session inside
the realtime provider). Only the live event rings: what the feed loads
after a reconnect is history. Tapping one opens its message, and
reading what one points at takes it out of the list. On iOS the app's
icon carries one number, what waits on every saved server. In the
background, or with the app closed, the same notification arrives as a
push (below), in a build with a relay set. The exception is the server
of a voice call going on in the background: its socket is still
open, so it sends this phone no push and the app raises the notification
itself, as in front.

- What it says is `content.ts`: the title is who and what ("Priya Shah
  mentioned you", core's `activityVerb`), a direct message's just its
  sender; the subtitle where, nearest first ("#general · Neighbours ·
  Elm Street"), with the space only when the account is in several and
  the server only when several are saved; the body the server's
  preview. Its identifier is the server's ID and the entry's key
  (`core/activity` `activityEntryKey`), so a conversation or a thread
  holds one notification, each message replacing the last (a reply in
  a direct message's thread is the thread's, not the conversation's,
  unless it was also sent to the conversation),
  and a mention or a reply is its own. Its data (`NotificationData`) says
  where it points, the one shape a tap reads, a push's included, every
  field required. So a notification still in the list from before an
  update that added one (`inChannel`) isn't cleared by a read or by
  signing out, and a tap on it only opens the app. A
  report reads "Bea Marsh reported a message" with the space as its
  body, the server as its subtitle only when several are saved, and
  never the message's words; its data has the space and no channel or
  message, and a tap opens that space's Reports (`open.ts`). A person
  report, to a server admin, reads "Bea Marsh reported a person" with
  the server as its body and no subtitle, never the person reported,
  whatever the switch, to keep their name out of the system's store of
  notifications; its data names no space, channel or message, and a tap
  opens the server's Reports.
- The names come from lists kept per session (`places.ts`), asked for
  when an item first needs them and once more for a channel made since;
  a notification waits two seconds for them at most, then goes out
  without.
- Nothing rings for what the server stamped muted, what is already
  read, or what is being read as it arrives (`quiet.ts`): a channel's
  or a conversation's arrival while that screen is in front, a thread's
  reply while that thread is, asked again once the names have landed.
  That holds only for what the screen reveals (`reveals.ts`, by
  what the read rule counts as seen): the reader at the newest message,
  or the message already seen. One that lands out of view, counted on
  the jump button, rings as it would from another screen, and its
  notification goes once the marker passes it.
  A thread's reply still rings over the channel or conversation it is
  in, except one also sent there: that landed in both, so it is quiet
  where either screen reveals it, in a space as in a direct message. The channel and thread screens say when they are the place
  on screen (`focus.ts`).
- Do not disturb holds a server's banners (`src/dnd`; `quiet.ts` takes
  it as the arrival's `held`, a plain answer a push handler can give
  too): while the phone's switch is on, or while that server's own
  account says so, set from another device. Only the banner is held:
  the activity list, the tabs' badges and the icon's count on. The
  switch is on the Notifications screen (`/notifications`, from the You
  tab's This phone, `src/screens/NotificationSettings`), whose row on
  You reads "Off" while the system's permission is refused (below),
  else "Do not disturb" while it is on. It follows the desktop
  app's (`docs/architecture/desktop.md` → Do not disturb): one switch
  for every saved server, kept on the phone in the keychain with its
  end, on for 1 hour, 3 hours, 1 day, 1 week or Never expire (web's
  list, `core/doNotDisturb.ts`), counted from the tap; flipping it on
  starts at 1 hour. Moving it calls `SetDoNotDisturb` on every saved
  server, on with the same end or off, and a server whose socket says
  Ready while it is on (a launch, a reconnect, a later sign-in) is set
  on too. Nothing but turning it off tells a server off: starting the
  app, connecting and an end passing send nothing, or they would clear
  do not disturb set from another device; past its end the switch
  reads as off (the store says when, and again as the app comes back
  to the front) and each server ends its own. A call that fails leaves
  that server as it was, says nothing on screen, and is made again at
  that server's next Ready while the switch is on. A server is sent
  one call at a time and then only the newest that waited, so two
  quick changes land in order. What a server's
  account says is read as its socket says Ready (GetMe, or the answer
  to the call that set it) and kept by DoNotDisturbChanged, its end
  passing included (`store.ts`).
- What this phone alerts about is the screen's "Alert this phone about"
  section (`src/alertPrefs`), for every server on it and kept on the
  phone alone, in the keychain, with no server call. A banner is held
  for a kind whose switch is off (`quiet.ts`, the arrival's `kind` and
  `alerts`, plain so a push handler can give them from a notification's
  data); the activity list, the tabs' badges and the icon's count go on
  counting. Mentions and replies (default on) holds a mention and a
  reply to the person's own message; Direct messages (on) a direct
  message; New replies in threads I'm in (on) a thread's reply. A kind
  that fits none of these (unspecified, or one a newer server adds) is
  not held back. Show message text (on), when off, makes a banner say
  neither who nor what: "Someone mentioned you", a direct message "New
  direct message", no body. The subtitle still says where, and the data
  is unchanged, so a tap still opens the right place (`content.ts`).
  Banners already showing keep their text, and stay, when a switch is
  turned off; only later banners follow the change. A saved value that can't be
  read, or a single one that isn't a boolean, reads as its default
  (`prefs.ts`).
- "From these servers" is the screen's last section: one row per saved
  server, its tile and name as the You tab draws them, and a switch (on
  by default). It is kept with the other prefs, by the server's local
  ID, and a server with no value is on. A banner from a server whose
  switch is off is held (`quiet.ts`'s `serverOff`, plain like the
  rest); the activity list, the tabs' and switcher's badges and the
  icon's count go on counting. A server whose sign-in has ended shows
  "Signed out" where the switch would be, as on You. Removing a
  server, or signing out of it from You, deletes its switch
  (`useLeaveServer`), so a later server never inherits it; a session
  that only ended keeps it. There is no admin-disabled variant: nothing
  on the server says so yet.
- The app asks to notify the first time a signed-in server shows, past
  its terms gate
  (`permission.ts`, from `src/app/s/[id]/_layout.tsx`), with the
  system's prompt alone, and only while the person hasn't answered
  (`shouldAsk.ts`). On
  Android 13 and later, which reports no such state, it asks while the
  system still lets it: on first run, and once more after one refusal.
  Refused, nothing shows and nothing else changes, except on the
  Notifications screen: a notice at its top says "Notifications are
  off" with a Settings button that opens the app's page in the system's
  settings (`openSettings` in `src/openSettings.ts`, which alerts
  "Couldn't open Settings." should the phone not open it, here as from
  the composer's and a call's Open Settings links), the "Alert this
  phone about" and
  "From these servers" groups are faded and their switches held with
  their values kept, and do not disturb stays live, since other people
  see it. "Refused" is not granted and not a state the app would still
  ask in (`refused.ts`, built on `shouldAsk.ts`), so before the first
  ask, and on Android while it may ask again, nothing shows; an ask
  this run that left it ungranted counts, as Android still says askable
  after a first "Don't allow" (`permission.ts` remembers it for the run).
  A revoke in the system's settings on Android looks like never having
  asked, so it shows no notice. The
  permission is read as the screen opens and again as the app returns
  to the front (`useRefused.ts`); the screen never asks. The You tab's
  Notifications row reads the same, and "Off" outranks "Do not
  disturb", since nothing rings either way.
  With notifications not refused, a notice in the same place says
  "Notifications aren't reaching this phone right now. Stoop will keep
  trying." while push registration is failing for any server on the
  phone (`NotReachingNotice.tsx`, the rule in `push/failing.ts`; Push,
  below, for what counts as failing).
- A tap opens the message, whether the app was in front, in the
  background or closed: the thread at the reply when the item has a
  thread, else the channel or the conversation at the message, a voice
  room's in the room's own screen on Chat (Voice, below), the
  route an Activity row opens (`open.ts`; `content.ts` checks the data
  the system hands back), with the item read on the way. The tap is
  heard at the root (`taps.ts`): as an event while the app runs, and
  from the library's last response for the tap that launched it, which
  every later tap also sets, so each response is cleared as it is heard
  and accepted once by its key (`tapped.ts`: the notification's
  identifier and when it was shown). It is opened from the server's
  layout (`OpenTappedNotification.tsx`), the only place that server's
  stack can be pushed onto, so the root leaves it in a small store
  between the two (`pendingTap.ts`); what the layout does with it is
  decided in `open.ts` (`tapAction`). A tap for another saved server
  swaps to it as the switcher does (`swapServer`, then first in the
  list) and that server's layout opens it as it mounts; if its sign-in
  has ended, the channel opens all the same and says so. A sheet or
  screen over the server (the switcher, a sign-in, New message, Add a
  space) is
  closed first, and the screen is then pushed even if it was the one
  beneath. On the screen it points at nothing is pushed: a channel
  jumps to the message, and a thread to the reply
  (`screens/Thread/focusMove.ts`). From one of the channel's threads the
  app goes back to the channel. A voice room's screen that is open, in
  front or under others, shows the message on its Chat side. Data that
  isn't ours, or a server forgotten since, does nothing more than open
  the app, and a tap not opened within ten seconds is dropped.
- A shared link the web's open-in-app page hands over
  (`stoop://open?server=<origin>&path=<web's path>`) is opened the same
  way. `app/+native-intent.tsx` hears it before anything has rendered:
  an invite is left in a store of its own (`links/pendingInvite.ts`):
  when the phone has that server saved, the layout of the server on
  screen (`links/OpenInviteHere.tsx`) closes what is over it and opens
  Add a space with the link, and when it hasn't,
  `links/OpenInviteLink.tsx`, beside the root stack, opens the Invite
  screen; one not opened within ten seconds (the saved servers
  couldn't be read) is let go, as a shared link is; and a space, a channel, a direct message, a
  message or a thread is read from web's path (`links/sharedLink.ts`;
  web's `/s/<id>` is a space, the app's a server) and left in a store
  (`links/pendingLink.ts`). The router is told nothing of either. Beside the root
  stack, once the saved servers are known, `links/OpenSharedLink.tsx`
  finds the server by the address the link was opened at and leaves the
  place as a tap for that server's layout, with no item to mark read: so
  the same swap of servers, the same closing of what is in the way, the
  channel at the message or the thread at the reply, whether the link
  launched the app or found it running. A link to a space closes
  whatever is over the tabs and asks the Spaces tab for it
  (`src/lastSpace`), which picks it on its rail if the account is in
  it, reloading its list once for a space joined since, and otherwise
  stays on the space it had. A link nobody takes within ten seconds
  (the saved servers couldn't be read) is dropped. A server the phone
  isn't signed in to opens Sign in for that address (once the launch has reached the saved server's screen, if
  there is one), with the place in the route as web's path again
  (`/sign-in?server=<origin>&link=<path>`, `sharedPath`). Once a
  password, a login provider or a new account has signed in there,
  Sign in keeps the place for the server just saved
  (`links/linkAfterSignIn.ts`), and that server's layout leaves it as a
  tap as its screens mount (`links/OpenLinkAfterSignIn.tsx`), so it
  opens as it would have with the server saved. The layout's screens
  mount after the terms gate and the email step, so the place is opened
  once those are passed, however long they take; a newer shared link
  takes its place, and a sign-in left before the server answered it keeps nothing.
  A server saved under another address (the LAN's) counts as not signed
  in to.
- A notification stays in the list only while what it points at is
  unread (`clear.ts` for which, `dismiss.ts` for the taking out, by the
  data each presented notification carries). A channel's or a
  conversation's go up to the reader's marker, not what came after it,
  nor its threads' replies (but for one also sent there, below): when ChannelRead arrives on the server's
  socket, so reading here or on another device clears them, and while
  its screen is on top, by the marker its header holds
  (`useClearedToMarker.ts`), for one read elsewhere while the app was
  closed. So one opened at an old message, or come back to away from
  its latest, keeps the notifications for what is still unread, and one
  never opened keeps all of its own until it is read. A thread's go the
  same way, up to its own marker: when ThreadRead arrives, and while its
  screen is on top.
  Reading activity clears what was read (`ActivityProvider`'s
  `markRead`, rules in `clear.ts`): items and whole cards by the ids the
  server says it read; Mark all read a tab's notifications (For you's
  include the direct messages, but not the replies in their threads,
  which are Threads'), or a section's (Direct messages, or Mentions and
  replies); and a conversation read whole by a swipe all of it but its
  threads' replies, which wait for the thread's read. A session ending (CredentialRevoked,
  or a request the server refuses), signing in again and forgetting the
  server clear all of that server's. Both systems take a tapped
  notification out themselves.
  A message deleted while the app is in front takes its notification
  with it (MessageDeleted, or for a root whose thread has replies
  MessageUpdated marking it deleted, on any saved server's socket), in a
  channel, a conversation or a thread, whichever screen is open and
  whether the app or a push raised it. A conversation's or a thread's
  that a newer message has replaced stays. A root deleted with its whole
  thread (Delete thread) takes its replies' notifications too; one
  deleted while its replies stay leaves theirs.
  A thread's reply also sent to its channel or conversation is in both
  places (`inChannel` in its data), so whichever is read first clears it,
  as the server reads its item. In Activity, one also sent to a direct
  message is For you's, which Mark all read on Threads leaves; one also
  sent to a space's channel stays Threads', and its notification its
  thread's. Not cleared: a
  notification still waiting for its names when the read or the deletion
  lands, which then shows; and one for a message deleted while the app
  is in the background or closed, when no socket is open to say so and
  no push does. The conversation's one notification is shared
  with replies also sent there: one that replaced a plain message's,
  then cleared by reading its thread alone, leaves that message unread
  with no notification. In a space it is the thread's one notification
  that is shared: a reply also sent to the channel that replaced one kept
  in the thread, then cleared by reading the channel, leaves that one
  unread the same way. The person's own message sent from another device clears what it read:
  the server sends its ChannelRead or ThreadRead too.
- The icon's badge is every saved server's total added up
  (`src/alerts/store.ts` `waitingEverywhere`), each the server's count
  of the mentions and replies in its spaces still unread plus the
  unread messages in its conversations (Mark all read on the direct
  messages reads those conversations too); a server
  whose sign-in has ended, or that hasn't answered, adds nothing, and forgetting a server takes its count out.
  It is set whenever that sum changes and once more as the app goes to
  the background (`AppIconBadge.tsx`, `badge.ts`), so a badge allowed
  after the sum last changed still shows; with nothing waiting, or no
  servers, there is none. The icon carries what the app last heard:
  nothing moves it while the app is in the background or closed, but for
  the server of a voice call going on there, whose counts still do; so
  messages that arrive then, or are read on another device, show in it
  only once the app is opened again, and a read made in the last moment
  before the app leaves the front (inside the moment's quiet, or with
  its load still on the way) may be missing from it. Opening the app
  clears the badge until each server answers, so opened offline it
  stays cleared. A load that fails keeps that server's last total, so
  a server reached once and then lost still adds what it last said. iOS
  only, and only when the person allowed badges, which the one prompt
  asks for; a badge that can't be set is left as it was. On Android
  nothing is called: the library's count reaches only the few launchers
  that draw their own (it fails on the rest), and its zero cancels
  every notification the app has showing. Android's launchers mark the
  icon themselves while one of the app's notifications is in the list.
  A notification carries no count of its own (`present.ts`,
  `shouldSetBadge: false`).
- Android posts to one channel, "Mentions and messages", at high
  importance (`channel.ts`), made before the prompt, which Android
  won't show without one. Its status-bar glyph is
  `assets/notification-icon.png`, the mark in white cut by `make brand`,
  tinted Brownstone's accent (`app.json`). On iOS the plugin adds the
  push entitlement (`enableRemoteNotifications: true`), for the push
  work below; registering for it is below too.

Push: a relay forwards a message encrypted to this phone (Web Push,
RFC 8291), and the phone decrypts it and shows the notification the
app itself would have, locked or not, the app running or not. The
parts: the keys and a store beside them (`src/push`, over the native
module `modules/stoop-push-keys`), a subscription on each signed-in
server, and what opens a push, a notification service extension on iOS
and a messaging service on Android.

Android has the same keys, store, subscription and words (Push on
Android, below). The points here are iOS's unless they say otherwise.

- `pushKeys` (`src/push`) makes a P-256 key pair and a 16-byte auth
  secret for an ID (`ensure`), says an ID's public key (`publicKey`)
  and forgets an ID's keys (`remove`). An ID is the caller's short
  name for a subscription: 1 to 64 letters, digits, `-` and `_`,
  starting with a letter or digit. JavaScript gets `p256dh` (the
  65-byte uncompressed point) and `auth`, both base64url; the private
  key never leaves the native module. `pushKeys.store` gets, sets and
  removes small JSON values by key, for what the extension needs
  beside the keys. In a build with no native module
  `pushKeys.supported` is false and every call rejects with a
  `PushKeysError` coded `unsupported`; in an iOS build signed without
  the app group, `unavailable`; while the keychain is closed, before
  the phone's first unlock after a restart, `locked`, which like
  `failed` never means an ID has no keys.
- One group holds both, the app group `group.<bundle ID>`
  (`plugins/withPushKeys.js`, applied in `app.config.js` after the
  bundle ID is settled; the app's Info.plist names it under
  `StoopAppGroup`, and the extension's own names it too). An
  app group is a keychain access group too, so there is no entry in
  `keychain-access-groups`: one name, no team prefix, and the app's
  default keychain group stays its own. The first entry of
  `keychain-access-groups` is where every keychain write that names no
  group lands, so a shared group listed there first would take the
  session tokens with it.
- The keys are one keychain item per ID (`PushKeychain.swift`), which
  the extension reads by naming the group: a generic password, service
  `stoop-push-keys`, account the ID, access group the app group,
  accessible after first unlock on this device only, its value 48
  bytes, the private key's raw scalar (32) then the auth secret (16).
  The public key is never stored; it is derived from the private key
  each time.
- The store is one file per key in the app group's container,
  `store/<key>.json`, the value's JSON text (`PushGroupStore.swift`),
  readable after first unlock.
- The notification service extension (`extensions/notification-service`)
  is a second target in the generated Xcode project, made on every
  prebuild by `plugins/withNotificationService.js`: bundle ID
  `<bundle ID>.NotificationService`, signed for the app group alone,
  with an Info.plist of its own that names the group under
  `StoopAppGroup`. Its Swift stays in the repo and the project points
  at it, so a change needs a build, not a prebuild. It runs for every
  push before it is shown, the phone locked or not, and also while the
  app is in front. The relay's notification says only "New activity"
  and carries the Web Push body, in base64, under `c`
  (`docs/architecture/push-payload.md`). A push names no subscription,
  so the extension reads every key pair in the group
  (`Extension/PushKeyItems.swift`) and tries each until one opens the
  body (`WebPush.swift`: a wrong key fails the tag); the payload inside
  must be version 1 and name, as its `serverId`, the ID of the key that
  opened it (`PushReader.swift`, `PushPayload.swift`). It then writes
  the title, subtitle and body by `content.ts`'s rules
  (`PushWords.swift`), the default sound, the server's local ID as the
  thread identifier, and the payload's `NotificationData` fields under
  `userInfo["body"]`, where `expo-notifications` reads a pushed
  notification's data, so a tap opens the message as a local
  notification's does.
- The icon's badge is every saved server's count added up, and a
  payload's `waiting` is one server's. The extension sets the badge to
  it only when the mirror (below) says that server is the only one
  saved; with several, or with no mirror, it leaves the badge as it
  was, and the app sets it when next opened.
- A push the extension can't read is still shown, since an extension
  can show nothing only with Apple's notification filtering
  entitlement, which the app does not have or ask for: the relay's "New
  activity", with no sound, at the passive interruption level, all of
  them under one thread identifier so they stack. That is a push no key
  on the phone opens (a server since removed, whose keys went with
  it), one that isn't a version 1 payload or names another server than
  its key, one that arrives before the phone's first unlock after a
  restart (the keychain is closed), and one the system stops waiting
  for. `NotificationService.swift` marks where "show nothing" would go.
- The extension can't ask JavaScript anything, so the app keeps a copy
  of what the words depend on in the store, under `push-mirror`
  (`src/push/mirror.ts`, kept by `PushMirror.tsx` under the
  notifications provider): whether Show message text is on, and each
  saved server's name and how many spaces the account is in there (the
  badges' loader says, `src/alerts`); how many servers it lists says
  whether a push names its server. It is written as the app starts and
  whenever one of those changes, only when it would differ, and a value
  the app doesn't know yet (the switch before the saved prefs are read,
  a server that hasn't answered) keeps what was mirrored before. The
  store is empty after a reinstall while the keys remain, and what is
  missing is read the careful way (`PushMirror.swift`): the text
  hidden, the server not named, the space named. The first launch
  writes it again.
- The words are held to the app's by one set of cases,
  `extensions/notification-service/cases/content.json`: each takes one
  of the server's payload fixtures (`internal/push/testdata`), the
  settings, and the title, subtitle and body expected, and both
  `src/notifications/content.cases.test.ts` (`notificationContent`,
  with `make test`) and the extension's Swift tests (`PushWords`) run
  them (Tests, below). A rule changed on one side alone fails the
  other.
- Sending a push by hand: `scripts/push-apns.mjs` stands in for the
  server and the relay, to try the extension on a phone before either
  is wired up. It encrypts a payload fixture to keys the phone holds, as
  the server encrypts (RFC 8291, `aes128gcm`, padded to 256 bytes), and
  sends the relay's exact payload straight to Apple's sandbox:

  ```sh
  STOOP_APNS_KEY=/path/to/AuthKey_<KEYID>.p8 \
    node mobile/scripts/push-apns.mjs <device token> \
      --p256dh <p256dh> --auth <auth> \
      --payload internal/push/testdata/payload-mention.json
  ```

  A development build's launch lines in Metro give it what it needs:
  `PUSH_DEVICE_TOKEN` is Apple's device token, and `PUSH_KEYS_CHECK`
  has the `p256dh` and `auth` of the keys kept under the ID
  `dev-check`. The APNs key is read from the file `STOOP_APNS_KEY`
  names as the script runs, signs the request and is never printed; its
  ID is `STOOP_APNS_KEY_ID`, or the file's name, and the team is
  `STOOP_APPLE_TEAM_ID` (the environment or `mobile/.env.local`). Its
  options:

  | Option | What it does |
  | --- | --- |
  | `--server-id <id>` | The payload's `serverId` (default `dev-check`). The extension shows a payload only when this is the ID of the keys that opened it, so with a saved server's own keys, give that server's local ID |
  | `--unreadable` | Encrypts to keys made up on the spot, which nothing on the phone can open: the quiet "New activity" |
  | `--topic <id>` | The app's bundle ID (default `STOOP_IOS_BUNDLE_ID`, from the environment or `mobile/.env.local`) |
  | `--print` | Sends nothing: prints the APNs payload, for `xcrun simctl push <simulator> <bundle ID> <file>`. Needs no device token and no APNs key |
- The keychain outlives the app and the container does not: after the
  app is deleted and installed again an ID's keys are still there, and
  `ensure` answers with them, while the store is empty. So an ID has
  keys when the keychain says so and nothing in the store is trusted
  to say it.
- A development build logs one `PUSH_KEYS_CHECK` line to Metro at
  launch (`src/push/devCheck.ts`, under `__DEV__` only): keys of its
  own made or found, their public key, and a launch count kept in the
  store. On the simulator that shows the module works; only a phone
  shows what a locked phone allows.
- Each signed-in session subscribes once notifications are allowed
  (`PushProvider.tsx`, the rules in `subscriber.ts` and `renewal.ts`),
  in a build with a relay set: `STOOP_PUSH_RELAY_URL` in
  `mobile/.env.local`, the relay's origin (Signing for iOS, below).
  Without it nothing registers and nothing errors. A
  subscription is the phone's APNs device token (expo-notifications'
  device push token) and the server's key sealed by the relay into an
  endpoint (`relay.ts`, `POST /v1/subscriptions`), registered on the
  server (`RegisterPushSubscription`) with the server's local ID and
  the keys made for that ID: the keychain item's account is the local
  ID, which is how the extension knows which server a push is for.
- The kinds a server is told are the Notifications screen's switches
  (`record.ts` `wantedKinds`): mentions and replies, direct messages,
  thread replies, and both kinds of report, which have no switch of
  their own and follow the server's (only a space's moderators get a
  message report, only server admins a person report; the server
  pushes a report only to a subscription that lists its kind). A
  subscription saved with other kinds (one from before person reports)
  is told the new list on the next check, since the kinds no longer
  match the record's (`subscriber.ts`); none while
  that server's switch is off, which keeps the subscription and has the
  server send nothing. Nothing is
  sent until the saved switches have been read.
- What the phone keeps per server (`record.ts`) is in the keychain
  (on Android, expo-secure-store's encrypted preferences)
  beside its session token, `push.<local ID>`: the endpoint, when it
  was issued and when it expires, the device token and the server's
  key it was issued for, the session it was registered by, the kinds,
  and when it was last checked.
- The relay keeps nothing and its endpoints expire, so the app checks
  each server at launch, on return to the front, once notifications
  are allowed, at a sign-in, and at once when the device token or the
  kinds change. A check that completed is not repeated for a day
  unless one of those two moved; one that failed does not use up the
  day. It renews (a new endpoint, the same keys) when there is no
  record for this session, the device token or the server's key
  changed, the endpoint is 7 days old, or it was issued in the future
  (the clock was set back), or it expires within 7 days (only a relay
  with short lifetimes); otherwise it sends the kinds
  (`UpdatePushSubscription`), and the server's NotFound renews at
  once. A failure keeps the old record and is tried again after a
  minute, doubling to six hours, or the relay's Retry-After if longer;
  meanwhile new kinds are still sent to the subscription the server
  has.
  A server is failing (`failing.ts`, the Notifications screen's notice)
  from a failed check that left the phone no subscription that still
  delivers there: no record for the session, an endpoint past its
  expiry, one issued for another device token or server key, or one the
  server no longer has. That is so whichever step failed, the device
  token, the relay or the server, and it lasts through the retries
  until a check completes, the server is left or its session is over,
  or notifications are no longer allowed. A failed renewal or update
  over a subscription that still delivers is not failing, and neither
  is a first check still under way. Nor is a build with no relay set
  or without push, or a server without push or with it off: those are
  not tried again.
  Servers are taken one at a time. A server without the push calls,
  or with push off, is skipped for the day and keeps its in-app
  banners.
- Which APNs environment the relay is told follows how the build was
  signed (`PushTarget.swift`): the `aps-environment` in the
  provisioning profile the app carries, development meaning the
  sandbox; no profile at all is the App Store or TestFlight, so
  production; the simulator is the sandbox. A Release build signed
  with a development profile is still the sandbox.
- Signing out of a server or removing it (`useLeaveServer`) asks the
  server to delete the subscription (`DeletePushSubscription`, sent
  just before the session's end, which takes the subscription with it
  anyway), and once more after a check that was running for it, then
  forgets the keys and the record whatever it answered.
  The relay is never asked: it has nothing to delete. A subscription
  made where there is no record for the session (a first one, or a new
  sign-in to a saved server) gets new keys under the same ID, so an
  earlier one, should its server keep it, can't be read; renewing keeps
  them.
- A development build logs a `PUSH_SUBSCRIBE` line to Metro for each
  server a check looks at (subscribed, renewed and why, updated,
  skipped and why, failed and when it tries again, removed), with the
  local ID and host, never the endpoint, a key or a token.

### Push on Android

The JavaScript is the same (`src/push`); what differs is under it, in
`modules/stoop-push-keys/android`.

- A subscription is the phone's FCM registration token
  (expo-notifications' device push token, used as given) and the
  server's key, sealed by the relay as platform `fcm` with the app's
  package name and no environment: FCM has no sandbox. The rules of the
  check, the record and leaving a server are the ones above.
- A build subscribes only when it was made with the app's Firebase
  config, `mobile/google-services.json` (Firebase config for Android,
  below). The module says whether it was (`fcmTarget`, `PushTarget.kt`:
  the `google_app_id` string the Google services Gradle plugin makes of
  that file). A build without it logs `skipped: this build has no
  Firebase config` and asks for no token, as an iOS build signed
  without push does.
- The keys are one file per ID, `push-keys/<ID>.key` under the app's
  no-backup files directory (`PushKeyFiles.kt`): 113 bytes, the private
  key's scalar (32), the auth secret (16), then the public key as a
  65-byte uncompressed point, encrypted with one AES-256-GCM key held
  in the Android Keystore (`PushKeyWrap.kt`). That key asks for no
  unlock, so a service can open a file while the phone is locked. The
  pair is a software key made by the platform's generator, since a push
  is opened with the scalar itself.
- No file means the ID has no keys. So does a file nothing can open
  any more (the Keystore's key is gone, the tag fails, or what opens is
  no key pair), and `ensure` replaces it. Any other fault is `failed`,
  never "no keys". There is no `unavailable` or `locked` here.
- The store is one plain file per key, `push-store/<key>.json` in the
  same directory, the value's JSON text (`PushStore.kt`); the mirror is
  written there as on iOS. Every file is written beside itself and
  renamed into place.
- Unlike the iOS keychain, none of it outlives the app or is in any
  backup: after an uninstall a new install makes new keys and
  subscribes again.
- `PushFiles.kt` has the two reads the messaging service makes, with a
  `Context` and no JavaScript: every ID with its stored bytes, and a
  stored value.
- The relay's FCM message is data alone, the Web Push body in base64
  under `c`, at high priority, and Android shows nothing for such a
  message by itself. `PushMessagingService.kt` receives it, the app in
  front, in the background or closed (Android starts the process for
  it): the module's manifest names it for
  `com.google.firebase.MESSAGING_EVENT` at the default priority, ahead
  of expo-notifications' own service (priority -1), which it extends.
  The FCM token and a message without `c` stay the library's.
- What it shows is decided by `PushNotification.kt`, a function of the
  body, the keys and the mirror: the body is opened with each ID's
  keys until one fits
  (`PushReader.kt`), worded by the mirror (`PushWords.kt`,
  `PushMirror.kt`, what is missing read the careful way), and given
  the identifier the app's own notification has, the server's local ID
  and the entry's key (`PushPayload.entryKey`, core's
  `activityEntryKey`), with the payload's `NotificationData` fields as
  its data. So a newer push replaces the one shown for the same
  conversation or thread, a tap opens the message, and reading the
  place clears it, as for a notification the app made.
- A push that can't be read shows nothing at all: one no key on the
  phone opens (a server since removed), one that isn't a version 1
  payload or names another server than its key, a body that isn't the
  relay's base64. Nothing in a message can crash the service.
- It is posted through expo-notifications, as the request the app's
  own `present.ts` makes: to the channel `activity`, with the default
  sound, the subtitle as Android's sub text, the icon and colour of
  `app.json`, and no badge. It is presented at once in every state,
  the app in front, in the background or closed, without asking the
  app's notification handler, which always says show and can't answer
  while the app is still starting. The service
  makes the channel first when the process started for the message
  and the app has not made it yet, with `channel.ts`'s name and
  importance, and leaves one that exists as the person set it. The
  library classes this uses are not its documented API, so
  `PushMessagingService.kt` is the only file that names them: check it
  on an Expo upgrade. The module compiles against the
  `firebase-messaging` version expo-notifications declares
  (`build.gradle`) and ships none of its own.
- Sending a push by hand goes through the relay, with the relay
  repo's tool, run there:

  ```sh
  go run ./cmd/webpush-send -relay <relay URL> -platform fcm \
    -token <FCM token> -app-id org.getstoop.app \
    -p256dh <p256dh> -auth <auth> -payload '<json>'
  ```

  A development build's launch lines in Metro give it the rest:
  `PUSH_DEVICE_TOKEN` is the FCM registration token, and
  `PUSH_KEYS_CHECK` has the `p256dh` and `auth` of the keys kept under
  the ID `dev-check` (`src/push/devCheck.ts`). The payload is one of
  the server's fixtures (`internal/push/testdata`), whole and version
  1, with its `serverId` changed to the ID of the keys it is sent to:
  `dev-check` for those keys, a saved server's local ID for that
  server's. Any other `serverId` shows nothing, as does a payload
  missing a field. `dev-check` is no saved server, so its push is
  worded without a server's name, and a tap on it opens the app and no
  message. The tool's default payload and its bodies without `-p256dh`
  are the unreadable case.

## Voice

A voice room's screen (`src/screens/VoiceRoom`) has two sides, picked
with a Call | Chat switch in a second floating row under its header.
Call, which the room opens on, joins its call: Join, then Mute, Camera,
Output and Leave in its place, and a ring around the tile of whoever is speaking. Chat is the
room's own text chat.
The LiveKit packages are in (`@livekit/react-native`, its WebRTC build,
its Expo plugin and `livekit-client`, at the version web uses), so a
change to them needs a native rebuild, not only Metro.

- **A room's chat is the room's channel.** A voice channel holds
  messages like any other, under its own channel id (web shows them
  beside the call), so Chat is the channel screen itself
  (`src/screens/Channel`) drawn inside the room's: given `under`, it
  draws no header of its own and clears the room's header and switch
  instead. Everything a channel does is there (the composer and its
  draft, files, threads, the menu, reading moves the marker), and
  none of it needs the call. The composer and the top of the history
  name the room without a `#` (`core/channelHeader` `headerPlace`).
  The side is the screen's state, not a route: the room opens on Call
  unless it is opened for its chat, and the chat's list is mounted only
  while Chat shows.
- **What opens a room, opens this screen**, never the channel screen.
  Something about a message (a search result, a report's View in
  channel, an Activity card, a tapped notification, a shared link to a
  message) opens it on Chat at that message; something about the room
  (its row, the call bar, Join on an event, a shared link to it) opens
  it on Call. `Channel/chatRoute.ts` picks the screen from the channel's
  kind. A notification and a shared link name no kind, so they open the
  channel's route, whose `ChannelOrRoom.tsx` puts the room in its place
  once the channel's header has loaded, before any message is drawn or
  read, and even if its messages fail to load (the channel engine's
  `isVoice`). "Go to channel" on an Activity stack names no message and
  means the chat, so it says so (`side=chat`), on that route too when
  the channel's kind hasn't loaded. A thread in a room's chat opens as a
  thread, as a channel's does.
- **A room is on its server's stack once.** With its screen there
  already, in front or under others, `hooks/useOpenPlace.ts` goes back
  to it and gives it the side and the message (`focusAt` marks the ask,
  so the same message asked for again is gone to again); a second copy
  would share the chat's log and not open it afresh. The call stays as
  it is throughout.
- **The switch says what the other side holds** (`ViewSwitch.tsx`,
  rules in `switchRules.ts`). Call wears a green wave while this phone
  is in this room's call, on both sides. Chat wears a dot while the
  room's chat has messages past the reader's marker and Call is the
  side shown: the room's `unreadCount`, as the room's row reads it on
  the Spaces tab (none for a muted room or in a muted space), in the
  accent, or red while one of them mentions the reader
  (`alertCount`),
  loaded again when a message lands or goes there or the marker moves
  (`touchesChat`). On Chat, while in the call, the call's Mute is a
  round button beside the switch, and while this phone's camera is on
  a round camera in the accent colour stands before it, "Turn your
  camera off" to a screen reader, which turns it off and goes
  (`offersCameraOff` in `callBar.ts`); Camera, Output and Leave stay on
  the Stage.
- **Search in the room's header is narrowed to the room's chat**
  (`?c=`, the `in:#room` filter, as a channel's), and a match in a
  voice room's chat, from any search, opens the room on Chat at the
  message: `voice/[channelId]?focus=<message id>` (`roomRoute`), where
  a text channel's opens its channel. Going back to Call drops
  `focus`, so Chat next opens as a channel does.
- **The call is held above the router**, in `src/call`: `CallProvider`
  beside the other app-wide providers, so leaving the room's screen
  keeps the call and coming back finds it. `useCall()` gives what a
  screen draws (the server, space and room, connecting, connected or
  failed, reconnecting, establishing its connection, muted, the camera
  on, where the sound comes out and where else it could, who is
  speaking, the pictures there are to draw) and
  `useCallActions()` what it can do. One
  call at a time, across every server: joining a second room leaves
  the first, then joins.
- **`call.ts` is the call's rules and nothing else**: plain state with
  the microphone's and the camera's prompts, the connection and the
  report to the server handed in, so it has unit tests (`call.test.ts`,
  `make test`).
  `livekit.ts` is the LiveKit side, as web's `api/voice.ts`: the
  microphone is asked for first (a refusal joins nothing), then
  `JoinVoiceChannel`, signalling at the server's own `/livekit` with
  the ICE servers it names, and the microphone published as signalling
  comes up. Every join starts muted, until Unmute is pressed: the
  track is muted before it is published, as web's is, so it never
  carries sound first.
- **Someone else's camera shows in their tile** while this phone is in
  the call: the picture fills the tile, cropped to fit and clipped to
  its corners, with the name's plate, the muted mark and the speaking
  ring over it as they are over an avatar. A camera off, and everyone
  before Join, is an avatar as before, and tile sizes, columns and order
  don't change. This phone's own camera is in its own tile the same way
  (below).
  - **The call holds its pictures** (`pictures` in `call.ts`): one per
    person and source (`camera`, `screen`), as web's track registry is
    keyed, this phone's own camera among them while it is on (marked
    `own`, with the camera it comes from). `livekit.ts` says the whole
    list again at each of LiveKit's track events (subscribed,
    unsubscribed, unpublished, muted, unmuted, and this phone's own
    track published or unpublished) and after a reconnect, read from
    what the room holds then;
    which of a room's publications are pictures is `call/video.ts`, with
    unit tests beside it. A camera turned off on web is a muted track,
    so it leaves the list and comes back. The list is the
    call's, above the router, so a Stage that mounts again draws the
    cameras that were already on. The list is in the order the tracks
    arrived, oldest first, as web's registry numbers its own.
  - **A picture is received only while it is drawn**, at the size it
    is drawn. A video track is subscribed to as it is published, but
    LiveKit's server sends it only while a `call/CallPicture.tsx` is
    mounted for it. So nothing is received for a room whose screen was
    left with the call still on, or while its Chat shows (the Stage is
    not mounted on either), or for a share behind its owner's tile
    (below) until it is opened. A screen pushed over
    the room's (the search, a thread from its chat) leaves the Stage
    mounted under it, so the room's screen hands the Stage no pictures
    while it is not the one in front (`useIsFocused`), and the tiles are
    avatars until it is again. In the background, where the call
    goes on, no video is received either: `CallPicture` stays mounted and
    lets its track go until the app is back (`useInBackground`), so a
    share open full screen is still open. Android's permission prompt
    counts as the background here: the pictures behind it hold still
    until it is answered. The app switcher or a system
    sheet over the room stops nothing. A tile scrolled out of sight on a
    full Stage is still mounted, and still received.
  - **The size is LiveKit's `adaptiveStream`**, which the room runs
    with as web's does, and which LiveKit's React Native view
    (`VideoTrack`, inside `CallPicture`) supports: the view reports how
    big it is drawn, and the server picks the simulcast layer for that.
    The size asked for is the tile's in points times 2 on a phone whose
    screen is denser than that (LiveKit's default). On a Pixel 10a a
    full-width tile of a camera web publishes got the 1080p layer;
    web's next layer down is 360p, which the smaller tiles of a fuller
    Stage should get (not measured).
  - **Whether a track is sent at all is the app's to say**, not
    adaptive stream's (`pictureTrack` in `livekit.ts`). Adaptive stream
    stops a track when its last view goes, but a track that has had no
    view yet keeps coming in its smallest layer: a camera turned on
    while Chat showed was received and decoded at 320x180 until the
    Stage came back. So each video publication is turned off
    (`setEnabled(false)`) as it is subscribed to, on when its first
    `CallPicture` mounts and off when its last unmounts or the app goes
    to the background (`drawn` in `video.ts`). The same camera,
    undrawn, then received no frames.
  - **Seen once and not fixed:** someone whose browser was killed and
    who joined again about as the server gave up on the first
    connection kept an avatar here with their camera on, until they
    left and joined again. It did not happen again in a dozen tries.
    The likely cause, from reading LiveKit's client and not proven: it
    forgets a participant by name when told one has left, whichever
    connection of theirs that was, and the track of the one still
    there is lost with it.
- **Camera turns this phone's own camera on**, in the call's foot
  between Mute and Output: a slashed camera while it is off, and filled,
  as Mute is while muted, while it is on; a switch named "Camera" to a
  screen reader, on or off. Every call starts with it off, as it starts
  muted. Its picture is in this account's own tile, like anyone's, with
  a round button over the tile's top right corner that switches between
  the front camera and the back one (`FlipButton.tsx`, "Switch to the
  back camera" / "Switch to the front camera").
  - **The first press asks the system for the camera**
    (`askForCamera`, the same prompt the microphone's is). Refused, the
    call goes on with its controls, and the foot says "Allow the camera
    to turn it on." in the failure colour over the same Open Settings
    link a refused microphone has (`cameraLine`, `offersSettings` in
    `call.ts`); a camera that is allowed and still doesn't come on says
    "Couldn't turn the camera on.", with no link. Either line goes when
    the camera next comes on, and with the call, and gives way to
    "Reconnecting…" and "Establishing connection…" while the call says
    either. Going to the settings
    is going to the background: the call goes on, the line with it.
  - **The background turns it off**, the
    same off as a press, so everyone sees it go. It stays off on coming
    back, until it is turned on again. One still coming on, or being
    switched, as the app goes ends off too (`background` in `call.ts`).
    On Android the background is the app's activity stopping
    (`src/inFront.ts`; Realtime, above), so another app in front (the
    camera app) counts. What only pauses the app doesn't: a tap on a
    notification with the app in front, or a screen the app still shows
    behind, as the photo picker is. Android's permission prompt is
    another activity over the app and never counts: `CallProvider` knows
    it is asking (`inBackground` in `call.ts`), or Allow could find the
    camera turned off.
    On iOS the app switcher, a system sheet and the first moment of the
    screen locking (`inactive`) are not the background and leave it on.
  - **On is published and off is unpublished** (`setCamera` in
    `livekit.ts`), where web mutes its camera's track and keeps the
    publication. Unpublishing stops the track, so the phone lets the
    camera go (its in-use light with it), and every turn-on is a new
    track from the front camera, whatever the last one was switched to.
    Off stops the camera before it tells the room, so the light does
    not wait for a slow connection. Leaving the call, a drop and a
    removal all close the connection, which stops the
    camera first. LiveKit publishes its tracks over again after a
    connection it had to start afresh, opening the camera as it does,
    so a camera
    turned off in the middle of that is taken out of the room again
    when it appears (`dropStrays`), and a closing connection stops the
    camera once more after it has disconnected.
  - **Captured at 720p, sent in three layers**: 720p and web's two
    small ones, 360p and 180p (`videoSimulcastLayers`), on LiveKit's
    default codec, with `dynacast` on, so a layer nobody draws is
    neither encoded nor sent. Web captures 1080p; a phone's picture is
    mostly drawn in a tile, three layers under 1080p cost a phone heat
    and battery for the length of a call, and its uplink is as often
    mobile data. A phone held upright sends an upright picture, which a
    wide tile crops.
  - **The self-view is the camera itself**, not what the room sends
    back: the own picture's track is the local one, drawn by the same
    `CallPicture`, so it costs no round trip and is there as soon as
    the camera is. It is mirrored while the front camera is in use and
    not for the back one (`mirrored` in `video.ts`). Only the drawing
    is mirrored: LiveKit's React Native view takes a `mirror` flag and
    mirrors nothing by default, and what is sent is the camera's frames
    as they are, so everyone else sees this phone the right way round.
  - **Switching cameras restarts the capture under the same
    publication** (`restartTrack` with the other `facingMode`), so
    nothing is unpublished and other people's tiles keep their place;
    the picture stops for the moment the phone takes to open the other
    camera. A phone whose other camera won't open gets the one it had
    back; if that fails too the camera is off, and the foot says so.
  - **The camera goes on being sent when the room's screen is left**,
    or its Chat shows, with the call: only its drawing stops, as other
    people's does. The server is told with the rest of the voice state
    (`camera` beside `muted`, `VoiceState`), so web's sidebar shows the
    camera mark, and told it is off when the camera goes off and when
    the call is left or lost. So that it is never on unseen, the call
    bar and pill, and the room's Chat beside its switch, show a camera
    in the accent colour before Mute while it is on (call bar, below),
    which turns it off. Turning it on is the Stage's alone.
- **A screen someone shares goes on top of the Stage**, while this
  phone is in the call (`Spotlight.tsx`): over the tiles, as wide as the
  Stage with a tile's corners, 16:9, the whole share on black where its
  own shape leaves room, "Priya's screen" on the on-video plate in the
  lower left corner and a small mark in the lower right that says it
  opens. It scrolls with the tiles. The sharer's own tile stays among
  them, camera or avatar. The phone shares nothing itself.
  - **The whole of it is one button, which shows the share full
    screen** (`ShareScreen.tsx`): on black, the whole share, with two
    round buttons at the top, Close on the left and the call's Mute on
    the right, and the plate in the lower left corner. A pinch zooms it
    up to 4 times about the fingers, a drag moves it while zoomed, as
    far as its edges, and a double tap zooms in on that spot or back out
    (`ShareZoom.tsx`, with the picture viewer's gestures). It is a modal
    over the room's screen, as the picture viewer is, so the call and
    its sound carry on under it. Close, Android's back and a screen
    reader's escape close it, and it closes itself when the share ends
    or the call does: the room's screen draws it only while the share
    it shows is among the call's pictures. The Stage under it draws no
    pictures meanwhile, so only the share shown is received, and the
    cameras come back as it closes.
  - **Two shares: the newest is on top**, as web's spotlight picks, and
    the other is opened full screen by a press on its owner's tile,
    which wears a small screen on its plate and says "sharing their
    screen" to a screen reader. Nobody else's tile is pressed. When the
    newest ends, the other takes its place. The rules, and the sums of
    the zoom, are `shareRules.ts`, with unit tests beside it.
  - **Zooming resizes the picture's box** instead of scaling it with a
    transform: Android draws video on a surface of its own, which
    follows its view's box. A share's shape is the size its owner
    published (`aspect` on its picture), 16:9 until the room says; a
    shared window resized afterwards keeps the shape it had until the
    next track event.
  - **What is received:** on a Pixel 10a a share from web arrived at
    960x540 for the Stage's box and at 1920x1080 full screen, which are
    the two sizes web sends a share in. It is received only while one of
    the two draws it, as a camera is.
  - **A share's own sound** is a second audio track beside the picture
    (`screen_share_audio`), subscribed to and played like anyone's
    voice, with no control of its own here. Seen subscribed on the
    Pixel; not listened to.
  - **Full screen turns with the phone, and nothing else does.** Held
    sideways, either way round, the share is fitted to the wide box,
    unzoomed again, and the buttons and the plate keep inside the safe
    area on every side, clear of the camera's cutout and the home
    indicator. The app stays held upright by `"orientation": "portrait"`
    in `app.json`, which is the activity's setting on Android and the
    list of orientations in `Info.plist` on iOS: a cold start, the
    splash and every other screen go by that with no code run. Full
    screen alone lifts it, from `useTurnsWithPhone.ts`
    (`expo-screen-orientation`): every way but upside down from when
    its modal is shown, upright again as it unmounts, which is every
    way it closes: Close, Android's back, the share ending and the call
    ending. On Android that is the
    activity's requested orientation; on
    iOS the library answers for the app in place of `Info.plist`, and
    the modal says for itself which ways it is shown
    (`supportedOrientations`). The phone's own rotation lock still
    holds it upright.
    - **It is freed from the modal's `onShow`, not as it mounts.** Asked
      while the modal was still arriving, iOS left a share opened with
      the phone already sideways upright until the phone was turned
      again (iPhone 17 Pro Max simulator, iOS 26.5).
    - **Closing while sideways is the system's own turn**, about a
      quarter of a second: on iOS the room is seen through the fading
      share as it turns upright; on Android the turn goes from the
      share to the upright room. Nothing holds the black until the turn
      is done.
    - **The library is pinned to 58.0.3**, the version this Expo names:
      `pnpm-workspace.yaml` says why.
  - **Not tried on a phone:** two shares at once, and the pinch itself
    (adb cannot send two fingers; the double tap's zoom and the drag
    were tried).
- **Where the call is goes to the server over the realtime socket**
  (`VoiceState`, as web sends it): on connecting, on each mute, as
  "left" on leaving, and again after every reconnect, since the server
  forgets with the socket. That report is what makes this account a
  tile, here and for everyone else, through the roster.
- **The call goes on in the background**, with the screen locked
  or another app in front, for as long as it lasts. On iOS the app has the
  `audio` background mode, and the call's sound and microphone keep it
  running; on Android a foreground service does (below). A muted call
  stays muted. The camera goes off (above). The
  realtime socket of the call's server stays open with it
  (`useInCallOn` in `RealtimeProvider.tsx`), since the server forgets
  where a call is with its socket and the room would hear a leave and
  then a join; every other server's closes. So the person shows online
  on mobile there for the whole call. A call that ends in the background
  takes its socket with it.
- **On Android a foreground service holds the call**
  (`modules/stoop-call-service`), of the `microphone` type. It carries
  none of the call: while it runs the system leaves the app's process
  running and lets it hear the microphone, the processor stays awake
  with the screen off, and a headless task that does nothing keeps
  JavaScript's timers going, which React Native otherwise stops in the
  background and which LiveKit and the realtime socket both live by.
  - **It runs from a join's start until its connection has closed**,
    however the call ends: `CallProvider` starts it as the connection is
    opened, once the microphone is allowed, and stops it as the
    connection closes. Android starts a microphone service only for an
    app in front with that permission. When it refuses (the app was gone
    by then), the call is left, as it could not go on.
  - **Its notification says "In a call"**, and under it the room and the
    server ("Porch · The Stoop"; the server alone until the room's name
    has loaded), kept in step by `CallNotification.tsx` with the names
    `CallPlaceProvider` loads. It is ongoing and silent, in a channel of
    its own, "Calls", with the icon and colour of `app.json`. A tap opens
    the room as a shared link to it does (`callNotice.ts`). Leave leaves
    the call as the Stage's Leave does, without bringing the app to the
    front. With notifications refused the service runs all the same, and
    nothing shows.
  - **Back out of the app keeps the call.** With nothing left to close
    or go back from, Back during a call puts the app in the background,
    however it was opened (`BackInCall.kt`). Without a call it is
    Android's to answer, which may close the app instead.
  - **Swiping the app away ends the call.** The service stops with the
    app's task (`stopWithTask`), and `CallProvider` leaves the call as it
    is taken down, which also covers the system clearing the app's
    activity by itself. So changing the font size, the display size or
    the language in the system's settings during a call ends it: Android
    makes the activity anew for each. The realtime socket closes with it, and the
    server takes this account off the room's roster as it does.
- **The end of the session leaves the call**: signing out of the call's
  server, or its session ending, and so does that server's email step
  going up (`src/email/EmailGated.tsx`).
- **The server taking this account out of the room ends the call**,
  whether or not LiveKit was told (it is told best effort,
  `docs/architecture/voice.md` → Leaving, when it isn't your idea): a
  kick, a ban, leaving the space on another device, the room or its
  space deleted, being taken out of a private room, or this account
  joining another room elsewhere, since an account is in one room at a
  time. The call hears it on the realtime socket (`voiceState` and
  `roomGone` in `call.ts`): `VoiceStateChanged` saying this account
  left the call's room, or `ChannelDeleted` for it. A "left" counts
  only once the server has said this account is in the room since the
  call began or the socket last came back, so the call's own leave, a
  switch of rooms and a reconnect are not removals. It ends silently.
- **A connection that drops is LiveKit's to bring back**: the app adds
  no timer and no retry of its own. `livekit.ts` passes on what the
  room says (`Reconnecting` and `SignalReconnecting`, `Reconnected`,
  and `Disconnected` with its reason), and `call.ts` holds the rules.
  - **While LiveKit retries, the call says "Reconnecting…"**: on the
    Stage's foot in the line's place, with Mute, Output and Leave
    kept, and as the call bar's second line, on the tabs and in the
    pill, whose wave holds still. The call stays `connected` with
    `reconnecting` set. The Stage's tiles stay as the roster has them,
    which is the realtime socket's and not LiveKit's (with the whole
    network down the socket is down too, and the Stage is empty until
    it is back, as it is whenever the roster isn't known), and nobody
    wears a ring, since who is speaking is not known meanwhile. When it is
    back, everything is as it was and nothing is said.
  - **A call the server hasn't placed says "Establishing
    connection…"** in the same two places, with the controls kept. The
    call has its sound as soon as LiveKit is up, but its own tile comes
    from the roster, and so from the realtime socket: just after the
    network came back the socket may still be waiting to dial again,
    and the call would look joined with nobody on the Stage. So the
    line shows while the call is connected and the server has yet to
    say this account is in the room (`establishing` in `call.ts`): at
    once while the server's socket is down, which `CallProvider` reads
    from the roster being unknown, and otherwise once the server's
    answer is a second late (`PLACE_MS`), so a join that goes well
    never shows it. It goes when the server says this account is in
    the room. "Reconnecting…" wins over it. A report the server drops
    without a word leaves the line up until the next mute or the
    socket's next reconnect, which say it again.
  - **A call lost for good ends, and its room's screen says "Call
    ended. Try again."** over Join: LiveKit gave up retrying, or
    disconnected for any reason but the server's removal. The call
    stays as `failed` with `failure: "lost"`, as a failed join stays,
    so the line shows only on that room's screen, there or come to
    later, and goes when Join is pressed, when a voice room's screen is
    left, when any call is joined and when the app goes to the
    background; a call lost there has its line on the way back.
    Elsewhere the bar and the pill just go, the pill with
    its fade. No alert.
  - **LiveKit saying this account was removed ends the call silently**,
    as the same news over the realtime socket does, whichever is heard
    first: the reasons `PARTICIPANT_REMOVED`, `ROOM_DELETED` and
    `DUPLICATE_IDENTITY`, matched against LiveKit's own enum in
    `livekit.ts` (`REMOVED`), which tells `call.ts` only "removed" or
    "lost". The call's own leave and a switch of rooms
    close the connection themselves, and what it says after
    is not heard.
  - **Two things follow from leaving the retrying to LiveKit.**
    "Reconnecting…" lasts as long as LiveKit's own retry window, which
    is most of a minute before it gives up. And a removal that lands
    while signalling is down is heard from neither side in time, so
    that call may end as lost, with its line, rather than silently.
- **A join that fails says "Couldn't join. Try again."**, whatever the
  cause, and a join refused the microphone "Allow the microphone to
  join." over an Open Settings link, underlined and with the mark of a
  link that leaves the app, which opens the app's page in
  the system's settings (`openSettings`): iOS asks for the
  microphone once only, and Android stops asking after a second
  refusal. Going there is going to the background, which forgets a
  failed join, the line included; coming back finds Join, which asks
  again and joins once the microphone is allowed. (iOS restarts the app
  when the permission is changed in Settings.)
- **Sound comes out of the loudspeaker** as a call starts, unless a
  wired or Bluetooth headset is connected, which takes over. On iOS
  that is LiveKit's own audio session handling, which
  `registerGlobals()` turns on (play and record, video chat mode,
  default to speaker, Bluetooth and AirPlay allowed), with
  `defaultOutput: "speaker"`; on Android it is the communication preset
  with outputs preferred in the order Bluetooth, wired headset,
  loudspeaker, earpiece.
- **Output shows where the sound goes, and moves it.** The control
  between Mute and Leave on the Stage's foot is a mark and a short
  name for the output the sound is on now: "Speaker" for the
  loudspeaker, "Phone" for the earpiece, "Headphones" for any on a
  wire, "Bluetooth", and on iOS the system's own name for whatever is
  neither the phone's nor on a wire (the headphones' name, an AirPlay
  speaker's). The names and their marks are `outputName` in
  `call/output.ts` and `OutputIcon.tsx`. A press opens the way to move the sound: the
  app's own sheet on Android, the system's picker on iOS (below). On
  Android the loudspeaker and the earpiece are entries there like any
  other; iOS's picker has one entry for the phone itself, the
  loudspeaker, so a call on an iPhone cannot be put on the earpiece.
  There is no separate Speaker control, and none that turns the call's
  sound off. The call bar has no control for any of this.
  The rules, on both phones: a call starts on the loudspeaker, or on a
  headset already connected; a headset that connects during the call
  takes the sound, also from an output picked by hand; and when the
  output in use goes, the sound returns to the phone's own output
  chosen last, which is the loudspeaker until the earpiece is picked
  (on Android; on iOS it is always the loudspeaker).
  The call holds where the sound is and, on Android, what there is to
  choose among (`output` and `outputs` in `call.ts`; the kinds and
  the rules are `call/output.ts`, with unit tests beside it), and every call
  starts again on the loudspeaker.
  LiveKit says nothing of where the sound goes now, or of a headset
  coming or going, on either phone, so a module of our own does
  (`modules/stoop-audio-route`): an event when the phone's outputs
  change, and on iOS the outputs the sound goes to and the system's
  picker. `livekit.ts` listens from the join landing until the
  connection closes, and reads the outputs as it starts and at each
  event, and half a second after an event once more, since on Android
  the list is LiveKit's own and may not have the news yet.
  - **Android: the app's own sheet** (`OutputSheet.tsx`, a `MenuSheet`
    with no card): the outputs there are now, by kind, the one in use
    checked and announced as selected. Picking one moves the sound
    there (`selectAudioOutput`) and closes the sheet; the list follows
    the call, so a headset that connects while it is open appears in
    it. The list is LiveKit's (`getAudioOutputs`, at most its four:
    loudspeaker, earpiece, wired headset, Bluetooth), read at each of
    the module's events, which are Android's own notice of an output
    added or removed (`AudioDeviceCallback`). A phone with no earpiece
    (the emulator has none) has no "Phone" in it, and neither has any
    phone while a headset is on a wire: the audio switch leaves the
    earpiece out until the wire is pulled. The module asks for
    no permission and no device's name is read, so Bluetooth
    headphones are "Bluetooth" and no more.
    LiveKit does not say which output it is using, and keeps the sound
    on whatever was chosen last whatever connects later. So the app
    chooses every time, by its own rule (`androidOutput` in
    `call/output.ts`), and what it chose is what the control shows: at the
    first reading a headset if there is one (Bluetooth before wired),
    else the loudspeaker; a headset that appears gets the sound; when
    the output in use goes, a headset still there has it, and failing
    one the phone's own output picked last. When the output in use
    goes, LiveKit falls back by its own order first, so with the
    earpiece as the phone's own the call may be out loud for the
    moment it takes the app to hear of it and choose the earpiece.
  - **iOS: the system's picker.** iOS has its own list of outputs and
    lets no app choose among them, so the control opens the system's
    (`showPicker` in the module), which looks like iOS and not like the
    app. What is picked there is the system's to apply, and comes back
    as a route change: the module reads the audio session's current
    route (`AVAudioSession.currentRoute`) at each of its route-change
    notices, and the control shows the first output there.
    iOS shows that picker only from an `AVRoutePickerView`, with no
    call to present it. The module keeps one such view in the key
    window, unseen and untouchable, at the middle of the window's foot
    (where a popover on an iPad points), and presses its button on the
    main queue. LiveKit's own `showAudioRoutePicker()` is not used: it
    presses the button of a view that is in no window, from whatever
    thread it is called on. Finding the button among the view's subviews is the one
    thing iOS does not promise; if a later iOS has none there, nothing
    is shown. Drawing the system's view over the control instead would
    not need that, but the control would then be the system's own,
    with its glyph and its name for a screen reader.
    iOS moves the sound to headphones and back by itself, and the app
    only says where it is. On a real iPhone the picker lists the phone
    once, as its loudspeaker, beside headphones and AirPlay: the
    earpiece is not offered, and the app has no control of its own for
    it. LiveKit's own "force speaker" output is not used: it takes the
    sound from headphones.
  - **Not yet tried on a real phone:** Android's sheet with more than
    one headset, and Bluetooth there without the Bluetooth permission.
- **While in a call, the call bar takes the server chip's row** by the
  tab bar, on all four tabs, with one server too, and the chip comes
  back when the call ends (`tabRow` in `src/call/callBar.ts`, read
  through `src/hooks/useServerChipRoom.ts`). It names the room and,
  under it, who is speaking besides you ("Priya is speaking", "Priya
  and Theo are speaking", "Priya and 2 others are speaking"), the
  room's space while nobody is, "Connecting…" on the way in,
  "Establishing connection…" until the server has placed the call, and "Reconnecting…" while a
  dropped connection is tried again.
  Pressing the names opens the room's screen; Mute shows a red
  struck microphone while muted, and Leave ends the call. While this
  phone's camera is on, and only then, a camera in the accent colour
  stands before Mute ("Turn your camera off" to a screen reader),
  which turns it off and goes (`offersCameraOff`): it has no way to
  turn the camera on. It comes and goes at once, as the bar's buttons
  do, and only the names' column gives it room, shortening its lines
  sooner. A join that
  failed shows no bar: its room's screen says so. The rules are
  `callBar.ts`, with unit tests beside it.
  - **The bar's green wave moves while the call is connected**
    (`src/components/WaveBars.tsx`), on the tabs and in the pill: five
    bars easing shorter and back, out of step, to say the call is on.
    It follows no sound. It moves only on the screen in front
    (`useIsFocused` in `CallBarContent`): a pill on a covered screen
    and a bar on a tab not shown stay mounted, and would otherwise
    animate unseen for the whole call. It is still while connecting,
    while reconnecting, while the pill fades out, and under Reduce Motion (Reanimated's
    `useReducedMotion`, read as the app starts; on Android that is the
    system's transition animation scale at 0, which "Remove
    animations" sets). The motion is a Reanimated CSS animation on the
    bars, off the JavaScript thread, and stops with the bar. On Android
    `uiautomator dump` reports "could not get idle state" while
    anything on screen animates without end, this included.
  - **Switching servers keeps the call.** With another server on screen
    than the call's, the bar's second line names the call's server
    first ("Hutch House · Theo is speaking") and the server's letter
    stands where the wave was. Pressing it swaps to that server, as the
    switcher does, and opens the room there: the room is left waiting
    (`call/pendingRoom.ts`) for that server's layout, which pushes it
    (`call/OpenCallRoom.tsx`) if the call is still in it.
  - **What the bar says and does is `src/components/CallBarContent.tsx`**,
    which reads the call itself, draws no surface and takes a `style`:
    put it on any surface under a server's screen. `CallBar.tsx` is the
    row docked on the tab bar, `CallPill.tsx` the pill on pushed
    screens (below). The room's and its space's names, the
    members' names and this account's ID come from
    `call/CallPlaceProvider.tsx`, inside `CallProvider`: one load for
    every bar, whichever server is on screen, when the call starts and
    again when the call's server says the room, its space or its
    members changed. A load that fails is tried again a few times;
    until the names are in, the bar says "Voice room" and "In a call"
    and names nobody as speaking.
  - **Where the row is drawn** follows the chip: on Android at the top
    of the drawn tab bar; on an iOS before 26 over each tab's foot, on
    top of the tab bar (`TabRowOverlay.tsx`). On iOS 26 the chip lives
    in the system tab bar's slot, and the call bar has no drawing for
    the slot yet (STOOPMOBIL-54): while in a call the slot is emptied
    and each tab's screen draws the bar as a bubble of Liquid Glass
    floating over the tab bar, where the slot was.
  - **A channel, a conversation and a thread carry it as a pill under
    their header** (`src/screens/Channel/CallPill.tsx`), since they
    cover the tab bar: the same `CallBarContent` on the header's own
    surface (`Surface.tsx`: Liquid Glass where iOS has it, the panel
    elsewhere), as far from the sides as the header and 8 under it, as
    the voice room's switch row is. The composer is not touched. The
    pill starts where the header ends as drawn (`useHeaderReach` in
    `ScreenHeader.tsx`, which measures it): the header's set clearance,
    or lower once the system's text size has grown the title's pill
    past the bar. The voice room's switch row is placed the same way.
    The screen's list, and whatever stands in for it, clears the pill by
    `callPillClearance` (`callBar.ts`: the bar's height and the 8 under
    it, nothing with no bar), added to that reach in the one number each
    screen already places everything by, so the oldest message, the
    thread's root and a spinner all start under the pill. The screens
    read whether the bar shows (`useCallBarShown`, through
    `useCallPill`), not the call, so they are not drawn again each time
    someone speaks.
    It fades in as a call starts and out as it ends, however it ends
    (`useCallPill`, over `tokens.dur` both ways; at once under Reduce
    Motion). While it fades out it shows what it last said
    (`CallBarContent` `held`), takes no touches and is hidden from a
    screen reader, and the list keeps its room until it has gone, so no
    row slides under a pill still in sight; a call starting again
    meanwhile fades it back in, live. The tabs' bar does not fade: its
    row is swapped at once. Rows in
    view stay where they are either way. The pill's room is added at
    the list's oldest end, so for a reader at that end a call ending
    moves the first rows up by the pill's height once the pill has
    faded, and a call starting
    leaves them under the pill until the reader scrolls up to them.
    That takes a screen already open under the room's (a channel, then
    the search, then the room), since a call starts on the room's
    screen; nothing moves the list for it. A voice room's screen
    never shows the pill, on either side and whichever room the call is
    in: it has the switch row there, and its Chat is the channel screen
    given `under`, which draws no header and no pill. A thread opened
    from a room's Chat is a thread, and shows it; pressing the pill
    there goes back to the room under it rather than pushing a second
    copy (`screensOverRoom` in `callBar.ts`: the bar pops to the call's
    room when it is in the stack it is drawn in, and pushes it
    otherwise). Search, settings and other pushed screens don't show it.
  - **On the Spaces tab the room you are in is tinted and says "You're
    here"** where Live was (`screens/Spaces/VoiceRoom.tsx`), once the
    join has landed.
- **Bluetooth headsets need no `BLUETOOTH_CONNECT`.** LiveKit routes
  through the audio switch that reads devices from Android's
  `AudioManager`; the one that asks for that permission (through the
  Bluetooth headset profile) is the legacy one, which it does not use.
  Not yet tried with a real headset.
- **The iPhone simulator has no microphone to publish** (LiveKit's own
  note): a join there connects, hears the room and is seen in it, and
  sends nothing. The Android emulator sends, silence when started with
  `-no-audio`, which a headless one on a Mac needs.

- **The room connects with two peer connections**, one to send on and
  one to receive on (`singlePeerConnection: false` in `livekit.ts`),
  which is LiveKit's older way and not its client's default. On the
  single connection, on a Pixel 10a, a track published by someone who
  was already in the room when the phone joined never arrived: a screen
  they shared five seconds after the join was not there, with web
  showing it, in two tries of two, and was there in three of three on
  two connections. Their voice and anything else published before the join
  arrived either way, as did everything from someone who joined later.
  Not looked into further, and not tried on an iPhone.

- **`index.js` is the app's entry**, not `expo-router/entry` directly.
  It calls LiveKit's `registerGlobals()`, which installs the WebRTC
  globals and also swaps the app-wide `URL` and `URLSearchParams` for a
  polyfill, then puts Expo's two back before Expo Router loads. The rest
  of the app keeps the `URL` it always had.
- **Import `livekit-client` with `import`, never `require`.** The two
  resolve to different files in the package, and the bundle would carry
  the client twice.
- **The native settings are set by hand in `app.json`**, with no WebRTC
  config plugin: bitcode off on iOS, and on Android the network state,
  Bluetooth, audio settings, record audio and wake lock permissions.
  On iOS it is also the `audio` background mode (`UIBackgroundModes`),
  the only one the app has, which keeps a call going in the background.
  On Android the call's foreground service and its permissions
  (`FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`) are in the
  manifest of `modules/stoop-call-service`. The LiveKit
  libraries' own Android manifests merge in one more permission
  (`BLUETOOTH_ADMIN`) and declare a screen-capture
  service that nothing starts.
- **The microphone sentence iOS shows** is `microphonePermission` in the
  `expo-image-picker` settings in `app.json`, which wins over any other
  place it could be set. It covers voice calls, voice clips and
  recording a video for a message. `expo-audio`'s config plugin is left
  out, as `expo-video`'s is: it would set a sentence of its own and, on
  Android, add a playback service and its permissions, none of which a
  clip recorded with the app in front needs. The record audio
  permission it would add is already in
  `app.json`.
- **The camera sentence iOS shows** is `cameraPermission` beside it, on
  the same terms: it covers video in a voice call and taking a photo or
  a video for a message. Android's `CAMERA` permission is in the
  generated manifest through the same plugin, so `app.json` does not
  list it.
- **Don't import `@livekit/protocol` or `@livekit/components-core`
  directly.** Neither is in the bundle today (the packages the app does
  load carry their own copies). `@livekit/protocol` needs version 1 of
  the protobuf runtime, kept in a `node_modules` of its own, and
  `metro.config.js` resolves every package from the top one only, so it
  would be handed the app's version 2 and throw as it loads. If a screen
  ever needs either, Metro needs a rule for that one package first.
- **An Android release build needs one R8 rule**, which
  `app.config.js` writes into the generated `proguard-rules.pro` on
  every prebuild. LiveKit's WebRTC library names a class it does not
  ship, and R8, which only release builds run, stops on it. A rule added
  to the generated file by hand is lost at the next prebuild, so add any
  further one to the list in `app.config.js`.
- **After pulling a change to the native settings, regenerate** with
  `make mobile-prebuild`. `expo run:ios` reuses an `ios` folder that is
  already there, and a Podfile from before LiveKit has no source for
  its pods.
- **One pre-release rides in**: `whatwg-url-without-unicode@8.0.0-3`,
  which `react-native-url-polyfill` depends on and has no stable
  release of. Any other pre-release still needs a yes first.

## Themes

The app wears the web app's themes. `src/theme/generated.ts` is written
from `web/src/themes.css`, `web/src/tokens.css`, the theme list in
`web/src/api/theme.ts` (names, tiers, blurbs) and the `--md-*` block at
the top of `web/src/styles/markdown.css` by `make mobile-theme`; never
edit it by hand (`make lint` and CI fail when it is out of date). Screens
read colours through `useTheme()` and sizes from `tokens`, the same names
as the CSS custom properties in camel case (`--text-muted` is
`textMuted`). Message Markdown draws with `markdown`: sizes in px, a
`-scale` as a multiple of the text size, and a colour as the theme key to
look up (`markdown.quoteColor` is `"textMuted"`).

`ThemeProvider`, around the whole app in `src/app/_layout.tsx`,
holds the current theme, Brownstone to start, and sets the status bar to
match; `useThemeName()` reads and changes it. The choice is made on the
Theme screen, from the You tab, and saved in the keychain: one theme for
the phone, whichever server is open, as web keeps it in the browser.
Following the system's light and dark, as web can, is not here yet.

The Stoop mark is `assets/mark.png` (with `@2x` and `@3x`), cut by
`make brand` and tinted with the theme's accent.

## Prerequisites

- Node 22 and pnpm 11. `mobile/` has its own lockfile and is not a pnpm
  workspace with `web/`.
- **iPhone:** Xcode and CocoaPods. On the phone, Developer Mode on
  (Settings → Privacy & Security); in Xcode, the team that signs the app.
- **Android:** Android Studio, which brings the SDK, `adb` and a JDK, with
  `ANDROID_HOME` set (usually `~/Library/Android/sdk`). On the phone, USB
  debugging on.
- The phone and the Mac on the same Wi-Fi, with the dev server running
  (`make dev`, on :8091). Allow the macOS firewall prompt the first time.

## Point it at the server

Type the dev server's address into Add a server, with the scheme, since
the app otherwise adds `https://`: `http://192.168.1.20:8091`. Use the
Mac's LAN address (`ipconfig getifaddr en0`), not `localhost`, which on a
phone is the phone.

The check follows the desktop app's (`docs/architecture/desktop.md` →
`GET /version`): the server must answer as Stoop and be at least
`MIN_SERVER_VERSION` (`src/api/probe.ts`), now 0.39.0, the release whose
rules for reads and for what a reply alerts the app follows. A dev build reports `dev`, which always passes. The
check runs only when a server is added: one saved before the minimum
rose is not asked again, and a call it lacks fails as a refusal, said
where the action was.

## Signing for iOS

The committed bundle ID is `org.getstoop.app`. A bundle ID belongs to
the first Apple team that builds it, and the repository names no team,
so unless you build with the project's own, build under
your own ID and team by adding two lines to
`mobile/.env.local` (read by `app.config.js`):

```sh
STOOP_IOS_BUNDLE_ID=org.getstoop.dev
STOOP_APPLE_TEAM_ID=ABCDE12345
```

A build that registers for push, on either platform, also needs the
relay's origin there,
`STOOP_PUSH_RELAY_URL=https://relay.example.org` (Notifications,
above). It goes into the app's config, not its native project: a
development build reads it from Metro, so restart Metro after changing
it; a release build carries what it was built with. Without it the app
registers for no push. An Android build needs its Firebase config as
well (Firebase config for Android, below).

Re-run `make mobile-prebuild` after changing the bundle ID or the
team. The first build of a new ID fails with "No profiles for …".
Either open
`ios/Stoop.xcworkspace` in Xcode, pick the team under Signing &
Capabilities and let it register the device and ID, or build once from
`mobile/ios` with `xcodebuild -workspace Stoop.xcworkspace -scheme Stoop
-destination id=<phone UDID> -allowProvisioningUpdates`. Then build
again as usual.

The app has two capabilities a provisioning profile must carry: push
notifications and its app group, `group.<bundle ID>` (Notifications,
above). A profile made before the app had them fails the build with
"Provisioning Profile … doesn't support the App Groups capability" (or
Push Notifications), and `make mobile-ios` cannot fix that: it does not
let Xcode change profiles. Once per team and bundle ID, after
`make mobile-prebuild`, run

```sh
make mobile-ios-provision
```

which builds once from `mobile/ios` with `xcodebuild
-allowProvisioningUpdates -allowProvisioningDeviceRegistration`, so
Xcode registers the app group with the team and makes a profile that
has both. Picking the team in Xcode under Signing & Capabilities does
the same. The phone must already be registered with the team (the
first build above did that). Then `make mobile-ios` as usual. A build with no team (the
simulator, CI) needs none of this. Push notifications need a paid
Apple Developer membership: a free account's team cannot sign that
capability, so it can build for the simulator only.

The notification service extension (Notifications, above) is a second
bundle ID, `<bundle ID>.NotificationService`, signed with the same team
and needing a profile of its own that carries the app group. The first
signed build after it was added fails with "No profiles for
'<bundle ID>.NotificationService'": run `make mobile-ios-provision`
once more (after `make mobile-prebuild`), which registers that ID with
the team and makes its profile in the same build, or pick the team for
the StoopNotificationService target in Xcode. It asks for no capability
of its own beyond the app group: not push, and no keychain group.

## Firebase config for Android

Push reaches an Android phone through Firebase Cloud Messaging, and the
app registers there with the Firebase project's config file,
`mobile/google-services.json`. It is gitignored and each machine's to
add: download it from the Firebase console, under Project settings →
General → Your apps → the Android app (package `org.getstoop.app`), and
put it at that path. The relay's service account must be of the same
Firebase project.

`app.config.js` hands the file to the build when it is there
(`android.googleServicesFile`), so re-run `make mobile-prebuild` after
adding, replacing or removing it. Without it the app builds and runs
the same, with no push (Push on Android, above).

## Make targets

From the repo root. Only `make mobile-typecheck` joins one of `make lint`,
`make test` and `make build`: lint runs it, and so does CI.

| Target | What it does |
| --- | --- |
| `make mobile-ios` | Builds onto a connected iPhone and starts Metro |
| `make mobile-android` | The same for a connected Android phone |
| `make mobile-metro` | Starts Metro for a build already on the phone |
| `make mobile-prebuild` | Regenerates `ios/` and `android/` from `app.json` |
| `make mobile-ios-provision` | One signed iPhone build that lets Xcode update the provisioning profile, after the app gains a capability (Signing for iOS, above) |
| `make mobile-theme` | Regenerates `src/theme/generated.ts` from the web themes |
| `make mobile-typecheck` | `tsc --noEmit` over `mobile/` and the web code it shares |
| `make mobile-ios-release` | A release build onto a connected iPhone, no Metro, to judge speed and motion as shipped; replaces the development build until `make mobile-ios` |
| `make mobile-android-release` | The same for a connected Android phone, generated to allow plain HTTP (below); `make mobile-android` puts the development build back |
| `make mobile-sim` | A release build onto the iPhone simulator (`sim="iPhone 16 Pro"` for another) |
| `make mobile-e2e` | The Maestro flows on a throwaway server (below) |

`mobile/ios` and `mobile/android` are generated (Expo's continuous native
generation) and gitignored. Native settings go in `app.json` or a config
plugin, never into those folders by hand.

`modules/stoop-rich-text` is native code of our own: a local Expo module,
for iOS (Swift, TextKit) and Android (Kotlin, a `StaticLayout`), that
draws a message's paragraph and holds the composer's field
(`docs/architecture/messaging.md` → The phone's rows, The phone's
field). Expo links it on its own; a change to its Swift or Kotlin needs a
native rebuild, not only Metro.

`modules/stoop-audio-route` is the second, and small: where the phone
sends its sound, when that changes, and iOS's picker of outputs, for a
call's Output control (Voice → Output, above). The same goes for a change to it.

`modules/stoop-push-keys` is the third: the keys a push is encrypted
to and a small store beside them, in the keychain and the app group on
iOS and in files of the app's own on Android (Notifications, above).
Its `android/` folder also holds the Kotlin that opens and words a
push, the extension's `Sources/StoopPush` ported file for file, and
the messaging service that shows one. The keys it reads are 113 bytes,
not iOS's 48: the private key's scalar (32), the auth secret (16), then
the public key as a 65-byte uncompressed point, which Android has no
call to work out from the scalar.

`modules/stoop-call-service` is the fourth, for Android alone: the
foreground service that keeps a voice call going in the background, and
its notification (Voice, above). It also says whether the app is in
front, with a call or without (Realtime, above).

`extensions/notification-service` is not a module but a target of its
own in the iOS project, the notification service extension
(Notifications, above): `Extension/` is what only it can compile,
`Sources/StoopPush` the logic its tests run too (Tests, below).
`plugins/withNotificationService.js` adds every Swift file of the two
to the target at prebuild, so a new file needs `make mobile-prebuild`.

CI typechecks the app but does not compile its native code. A workflow
run by hand does: debug builds for Android (Gradle) and the iOS
simulator (`xcodebuild`, unsigned), from a fresh prebuild, the
extension's Swift tests before the iOS one. Run it on a
branch that changes native code, a module or the Expo SDK:

```sh
gh workflow run mobile-native.yml --ref <branch>
```

or from the Actions tab (Mobile native build → Run workflow, the branch
in "Use workflow from"), and
follow it with `gh run watch`.

After the first install, `make mobile-metro` (or `pnpm start` in
`mobile/`) serves JavaScript to a build already on the phone, with no
native rebuild.

## Tests

The composer field's rules (marks, links, pills, blocks, typing
shortcuts: `modules/stoop-rich-text/ios/Editor` and the Kotlin files of
the same names) have unit tests of their own, a few cases per feature,
and so does where a custom emoji goes in its line (`EmojiBox`; on Android
how a line lays it out too) and how an animated one plays (`ios/Emoji`:
the frame for a time, the one clock, the frames kept and when they go,
reading a GIF), and that a mention's icon stays with its handle and a
message link's with its first word (Android):

```sh
cd mobile/modules/stoop-rich-text && swift test     # iOS, on a Mac, no simulator
cd mobile/android && ./gradlew :stoop-rich-text:testDebugUnitTest   # Android, Robolectric
```

The Android one needs `JAVA_HOME` at a Java 17 and the generated
`android/` folder (`make mobile-prebuild`).

The notification service extension's logic (`Sources/StoopPush`:
opening a Web Push message, reading the payload and the mirror, the
words) is a Swift package of its own for the same reason, tested on a
Mac with no simulator and no prebuild:

```sh
cd mobile/extensions/notification-service && swift test
```

It opens RFC 8291's own example message, reads every payload fixture
the server's tests write (`internal/push/testdata`), and runs
`cases/content.json`, the cases `src/notifications/content.cases.test.ts`
runs against the app's own wording (Notifications, above). It is not
part of `make test` or the pull request's CI, which have no Mac: run it
after changing the extension, `content.ts` or the payload; the
hand-run native workflow (Make targets, above) runs it too. What only
the extension can do (the keychain, writing the notification) has no
test: `xcrun simctl push` hands a notification to the simulator without
running a service extension, so that part is checked on a phone, with
`scripts/push-apns.mjs`.

The same logic in Kotlin (`modules/stoop-push-keys/android`) has the
same tests, reading the same fixtures and `cases/content.json` where
they are, under Robolectric like the composer's:

```sh
cd mobile/android && ./gradlew :stoop-push-keys:testDebugUnitTest
```

A case added to one side belongs in the other. The same run tests
what a message becomes (`PushNotificationTests.kt`: each payload
fixture sealed as the server seals it, the identifier for each kind,
every case that shows nothing, the mirror missing); the service around
it, which only receives and posts, is checked on a phone. It also
tests the key files and the store (the file layout, what reads as "no keys", a
write replacing a file whole), with a cipher of the test's own where a
phone has the Android Keystore, which the JVM has not: that the
Keystore's key seals and opens is checked on a phone. Like the Swift
tests they are not part of `make test` or the pull request's CI: the
hand-run native workflow runs them. The mirror's own rules
(`push/mirror.ts`) are tested with the rest of the app's pure logic,
below.

The app's pure logic that needs no React Native (`MessageBody/native.ts`,
`MessageBody/blocks.ts`, `LinkPreviews/layout.ts`,
`Attachments/layout.ts`, `Attachments/words.ts` (a file's and a clip's
words), `Attachments/bars.ts` (the bars a phone draws of a clip's 64),
`Attachments/clipSpeed.ts` (the speed voice clips play at),
`Viewer/items.ts`, `Viewer/words.ts`, `api/fileNames.ts`, `api/photoLibrary.ts` (a file added
once however many ask, its copy deleted after), `api/emojiImages.ts` (one load
however many ask, a failed one tried again, nothing kept past sign-out),
`api/movingEmoji.ts` (a GIF after its still, three at a time, a failed one
tried again, nothing kept past sign-out),
`api/files.ts` (the upload's form, a clip's fields among it; which
path a file takes by its size and the server's part size; a part's
read and its request against a file and a server faked in memory, the
size of a request, the deadline, when the engine is asked to collect,
and a failed upload carried on), `useAttachments.ts` (what a
file in parts leaves on its item, what a retry asks for, and what is
stopped and removed as an item or the composer goes), the
composer's `composerPlace.ts` (where it and the typing line stand over
the screen's foot and the keyboard), `cardKeyboard.ts` (which of a
keyboard's goings close the card on Android) and `recording.ts` (a voice
clip's level, bars, time and limit, why the microphone can't record,
what is kept of a recording and what a send takes of the files held),
`cameraClip.ts` (a camera's video marked a clip, what its upload says,
why the button can't take one and when it and the microphone are off)
and `useVoiceRecorder.ts` (over a recorder
faked in memory: Stop, Discard, the limit, a call joined, a covered
screen, the background, a refusal, one recording at a time, a recording
too short or with no file, a recorder that fails),
the header's `titleMenuRules.ts` (where the title menu's card stands closed
and open, and its words), the channel's `focusAsk.ts` (one jump per ask
to open at a message), the Pinned messages screen's `pinRules.ts`
(why its list failed, what is held after an answer, which state shows,
which events ask for the list again, when a row's words are cut, a
row's label),
the Events screen's `eventListRules.ts` (why its list failed, a server
without events among them, the groups laid out as headings and rows,
the going count, which events ask for the list again; the groups, tile
and row time are `core/eventList`'s, tested there),
the Members screen's `memberRules.ts` (what is held after an answer,
which state shows, which events ask for the list again and that
presence never does, the roster held while the socket has none, the
groups with their counts, the role badge, a row's label),
the profile's `profileRules.ts` (why it can't be shown, what stays
after a failure, which events ask again, who is a server admin, the
presence in words),
`alerts/loader.ts`, `alerts/store.ts`, `blocks/store.ts` (a load, a
later load after Ready, a block or an unblock noted at once, a load
already out not undoing either, a failed load keeping the list, a
session gone), `blocks/openedRows.ts` (a blocked person's row opened
and put back, none carried to another channel or thread, and when the
block list counts as answered), `call/call.ts`, `call/callBar.ts`,
`call/callNotice.ts`,
the voice room's `stageRules.ts` and `switchRules.ts`, `dnd/switch.ts`, `dnd/store.ts`,
`notifications/content.ts`, `quiet.ts`, `places.ts`, `focus.ts`,
`shouldAsk.ts`, `links/sharedLink.ts`, `pendingLink.ts` and
`pendingInvite.ts`, `api/invites.ts`, `api/shareLinks.ts` (an
invite's link reading back), `api/admins.ts` (which state
Server info shows), `api/clients.ts` (the instance client with a
session and without), `api/signIn.ts` (a closed server's refusal
reaching the person as sent), `push/keys.ts`, `push/subscriber.ts`
and `push/renewal.ts`,
the email step's `email/gateRules.ts` (which of the step, the screens
and the spinner an answer gives, when it asks again and when it
retries) and `screens/EmailGate/steps.ts` (which face shows, when Send
link is offered, when the server switcher row shows),
Add a space's `pasted.ts`, `landed.ts`, `createRules.ts` and
`createOnce.ts`, the New invite sheet's `inviteFormRules.ts`, and the
terms gate's
`terms/gateRules.ts` (which of the gate, the screens and the spinner an
answer gives) and `api/terms.ts` (what an Accept came to)) has unit tests beside it (`*.test.ts`), run by web's Vitest with web's
own (`make test`, `web/vitest.config.ts`).

The happy paths are [Maestro](https://maestro.dev) flows in `mobile/e2e/`,
one YAML file each, driving the app on the iPhone simulator: add a server,
sign in and see the badges on the Spaces tab's rail, see what is
waiting in each of the selected space's channels and pick another space
on the rail, long-press a channel there, mute and unmute it, copy
its link and read what it is about, read a channel from its "New" line back
to its first message while messages arrive, change and go, write in a
channel and see the message land once, react to a message from its
menu, see its chip under the message and take it back from the chip,
copy its words and delete it, long-press a message and see what its
menu offers as a member and as a moderator, pick a reaction
from the emoji picker and copy a message's link, pin a message from its
menu, see it marked and unpin it, quote a message in a
reply, cancel it, send it and see the quote go with its message, edit a
message from its menu, cancel an edit and see Save refuse an emptied
one (and keep a mention's token), open a thread from its replies line
and from Reply in thread and read it while a reply arrives, reply in a
thread, also to the channel, and edit, react and delete there, mute a
thread and see a reply in it counted as nothing new, search the space
from the channel's header and see a match, read messages in
Markdown (the marks, a spoiler revealed on a tap, a channel link that
opens the channel, an emoji-only message, a quote with a spoiler in it,
nested and numbered lists, a code block dragged sideways), see link
previews under messages (served by the seed from 127.0.0.1 while it
turns previews on, so the server runs with
`STOOP_UNFURL_ALLOW_PRIVATE`), none for a link to a message on this
server, open the menu from one and remove one, see a message's files (a
landscape and a portrait photo, the two in a grid, a PDF and a file
`scripts/mobile-e2e.sh` marks expired after the seed), open the menu
from a photo, open a photo full screen, page to the next and close
it, play a clip full screen, and share the PDF to the system's sheet, attach a photo
from the library (a JPEG of the flow's own, `e2e/media`, dated 2099 in
its EXIF so the picker's label finds it, added to the simulator's
library by the flow, a copy each run), remove it, pick it
again from the pill, and send it with words and then alone, see the
camera refused (denied as the flow launches the app), and send a PDF
picked through Files from On My iPhone (`e2e/media`, which
`scripts/mobile-e2e.sh` copies there), add a second
server from You, see the first one's count on the server chip, and
switch back from the switcher (the same server by
`127.0.0.1`, which the app counts as another), see every server on You,
switch, see Server info in a server's menu, remove one from a swipe and a long press and see its session end,
sign in again to one signed out, and sign out onto the next, edit a profile and see a taken
username refused, a rename from elsewhere arrive live and a locked username
held, pick and crop an avatar from the library and see it arrive on Edit
profile and You, create an account from a
pasted invite link and accept the terms on the gate it lands on (the
only flow that meets it: the seed accepts for every account it makes),
open an invite the way the web's open-in-app page does, then sign in and
join, and see a mention arrive in Activity, open it in its channel and
come back to it read.
They find things by the words on screen, or by a `testID` where
words won't do: text fields, the tabs, and the rail's spaces
(`space-<id>`). They run in the order `e2e/config.yaml` lists them: by their
names, in file-name order (Maestro runs a directory in no fixed order
of its own; a new flow goes in that list too). Some lean on it: the message-menu
flow has ada write in chapters, message-actions has dee write there
(ada only deletes in it, and bea only reads), quote-reply has ada
reply there (and delete the reply) and dee post and delete "Going
once", and edit has ada write there over RPC and delete what she wrote,
which the channel flow needs unread for ada with dee's first
notes alone, so the channel flow goes first. The Markdown flow opens
random from a channel link and the attach flow has ada read and write
there, which the space-channels flow needs unread, so they go last; the
activity flow, which reads everything ada has, after them.

`make mobile-e2e` runs them as `make e2e` runs the browser suite, on a
throwaway server: a fresh `stoop_mobile_e2e` database, `bin/stoop` on
:8093, and `e2e/seed.mjs` making the accounts, space and invite over RPC
with the browser suite's seed. What it made is handed to each flow as
`${MEMBER}`, `${INVITE_LINK}` and the rest. `make mobile-e2e
flows=mobile/e2e/sign-in.yaml` runs one. Name a flow that adds media
(attach, edit-avatar) on its own: Maestro can't find a flow's `addMedia` file
when several flow files are named. The whole directory is fine.

Before the flows, `e2e/setup/autofill-off.yaml` turns off the
simulator's password AutoFill in Settings. Left on, iOS takes Maestro's
fast typing into a new-password field for AutoFill and covers the field
with a strong password, so the typed one never lands. The app keeps its
real password hints; only the test simulator changes.

Once per machine:

1. Maestro and a Java runtime (17 or newer). Install the Maestro CLI from
   its [release page](https://github.com/mobile-dev-inc/maestro/releases)
   into `~/.maestro`, with Java from `brew install openjdk@17`, and put
   both on the path:
   `export PATH="$HOME/.maestro/bin:/opt/homebrew/opt/openjdk@17/bin:$PATH"`.
2. `make build`, for `bin/stoop`, and `make dev-services` for Postgres.
3. `make mobile-sim`: a release build, with its JavaScript inside, so the
   flows need no Metro. Build again after changing the app.

The flows are not in CI yet: that needs a simulator or an emulator on
the runner.

## Plain HTTP to the dev server

The dev server speaks plain HTTP on the LAN. Expo's native template
already allows that in development, so nothing in `app.json` adds it:

- **iOS:** the generated `Info.plist` sets `NSAllowsLocalNetworking`,
  which permits HTTP to local addresses (Metro relies on it too). It is
  in the one `Info.plist` every configuration uses, so a release build
  carries it as well; the release work removes it or accepts it.
- **Android:** cleartext is allowed only in the debug manifest
  (`src/debug/AndroidManifest.xml`); a release build refuses it.
  `make mobile-android-release` generates `android/` with
  `STOOP_ANDROID_CLEARTEXT=1`, which has `app.config.js` allow it in
  the main manifest too, so that build reaches the dev server. It stays
  in the generated folder until `make mobile-prebuild`.

Finding Metro on the LAN is a separate matter on iOS. The development
launcher (`expo-dev-launcher`, which `expo-dev-client` brings in) adds
two entries to that `Info.plist` at prebuild, its own sentence under `NSLocalNetworkUsageDescription` and
`_expo._tcp` under `NSBonjourServices`, and a script phase that takes
both out of the built app in every build but a debug one. A release
build so carries neither and never asks for the local network; a
development build keeps both. The script edits the built `Info.plist`,
which Xcode writes only after the notification service extension has
been copied into the app, and the launcher places its phase before that
copy, where it finds no file and does nothing.
`plugins/withDevLauncherStripPhase.js` moves the phase after the copy
and names the built `Info.plist` as its input; it can go once the
launcher places the phase there itself. The launcher does not run in a
release build on either platform: its iOS pods are linked for debug
only, and on Android a release build compiles the stand-in the library
keeps in place of its debug sources (`src/disableInRelease`).

## Code shared with web

The app keeps no copies of web code, with two small exceptions, both
for `@connectrpc/connect`, which `core/` may not import
(`scripts/check-core.mjs`): `src/api/errors.ts` repeats web's
`errorText`, and `src/api/search.ts` repeats web's `searchErrorText`,
which reads the Connect code, with its words kept once in
`core/search`. Two folders of web are shared as source, not packages:

- `@stoop/gen/*` maps to `../web/src/gen/*`, the client generated from
  the protos.
- `@stoop/core/*` maps to `../web/src/core/*`, web's code that needs no
  browser. That covers the Markdown parser, mention tokens, permissions,
  dates, the emoji (`core/emoji.ts`: the common row, the names and
  keywords and the search over them, with the Unicode list in
  `core/emojiData.ts` and the `:shortcodes:` in `core/shortcodes.ts`),
  the paths a message's and an invite's link carry and the message a pasted link
  names (`core/shareLinks.ts`), which link previews show and how
  (`core/linkPreviews.ts`), which linked messages get a card
  (`core/linkedMessages.ts`), a
  message's one-line preview (`core/messagePreview.ts`), whether do
  not disturb is on and how long it is turned on for
  (`core/doNotDisturb.ts`), badge
  counts, which
  messages run together and where the "New" line goes, the channel log
  web's timeline runs on (`core/channelLog`, which this app's channel
  screen runs on too), a channel's header
  beside it (`core/channelHeader.ts`) and the channel screen's state over
  both (`core/channelScreen.ts`), and the terms of use with their
  version and who is asked to accept them (`core/terms.ts`), and the
publisher's contact page (`core/contact.ts`), and when a sign-in stops
  counting as recent (`core/recentSignIn.ts`). Its tests
  run with web's (`make test`).

Both mappings are in `tsconfig.json`; Metro reads them too, and
`metro.config.js` watches both folders. `metro.config.js` also makes every
package resolve from `mobile/node_modules`, so the shared files use this
app's `@bufbuild/protobuf`, never a second copy from `web/node_modules`.

`tsconfig.json` includes all of `web/src/core`, not only what the app
imports yet. `make lint` and CI typecheck the app, so a web change the
app could not compile fails there. `scripts/check-core.mjs` keeps
`core/` importing only itself, the generated client and the protobuf
runtime. Anything that needs the DOM, a store, React or a web package
stays in `web/src/api/`.

# Unread and read conventions

This describes how channels, threads and direct messages decide what is
unread, where they open and when they alert. It is taken from the code
on `main` at `3d4004a4` (pull requests up to #1120): the Go server, the
web client and the mobile app. Nothing was run to produce it.

See also: [messaging.md](messaging.md)
([Reads and unreads](messaging.md#reads-and-unreads),
[Threads](messaging.md#threads),
[Direct messages](messaging.md#direct-messages)), [web.md](web.md)
([When a channel is read](web.md#the-channel-log-store),
[The side panel](web.md#the-side-panel)) and the
[mobile README](../../mobile/README.md)
([Notifications](../../mobile/README.md#notifications)).

## The rules everything follows

1. **Every timeline has one read marker per person.** A channel, a
   direct message and a thread each have their own. A marker only moves
   forward.
2. **A place opens at its first unread message**, under a "New" line
   ("New messages" on web). With nothing unread it opens at the newest
   message.
3. **Loading a page that passes the marker reads the whole place**, up
   to its newest message. A page wholly before the marker reads nothing.
4. **A message that arrives is read only if you see it land**: the place
   is on screen, you are at the bottom, and the app has your attention.
   Scrolled up, it stays unread and is counted on the pill.
5. **Only a message addressed to you can alert**: a mention, a reply to
   your message, a direct message, or a reply in a thread you are in. It
   is quiet only if you saw it land. A report also alerts the people who
   handle it.
6. **A marker that moves reads the Activity items it passes.** Reading
   an item in Activity does not move a marker. (Mark all read on direct
   messages is the exception.)
7. **A thread is read apart from the place it sits in.** Reading the
   channel or conversation does not read a reply kept in a thread.

The sections below say how each rule applies in each place, and where a
place has an exception.

## Channels

Three things are counted for a channel, and each has its own source.

| What you see | What it is |
| --- | --- |
| Bold name, dot on the space | The channel's newest message is after your marker, and the channel is not muted |
| Unread count | Messages in the channel's timeline after your marker, leaving out quiet system lines |
| Red count | Your unread mentions and replies to you in that channel, including ones kept in its threads, unless you muted the channel, its space or the thread |

- **Quiet system lines never make a channel unread:** members added or
  left, a rename, a topic change, a pin, a posting-rule change, a
  welcome. A poll, a closed poll, a reminder and an event line are not
  quiet.
- **The unread count has no author filter.** Messages from people you
  blocked count. Your own count too when your marker is behind them, as
  after a post through a token.
- **Reading the channel does not clear a red count that comes from a
  thread.** That waits for the thread to be read, or the item to be read
  in Activity.

### Opening a channel

A page is 50 messages.

| State when you open it | Where it opens | What is read |
| --- | --- | --- |
| Nothing unread | The newest message | Nothing to read |
| Unread, all within the newest page | The "New" line, with the first new message under it | The whole channel |
| More unread than one page holds | The page around your marker, at the "New" line; newer pages load as you scroll | The whole channel, including what is beyond the page |
| More than a page after the marker, but nothing in that page is new to you (your own posts, quiet lines) | The newest page | The whole channel |
| A link to an old message, everything loaded older than the marker | That message | Nothing, until a page loaded forward passes the marker or you jump to the newest |
| A link to a message that is gone | The newest page, at the bottom | By the rows above |
| Never opened, the whole channel fits in one page | The "New" line above its first message | The whole channel |
| Never opened, longer than a page | The newest page. Web lands on the "New messages" line at the top of that page; mobile lands at the newest message | The whole channel |
| Never opened, by a link to an old message | That message | Nothing, until the loaded window holds the newest message |

Opening a channel with a long backlog reads all of it at once, so coming
back later lands at the newest message, not where you stopped.

### While the channel is on screen

"At the bottom" means within 120px of it on web and 80pt on mobile.
Attention means the tab is visible and the window focused on web, and
the channel's screen is on top with the app in front on mobile.

| When a message arrives | What happens |
| --- | --- |
| At the bottom, with attention | It is shown, the list follows it, and the marker moves to it at once |
| Scrolled up, or on a page that stops short of the newest | It is not read. The pill counts it, and the channel shows unread in the sidebar and on your other devices |
| At the bottom, without attention | The list follows it and the pill does not count it. It is unread and can alert, and is read when attention returns |

Getting to the bottom, by scrolling or by pressing the pill, moves the
marker to the newest message and clears the count.

### The pill

|  | Web | Mobile |
| --- | --- | --- |
| Wording | "Jump to latest", "1 new message", "N new messages" | An arrow, or "N new" with accent text and outline |
| Shown when | Not at the bottom, or the window stops short of the newest | The same |
| Leaves out | Quiet system lines only | Quiet lines, your own messages, messages from people you blocked, and anything seen or before the marker |
| In a channel never opened | Counts as above | Counts only what arrived after the screen opened |

### What moves the channel's marker

- A page loading that passes it, or an arrival seen at the bottom, as
  above.
- Your own post from the app: a message, a reply also sent to the
  channel, a poll, closing a poll, an event, and an event's change or
  cancel line. A reply kept in a thread does not.
- Mark all read in Activity, for direct messages only.

These move no marker: a post through a personal token or by a bot, a
delivered reminder, an event's start line, and reading an item or a card
in Activity. The mark-read calls refuse a token outright.

### A voice room's chat

A voice room's chat is a channel and follows the same rules.

- **Web:** the chat is away while it is hidden, replaced by another
  panel, or behind a full-screen stage. Nothing is read while it is
  away. When it returns it opens as a channel does, with the line at
  your marker as it is then.
- **Mobile:** a notification, an Activity card or a link for a message
  in a room's chat opens the room's screen on its Chat side. No code on
  those paths joins or leaves the call. The Chat switch shows a dot
  while the Call side is shown and the chat has unread messages, unless
  the room or its space is muted. On the Call side the chat is not
  drawn, so nothing is read.

## Threads in a space channel

A thread has its own read marker, and follows the channel's rules
against it.

- **A reply kept in the thread leaves the channel alone.** It does not
  change the channel's newest message or the author's channel marker. It
  moves the author's thread marker.
- **Who is in a thread:** the root's author, the authors of its replies
  that are not deleted, and everyone mentioned by name or by group in
  it. A message that used `@channel` or `@here` adds nobody. Nothing is
  stored, so there is no follow to join or leave.
- **Who is told about a reply:** the people in the thread. A mention or
  a reply to your message in a thread is told to you whether or not you
  are in it.
- **Who is never told:** anyone who muted the thread, its channel or its
  space, anyone who blocked the author, and anyone who can no longer
  read the channel.
- **Announcement channels have no threads.**

### Opening a thread

| State when you open it | Where it opens |
| --- | --- |
| Replies counted as new for you | The "New" line above the first reply after your marker; the page around the marker when more is new than a page holds |
| Never read, and you are not in it | Its first reply, under the "New" line; a long one opens on its oldest page |
| Never read, you are in it, nothing counted as new | The newest reply |
| Read before, and you are not in it | The newest reply with no line, even when there are newer replies |
| You muted it | The newest reply |
| Opened on one reply, on web | That reply, on the page around it, with the line drawn where it falls |
| Opened on one reply, on mobile | That reply when the page loaded holds it; otherwise by the rows above. A thread already open loads the page around the reply |

### Reading a thread

The open thread is read by the channel's rule, muted or not: a page that
passes the marker reads the whole thread, a reply seen landing at the
bottom is read at once, and one that lands while you are scrolled up is
counted on the pill and stays unread. A thread never read is read only
once the loaded window holds its newest reply.

Reading the channel does not read the thread, and reading the thread
does not read the channel.

### The thread's line in the channel

The line under a root shows "N replies" and an "N new" badge.

- **"N new" counts** other people's replies after your thread marker
  that are not deleted.
- **It shows only** in a thread you are in and have not muted. Muting
  the channel or the space does not hide it.
- **Replies from people you blocked are counted.**
- **Addressed to you:** on web the badge turns red and reads "@ · N new"
  while the thread holds an unread mention or reply to you. The mobile
  thread line does not show this; mobile shows "@ · N new" on Activity
  cards only.

### Replies also sent to the channel

A reply sent with "Also send to channel" is one message in both
timelines.

- It becomes the channel's newest message, and moves the author's
  channel marker and thread marker.
- It is quiet if you see it land in either place: the channel or the
  open thread.
- Either marker passing it reads its Activity item.
- The people in the thread get a thread-reply item for it, as for any
  reply.
- Reading it in the channel does not move the thread's marker, so the
  thread's line can still count it as new.

## Direct messages

A direct message, one-to-one, a group or your own notes, is a channel
and follows the channel rules, with these differences.

- **Every message in the conversation is addressed to you.** Each one
  from someone else writes you an Activity item and can alert, with no
  mention needed, unless you muted the conversation. `@channel` and
  `@here` are plain text there.
- **Your own notes tell you nothing**, except a reminder you set there
  when it is delivered.
- **Its badge counts messages.** The number on a conversation is its
  unread count: every unread message the conversation shows. There is no
  separate red count.
- **The Messages pill is the sum** of those numbers, leaving out muted
  and closed conversations. Both show "99+" past 99.
- **A muted conversation shows no number** on web and writes you no
  items. The server still counts its unread messages.
- **Never opened, it opens on its oldest page**, at the "New" line above
  its first message, however long it is. One longer than a page is
  therefore not read by opening it: it stays unread until the loaded
  window holds the newest message. If that first page is all your own
  posts, as in your notes, it opens at the newest instead.
- **Out of view still alerts.** A message that lands while the
  conversation is open but you are scrolled up, or without attention,
  alerts as it would from any other screen.
- **Closing** a conversation only hides it from your list. The next
  message, reply in a thread, poll or reminder there brings it back for
  everyone who closed it.
- **Mark all read in Activity** moves the markers of unmuted
  conversations that had an unread item, up to the newest message whose
  item it read.
- **Events cannot be created** in a direct message.

The app icon's number on mobile and the dock number on desktop count one
per unread conversation, not one per message.

## Threads in a direct message

A thread in a direct message works as a thread in a space channel does,
including its own marker, where it opens and how it is read. What
differs is who is told and who sees "N new".

|  | One-to-one | Group |
| --- | --- | --- |
| Who is told about a reply kept in the thread | The other person | Only the people in the thread |
| Who is told about a reply also sent to the conversation | The other person | Everyone: the people in the thread as a thread reply, the rest as a direct message |
| Who sees "N new" on the thread's line | The other person, whether or not they are in the thread | Only the people in the thread |

Nobody is told who muted the conversation or the thread.

- **The conversation's marker never reads a reply kept in a thread**,
  however old the reply is. Only the thread's marker does.
- **A reply kept in a thread is not in the conversation's badge.**
- **A reply also sent to the conversation** counts in the conversation's
  badge. Either marker passing it reads its item. It counts in the badge
  even for someone who muted the thread.
- **In a one-to-one conversation a thread you are not in still opens at
  the "New" line**, since its replies are counted as new for you.
- **A thread is quiet only while that thread is on screen** and the
  reply is seen landing. Having the conversation open does not make a
  thread's reply quiet, unless the reply was also sent to the
  conversation.
- **A muted thread** tells you nothing, shows no "N new", and opens at
  its newest reply.

## Alerts and notifications

An alert is a desktop banner on web and a system notification on mobile.
Only an Activity item can raise one, so an ordinary message in a space
channel that does not address you never alerts. Each message writes at
most one item per person, by the first of these that fits: a mention, a
reply to their message, a reply in a thread they are in, a direct
message. A report also alerts the people who handle it.

### When an arrival is quiet

The test is the same in a space and in a direct message.

| What arrives | Quiet when |
| --- | --- |
| A message in the channel's or conversation's timeline | That place is on screen with attention, and the message was seen landing |
| A reply kept in a thread | That thread is open, you are at its bottom with attention, and the reply was seen landing there |
| A reply also sent to the channel or conversation | Either of the two rows above holds |

An arrival is also quiet in these cases:

- **Muted.** The server writes no item for a place, space or thread you
  muted.
- **Do not disturb** is on.
- **On web:** the browser has not granted notifications, or the desktop
  app's switch is off.
- **On mobile:** the switch for that kind is off (mentions and replies
  share one; direct messages and thread replies each have their own), or
  the switch for that server is off.

Everything else that writes you an item alerts, including a message that
lands in the place you have open while you are scrolled up.

### What reads an item

- **The channel's or conversation's marker** reads items of any kind
  whose message is in that timeline, at or before the marker. It never
  reads a reply kept in a thread.
- **The thread's marker** reads items of any kind for replies in that
  thread, at or before the marker, including ones also sent to the
  channel.
- **Reading it in Activity**, by item, by card or with Mark all read.
  This moves no marker, so a conversation's badge or a thread's "N new"
  stays, except that Mark all read on For you, or on its direct
  messages, moves those conversations' markers ([Direct
  messages](#direct-messages)).
- **A report's item** has no channel or message, so no marker reads it.
  It is read in Activity.

### Banners and notifications after the read

- **Web:** a banner closes when clicked, and a newer one for the same
  conversation, thread or mention replaces it. Reading never closes one.
  Clicking a thread reply's banner opens the channel or conversation,
  not the thread.
- **Mobile:** a notification stays only while what it points at is
  unread. A read of the channel clears its notifications up to the
  marker, also-sent replies included; a read of the thread clears that
  thread's up to its marker; a read in Activity clears by item, tab or
  section. A read on another device clears them too. Tapping a
  notification marks its item read.
- **Mobile exceptions:** a read that lands while a notification is still
  waiting for its names, up to two seconds, does not stop it showing.

### Notification grouping

On both web and mobile a conversation holds one alert and a thread holds
one, each new message replacing the last. A mention or a reply to you is
its own, in a direct message too. A reply in a direct message's thread
belongs to the thread's, unless it was also sent to the conversation.

### Push while the app is closed

Push is a separate server path. It drops, and does not hold for later,
an item that is muted, arrives under Do not disturb, is of a kind
switched off, or is for someone whose device has a live connection or
who was active on another device in the last five minutes.

## The web side panel

On web a thread opens in the side panel. On a wide screen it sits beside
the channel. On a narrow one, 768px wide or less or 480px tall or less,
it covers the channel.

- **A covered channel is not being read.** On a narrow screen any open
  panel covers it: a thread, People or Muted channels. A message that
  lands underneath goes unread and can alert.
- **When the panel closes**, what landed at the bottom underneath is
  read.
- **Leaving while covered reads nothing.** Going to another page closes
  the panel as the new page mounts.
- **On a wide screen the panel does not change how the channel beside it
  is read**, with two exceptions: a voice room's chat, which another
  panel replaces, and the hold below.
- **A voice room's own chat** in the panel does not cover the room. It
  is the room's channel and is read as one.

### Following a link to a thread

A link to a thread, such as an Activity card for a reply, opens the
thread and the conversation it belongs to behind it.

- **The conversation behind it is held unread.** Nothing in it is read,
  and what lands there goes unread and can alert.
- **The hold ends when you** scroll the conversation by wheel, touch,
  scroll keys or a press on its scrollbar; press the pill; jump from a
  quote or a system line; post in it; follow a link to a message in it;
  close the panel; or open a voice room's own chat over it. From then
  the normal rule applies.
- **A click in the conversation does not end it.** Nor does replacing
  the thread in the panel with People or Muted channels.
- **Leaving the conversation** drops the hold and reads nothing.
- **A thread link in the channel you are already in** opens the thread
  and does not move the channel. It starts no hold, and leaves one
  already there in place.
- **A reload** starts no hold: the link's parameter has already left the
  address. The panel is restored, so on a narrow screen it still covers
  the channel.
- **A link to a message that is a reply kept in a thread** lands the
  channel on the thread's root and opens the thread, with no hold.

## Where web and mobile differ

The server's rules are shared. These are the differences in the two
clients' code.

|  | Web | Mobile |
| --- | --- | --- |
| The line | "New messages" | "New" |
| The pill | "N new messages"; leaves out quiet lines only | "N new"; also leaves out your own and blocked people's messages |
| "At the bottom" | Within 120px | Within 80pt |
| A channel never opened, longer than a page | Lands on the line at the top of the newest page | Lands at the newest message |
| A thread | Opens in the side panel, beside or over the channel | Is a screen pushed over the channel |
| The channel behind a thread | Read on a wide screen, not read on a narrow one | Never read or treated as on screen while the thread is on top; read on return |
| The hold on a conversation opened by a thread link | Yes | None: the conversation is covered until you go back to it |
| A thread opened on one reply | Loads the page around it | Lands on it only when the loaded page holds it |
| The thread line's sign for a reply addressed to you | The badge turns red, "@ · N new" | Not shown on the line; Activity cards only |
| An alert after the read | The banner stays until clicked or replaced | The notification is cleared |
| Alert switches | Browser permission, the desktop app's switch | One per kind and one per server |
| A voice room's chat | In the side panel on a wide screen, or the room's page | The Chat side of the room's screen |

## Known gaps

As of `3d4004a4`, these are behaviours that break the rules above, may
surprise a reader, or were reported and not checked. Check the code
before relying on one.

### Found in the code

- **Web and mobile disagree** on where a long channel never opened
  lands, and on what the pill leaves out.
- **Web:** the pill counts messages from people you blocked, and can
  count your own while the window stops short of the newest.
- **Web:** a thread reply's desktop banner opens the conversation, not
  the thread.
- **Web:** reading never closes a desktop banner.
- **Web:** a reload during the hold on a conversation behind a thread
  link ends the hold.
- **Mobile:** a thread opened on a reply the loaded page does not hold
  does not land on it.
- **Mobile:** the photo viewer and the message menu do not stop the
  channel under them being read, or its arrivals being quiet.
- **Mobile:** the thread line does not show when a reply is addressed to
  you.
- **Mobile, iOS:** the hold that keeps the list at its newest edge while
  rows land runs on Android only, so on iOS a mention can alert while a
  tall row is still sliding into view.
- **Both:** messages and replies from people you blocked count in the
  unread count and in a thread's "N new".
- **Both:** opening a channel with a long backlog reads all of it, so
  the marker does not follow how far you read.
- **Both:** a thread you are not in but have read before opens at its
  newest reply with no line, even with newer replies, outside a
  one-to-one conversation.

### Reported, not checked against the code for this document

- **Web, narrow screen:** the channel link in a thread's header can read
  messages under the panel.
- **Web:** an open dialog or the navigation drawer hides a channel that
  still counts as being read.
- **Web:** messages that landed under the panel get no "New messages"
  line when the panel closes.

### Not tested

This document comes from reading code. These have not been run.

- Push delivery through the relay to a real phone, and whether
  notifications clear while the app is closed.
- Mobile alerts for a channel mention that lands out of view (#1112) and
  for replies also sent to a space's channel (#1114), on a phone or
  simulator. Unit tests only.
- Desktop banners from the operating system, the desktop app, Safari and
  Firefox.
- A joined voice call.
- Scroll timing on real Android and iOS devices.

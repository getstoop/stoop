Stoop 0.35.0

Stoop 0.35.0 is still a beta: the API and schema may change between
minor versions. It upgrades in place from 0.34.0, and `stoop upgrade
rollback` can take it back to 0.34.0: its one migration only adds, and
the schema floor stays at 97.

Two changes reach scripts and older apps at the upgrade: **a token can
no longer mark anything read**, and **`ListActivity` is gone**, replaced
by `ListActivityCards`. Details under "For operators" and "API changes".

**What's in it.**

- **Activity is redesigned.** On the web it is a sidebar beside the
  conversation, like Direct messages, with two tabs:
  - **For you**: Direct messages, then Mentions and replies, then Seen.
  - **Threads**: New, then Seen.
  Activity is grouped into cards: one per direct message, one per thread,
  and one per person per channel for mentions and replies. A card with
  more than one item opens as a stack of up to five lines, with a link to
  the conversation, channel or thread. Opening a card reads all of it;
  each section has its own mark-read button, and "You're all caught up!"
  shows when nothing is new. There are no counts in Activity: the bell
  shows a red dot when something is addressed to you, and a plain dot
  when only thread replies are unread. The mobile app has the same
  cards, a For you / Threads switch, Mark all read, and swipe a card to
  mark it read.
- **Each message makes its own Activity item** in direct messages and
  threads, where they used to fold into one. A muted channel, space,
  thread or conversation makes no Activity at all, and unmuting brings
  nothing back.
- **Red badges on channels and spaces count unread Activity.** A
  channel's red number is its unread mentions and replies, and a space's
  is the sum of its channels, so Mark all read in Activity clears them
  without opening each channel. Bold and the unread dots still follow
  what you have read, so a channel with unseen messages stays bold.
  Marking direct messages read in Activity reads those conversations too.
- **Only the apps mark things read.** A message posted with a personal
  token no longer marks the channel read for its author: it shows as
  unread until you open it. Unblocking no longer brings old red counts
  back.
- **An alert can no longer be lost or stuck.** A message's Activity is
  saved together with the message, so a read at that moment can't leave
  an alert behind it, and a failure to save it fails the send instead of
  dropping the alert.
- **An open page asks to be refreshed after an upgrade.** A web or
  desktop tab that was open across a server upgrade shows "Stoop has
  been updated." with a Refresh button.
- **Emoji.** Hovering an emoji in a message shows it large with its
  `:name:`, and a reaction's hover lists who reacted. A large custom
  emoji in an emoji-only message now lines up with standard ones. In the
  mobile app, animated custom emoji now play in messages and in the
  reaction picker (not with Reduce Motion on).
- **After a push outage**, only the newest notification for each
  conversation or thread is sent, not every one that was waiting.

**For operators.**

- **One migration, not a contract.** 00102 marks read, once, the
  Activity items a read marker has already passed (left unread before by
  tokens that moved a marker). 0.34.0 starts against the result, so
  `stoop upgrade rollback` works; items it marked read stay read.
- **Scripts that mark things read with a token stop working.**
  `MarkChannelRead`, `MarkThreadRead` and `MarkActivityRead` refuse every
  token, personal or a bot's, whatever it holds.
- **Use a mobile build from this release with this server.** Older
  mobile builds call `ListActivity`, which is gone, so their Activity tab
  will not load. The web and desktop apps come from the server, so they
  are always in step.
- **A big `@channel` holds the channel a little longer** while its
  Activity is saved: about 200 ms for 5,000 members on a laptop, where it
  was about 65. The send itself takes as long as before. An ordinary
  message is unchanged.
- **No new environment variable.**
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged.
- **Dependencies.** None moved in the server, the web app or the mobile
  app.

**API changes.**

- `ListActivity` and its messages are removed. `ListActivityCards(tab)`
  replaces it: every unread card on the tab, then up to 50 read cards
  from the last 7 days, with `for_you_alert`, `threads_alert` and
  `threads_unread` for the badges. New: `ActivityTab`, `ActivitySection`,
  `ActivityCardKind` and `ActivityCard`; `ActivityItem` gains
  `mentions_entire_channel` (12) and `mentions_here` (13).
- `MarkActivityRead` also reads by `tab` (3), `section` (4) or
  `card_keys` (5). Its response drops `unread_count` (1, reserved) and
  carries `for_you_alert`, `threads_alert`, `threads_unread` and
  `read_ids`. Reading everything, For you, or its Direct messages
  section also moves the read markers of the direct messages it read.
- `MarkChannelRead`, `MarkThreadRead` and `MarkActivityRead` refuse any
  token.
- `SendMessage` from a session moves its author's markers and publishes
  their `ChannelRead` or `ThreadRead` before the message; through a token
  it moves nothing.
- `Channel.alert_count` is now the caller's unread mention and reply
  Activity items in the channel.
- No `ActivityItemCreated` is sent to a muted recipient.
- The realtime event `ActivityRead` (43) goes to your own devices when
  Activity is read, with the three badge flags. `Ready` gains
  `web_build` (6), the id of the web app the server holds.
- `stoop-mcp` leaves unread counts out of its lists for a bot.

**Schema.** 102, up from 101; the floor stays at 97.

**Pinned alongside this release:** LiveKit, Postgres, `cloudflared` and
the noise-removal model are all unchanged from 0.34.0.

**Known issues.** As 0.34.0's: deleting a message above the part of a
channel you are reading shifts the view by its height; an audio
attachment starts over if its row is scrolled far enough away to be
removed from the page and then comes back; two quick jumps land on
whichever the server answers first; a display name change reaches other
people's open tabs on reload; with everything in a channel unread, the
"New messages" line can move as older messages load; the welcome editor
cannot stop typing at the 4,000-character limit, so its counter turns
red past it and Save is refused; after a block or unblock made in one
tab, the badges in another open tab can stay as they were until that tab
is reloaded; when the retention sweep removes a pinned message, an open
tab keeps showing its pin line's excerpt until it is reloaded; taking
someone out of a space can fail with an error when it collides with
another change to the same channels at the same moment (trying again
works), and a ban that fails this way leaves the person banned but still
a member until the ban is made again; the times the reminder form shows
beside its choices come from the device's clock, so on a device whose
clock is wrong they differ from the time the server sets, which the
notice then shows; a reminder that is dropped at its time tells nobody,
the person who set it included; a reminder left waiting by someone who
has gone still counts toward their 50 until its time passes; on mobile,
if the device's time zone changes while the app is open, Find a time can
post a time on the wrong day and name the zone with the wrong offset
until the app is restarted; on web, a time typed inside the hour a clock
change skips is moved an hour later without a message; on mobile, the
last line of the Find a time form's zone note stays dimmed at the end of
its scroll; a clip a device cannot play is shown as a download card, and
which devices play which clips has not been checked everywhere (a camera
clip from an Android phone can be HEVC, which some browsers do not
play); a voice clip stops playing when its row is scrolled far enough
away to be removed from the page; a camera clip closed from its review
is discarded without a question; a portrait video sits in a wide frame;
on Android, Camera in the attach sheet takes a photo only, and video is
the message box's camera button; the alert for a reminder names the
person who set it as its sender, in your own notes too, and your own Do
not disturb or mute silences it; the web plus menu has no arrow-key
movement; the Aa choice reaches other open tabs on reload; an image
uploaded before the server measured sizes still grows its row as it
loads; a server icon or description changed by an admin reaches other
people's open apps when they next reconnect or come back to the window,
not at once; removing the icon within moments of uploading one can bring
the uploaded one back, and Remove again clears it; in a narrow race
between two admins changing the icon at the same moment the server can
name an icon that does not load, shown as the letter until the icon is
set again; an upload in parts does not carry on after the page is
reloaded or the app restarted, and starts over; on mobile, a file over
the cap shows a chip whose reason can be cut short ("Too big — 500…");
the mobile app has no switch for making a new channel an announcement
channel; on web, a space's unread dot can stay after its channel is
read, when the list of spaces was being fetched at that moment, until
the list is next fetched; someone with your profile open keeps seeing your local time after you
turn it off until their app next fetches the profile; the mobile app
does not report its time zone and has no switch for local time; a
private voice room cannot be left from mobile; a thread whose first
message is already deleted cannot be deleted from mobile; in a channel you have never
opened, old reminders ring once as you scroll to them; on mobile, Jump
to latest can flicker images and stop a voice clip that is playing; on
mobile, a row that grows after a jump lands on it, such as by a late
link preview, is not placed again; on mobile, leaving a channel on
another device does not clear this device's notifications for it; on
Android, Back and a tap outside do not close the Block and Leave
confirmations, and TalkBack can reach the messages behind an open title
menu; on mobile, a channel link in a reminder cannot be opened with a
screen reader; a server restart forgets which devices were in use until
they next report; on mobile, closing a full-screen share while the phone
is held sideways shows the room turning upright for a moment; on mobile,
a camera drawn across the width of the phone can be received at 1080p,
which is heavy on mobile data; two screens shared at once have not been
tried on a phone; on mobile, blocking someone from a Members list leaves
the notifications already delivered from them in the tray; on web,
setup's voice step still draws its status its own way, not as the new
status line; on web, the call's output cannot be chosen in Safari or
Firefox, which give a page no way to move it, and the choice is not kept
from one call to the next; clips and notification sounds stay on the
system's default output whatever the call plays through; the microphone
menu's level test while muted has not been checked in Safari on an
iPhone, where opening the microphone a second time may quiet the call's
own; in a narrow window with the chat panel open, the stage's bar can be
wider than the stage; switching the output has been checked by ear on
few devices, and Motion's frame rate and size have not been measured on
every platform; there is no event when a block changes, so after a block
or unblock made in one tab or on one device, another keeps showing that
person's messages, or their placeholders, until it next fetches the
block list: on web when the tab reconnects or is reloaded, on mobile
when the app next connects to the server; a blocked person's message
opened with Show comes back opened if they are unblocked and blocked
again without leaving the channel; a "pinned a message" or "poll closed"
row still shows an excerpt of a blocked person's message; a moderator or
admin who has read the Activity item for a report hears nothing of later
reports in the same case; someone made a moderator gets no Activity item
for reports already open, only the count; each Reports queue shows the
latest 100 and has no further pages; on web, View in channel for a
reported thread reply shows the channel at the thread's first message
and does not open the thread; with attachment retention shorter than
message retention, a report's copy keeps a file's name after the file
has expired, until the message itself is deleted; a report of a person
sent at the moment their account is deactivated or deleted can still
open a case, which can be closed either way; on mobile, closed reports
cannot be listed and a deactivation made through a report cannot be
undone; on mobile, a report's notification stays in the tray after its
case closes, and a banner for a new report still rings while the Reports
screen is open; on mobile, the terms step offers no way to another
server, and a notification or link tapped meanwhile opens once the terms
are answered; on mobile, badges and alerts for a server still arrive
while its terms step is showing; on mobile, Decline at the terms step
takes the server off the app's list, as Sign out does; on mobile,
Message from Server info opens no conversation when that server's terms
step is showing, and the conversation is on the Messages tab afterwards;
on web, the "Send report and block" button's label is below 4.5:1
contrast in the Brownstone and Boardwalk themes; on web, focus is not
put back after a report dialog opened from a person's card closes;
someone going to an event who has blocked its creator is told nothing at
its start; the Events page and screen show the first 100 events and have
no further pages; a voice room created or deleted while the event form
is open may not show in, or leave, the form's list of rooms; the event
form on web accepts a few malformed links that the server then refuses,
on the Link field; the Google Calendar and Outlook links are not
documented formats and may stop working, and the Outlook link is for
personal accounts; on mobile, Add to calendar on iOS 16 says "Couldn't
open the calendar"; after a jump to an older part of a channel, an
event's start line can show Join when the event has since been moved or
cancelled; on mobile, Invite people in the space's row of buttons does
nothing; the server does not put a held person out of a voice room,
pushes still reach a held account, and a reminder a held person set
earlier still posts; on mobile, a call on one server carries on when
that server begins to hold the account while another server is on
screen, until the first is opened; on mobile, while a server shows the
email step a notification tapped for another server does not open it,
and the held server's badges wait until it is opened; on mobile, the
email step has no way to delete the account; on mobile, an address typed
at the email step and not yet sent is shown to another person who signs
in to the same server before the app is closed; on mobile, "Confirm it's
you" at the email step has no Resend or check button while a link is
out; on the confirm page, when the browser is signed in as an account
other than the link's, Use a different address leads to the signed-in
account's own step or account page; a person held for an address can
stay on the email step for a few seconds after their link confirms on
load, when the page's next request for the account fails; on web,
refusals that are not about the address, other than the email limit, are
still shown on the address field; an email address at an IPv4 literal is
still accepted; Remove background noise turns itself off when a Mac
sleeps with a call open, since the audio stops while it sleeps; its
message says the computer could not keep up also when the model failed
to download or start; a clip or recording open on the same microphone
while the switch is flipped can leave the call with the recording's kind
of noise suppression until the recording ends; the camera and microphone
check shows nothing when a test could not be made or the microphone was
lost during one, and returns to its start; it makes no screen-reader
announcement when recording starts or stops; in the desktop app, a push-
to-talk key held down at Record leaves you unmuted when the test ends;
now and then a microphone is sent as two channels without silence-
skipping, as it was in earlier releases (a race inside LiveKit's
negotiation); a how-to for the relay that replaces an incoming webhook
is not written yet; `stoop admin demote` does not put a bot already in a
voice room out of it; what was typed into New bot is lost when "Confirm
it's you" interrupts it; an ordinary member sees no notice on the
profile of a stopped or deactivated bot; the mobile app's bot profile
has not been tried on a device; a reminder made through `stoop-mcp`
cannot be listed or cancelled through it; `stoop-mcp` is not built for
Windows, and its upload folder is not meant for it.; on mobile, animated custom
emoji show as stills in the composer; custom emoji are added and removed on the web only, and the
mobile composer has no emoji button; the mobile composer's custom emoji
have not been tried on a phone, nor with VoiceOver, TalkBack or
dictation; after someone's role or Who can add emoji changes, Add emoji
can show or stay hidden wrongly until the emoji list is next fetched
(the server still decides); an app left open and visible counts as
activity for Last active; the voice check does not cover a deleted
channel's room, so if closing it fails the people in it stay until they
hang up; the reconnect after a sleep has not yet been tried with a real
sleep during a call. Newly listed: on mobile, animated
custom emoji in messages and the picker have not been tried on a
physical iPhone, and their battery use has not been measured; on iOS,
Activity's dots use the system's plain red badge and bell symbol; a
message your own tool posts with a token shows as unread to you, and in
a direct message its 1 on Messages is not cleared by Mark all read,
since your own message has no Activity item; deleting a space at the
moment a message in it alerts someone can fail one of the two (trying
again works).

Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.34.0:

- Mobile: custom GIF emoji play in the reaction picker (b01b9640)
- Mobile: picker cells drop the still placeholder; any visible row plays (a63a3c05)
- Mobile: every picker cell starts with its still and waits its turn (ce0ad4c5)
- Mobile: animated custom emoji play in message text (STOOPMOBIL-140) (7132ded9)
- Mobile: a revealed emoji plays however late, and review fixes (STOOPMOBIL-140) (5ea5ba8e)
- Activity: one item per message, none for muted recipients (STOOP-709) (baa2e4ac)
- Activity: docs and push comments for one item per message (STOOP-709) (9ed59e43)
- Push: only the newest unread item per conversation or thread is pending (STOOP-709) (5de13b5e)
- Activity cards: the proto for ListActivityCards and MarkActivityRead by tab (STOOP-710) (788ba4da)
- Activity cards: list by place, count cards, and mark read by tab (STOOP-710) (7c2dbd8c)
- Activity cards: the proto for a thread card's first unread reply (STOOP-710) (567c8ab9)
- Activity cards: a thread card names its first unread reply (STOOP-710) (139a4578)
- Activity cards: a thread's first unread reply goes by the message (STOOP-710) (a6b5e024)
- Activity cards: the proto for unread item counts per tab (STOOP-710) (1d33e3e0)
- Activity cards: count unread items per tab beside the cards (STOOP-710) (20fe8767)
- Activity cards: the proto for threads_unread, and threads_items as addressed items (STOOP-710) (f6a48ada)
- Activity cards: Threads counts what is addressed to you (STOOP-710) (5bf5e5fe)
- Activity cards: the proto for DM cards, badge flags and sections (STOOP-710) (358f5caf)
- Activity cards: DM cards, five items a card, badge flags and sections (STOOP-710) (fddb357a)
- Activity cards: the proto for reading whole cards and the ActivityRead event (STOOP-710) (61538291)
- Activity cards: read a whole card, tell other devices, and let a DM's marker clear its card (STOOP-710) (a1575044)
- Activity: a late item in a direct message is born read behind the channel marker (STOOP-710) (d1540d95)
- Activity cards: the proto for the ids MarkActivityRead read (STOOP-710) (e5776795)
- Activity cards: MarkActivityRead names the items it read (STOOP-710) (1196f1fc)
- Web: Activity moves into the sidebar as cards (STOOP-711) (2a5ddd2f)
- Web: Activity leaves DMs out (STOOP-711) (9796f4c1)
- Web: browser specs for the Activity sidebar (STOOP-711) (0731ad54)
- Web: stack items on one line, the chevron turned, the tag not drawn twice (STOOP-711) (405f121f)
- Web: browser specs follow the Activity sidebar (STOOP-711) (ce36bc49)
- Docs: the web's Activity sidebar in messaging.md (STOOP-711) (a9dc8624)
- Web: a thread card opens at its first unread reply (STOOP-711) (5a0018f7)
- Web: review fixes for the Activity sidebar (STOOP-711) (6a1fcf67)
- Web: the stack's styles in their own sheet (STOOP-711) (86061ec4)
- Web: opening Activity on a phone keeps the drawer open (STOOP-711) (f52cce6a)
- Web: opening Activity keeps the reader's place in the channel (STOOP-711) (2d8aa073)
- Web: a kept place lands without a flash; modified clicks open as links (STOOP-711) (10b0b5f2)
- Web: a kept place falls back to the nearest message past a divider (STOOP-711) (049b4d4d)
- Web: Activity's read cards are Seen, bordered, under "You're all caught up!" (STOOP-711) (b97406a9)
- Web: center "You're all caught up!" (STOOP-711) (26958962)
- Web: the rail's Activity is a ringing bell (STOOP-711) (d7681f9d)
- Web: Activity's badges count unread activities; a new stack's chip is badged (STOOP-711) (83d2a6e9)
- Web: plain thread replies dot Threads and the bell; only an @ is red (STOOP-711) (5981d15e)
- Web: Activity's dots, DM cards, stacks for every card, section buttons (STOOP-711) (577cbd40)
- Web: Activity's red dot sits at the bell's corner (STOOP-711) (0d9a3d96)
- Web: Activity's card list scrolls under its heading and tabs (STOOP-711) (77b9e4bf)
- Web: links to the channel open in Activity stay in Activity (STOOP-711) (c8176d60)
- Web: Activity review fixes: open stacks hold, whole cards read, ActivityRead (STOOP-711) (d1ece906)
- Web: Activity's refetch asks again after a first load that was out (STOOP-711) (0d5a4e53)
- Web: text tabs move into the kit (STOOP-711) (4f5856db)
- CI: sign in to Docker Hub before pulling images (03cde068)
- Web: text tabs in their own kit sheet (STOOP-711) (ae40ade9)
- Mobile: Activity as cards, with For you and Threads (STOOPMOBIL-151) (587920e3)
- Activity: remove ListActivity (STOOPMOBIL-151) (563f5bce)
- Mobile: Activity review fixes (STOOPMOBIL-151) (a7adefe5)
- Mobile: an empty Activity tab says You're all caught up (STOOPMOBIL-151) (43c92eb1)
- Mobile: a read leaves New at once, before the refetch (STOOPMOBIL-151) (e91ba6fd)
- Mobile: Activity says Seen, draws card borders, and says You're all caught up! (STOOPMOBIL-151) (c8a54678)
- Mobile: an open stack's lines keep the cards' gap (STOOPMOBIL-151) (b53c019f)
- Mobile: switching Activity's tabs swaps the list at once (STOOPMOBIL-151) (4a38c2da)
- Mobile: You're all caught up! is centred (STOOPMOBIL-151) (b62dee93)
- Mobile: Activity's badges count unread items; a new stack's chip is badged (STOOPMOBIL-151) (a701286b)
- Mobile: plain thread replies dot Threads and the tab; only an @ is red (STOOPMOBIL-151) (7e06c3ee)
- Mobile: the Activity tab's thread dot is the unread dot (STOOPMOBIL-151) (862525be)
- Mobile: on iOS new thread replies alone show the bell with a dot (STOOPMOBIL-151) (4999234a)
- Mobile: Activity's dots, DM cards, stacks for every card, section buttons (STOOPMOBIL-151) (83a08778)
- Mobile: Activity review fixes: whole places read, ActivityRead (STOOPMOBIL-151) (49e133bf)
- Mobile: reading a conversation from Activity clears its threads' notifications too (STOOPMOBIL-151) (be0c7446)
- Mobile: a whole card's read clears its notifications by the ids read (STOOPMOBIL-151) (a58f8164)
- Mobile: an open stack stays open once it is read (STOOPMOBIL-151) (3dfa2606)
- Mobile README: what reading activity clears, direct messages included (STOOPMOBIL-151) (bb35b2d0)
- Mobile: Activity's dots are spoken as Unread messages (STOOPMOBIL-151) (b2b9d5ad)
- Web: an open page asks to be refreshed after a server upgrade (STOOP-714) (c4b18013)
- Web: a called-off refresh never lets a later shared link past the gate (STOOP-714) (5bc2feb7)
- STOOP-715: save a message's activity items with the message (91a9ea6b)
- STOOP-715: describe activity as saved with its message (10970b5a)
- STOOP-715: write every activity item unread (38143d71)
- Emoji: level large custom emoji; hover previews on emoji and reactions (1c7f123f)
- STOOP-715: correct what waits on a removal, in docs and comments (709fde92)
- STOOP-713: count red badges from unread activity items (29bc93f7)
- STOOP-713: marking direct messages read in Activity reads them (119afd43)
- STOOP-713: refresh red counts on web and mobile when Activity is read (c4ba5af7)
- STOOP-713: leave a DM unread past a marker that stopped short (723a6134)
- E2E: reaction chips are named by their label now, not a title (3a3886df)
- STOOP-713: count only what is past the marker, and lock conversations (a99d68a3)
- STOOP-713: the mentions spec checks unread before opening the space (52ee0216)
- Emoji names: every emoji in the list, text-style ones too (19f69695)
- STOOP-713: only a session reads, and red counts are unread items (545fcea7)
- STOOP-713: leave unread counts out of the MCP lists for a bot (e584c5e3)
- STOOP-713: clients read a post by the marker, not by its author (9cd43a94)
- STOOP-713: docs and proto comments for the one read rule (637b92b3)
- STOOP-713: name the posting-paths test's fixture in full (4556ea3c)
- STOOP-713: correct text the session-only rule left behind (36a3dbfb)
- STOOP-713: the token option no longer says it changes read markers (e4a97536)

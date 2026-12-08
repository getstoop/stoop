Stoop 0.30.0

Stoop 0.30.0 is still a beta: the API and schema may change between
minor versions. It upgrades in place from 0.29.0 with five migrations,
all additive, so `stoop upgrade rollback` takes it back. What 0.29.0
does with what 0.30.0 made is under "For operators". Two things reach
everyone on the server with this upgrade: each person is asked to accept
the terms of use before they carry on, and the server's admins are
listed to every signed-in member. Both are under "For operators" too.

**What's in it.**

- **Report a message.** A member can report someone else's message or
  poll in a space's channel or thread to the people who moderate that
  space. On web it is the flag in the message's toolbar; on mobile,
  Report message in the long-press menu.
  - The form has five reasons (harassment or bullying, spam, explicit or
    violent content, illegal or dangerous, something else) and an
    optional note of up to 500 characters. It says that the space's
    admins will see the message and who reported it, and that the author
    is not told.
  - Not offered on your own message, in a direct message, on a deleted
    message, or on a system row other than a poll.
  - Reporting the same message again changes nothing, and the answer
    never says whether anyone else reported it.
  - A person can send 10 reports at once and then one more every 6
    minutes, counting reports of messages and of people together.
- **A Reports queue for a space's moderators.** A report goes to
  everyone who may moderate messages in the space: its owner, its
  admins, and a server admin who has joined it. A moderator is never
  shown a report of their own message.
  - **On web** it is Space settings → Reports, with the count of open
    reports. Each open report is a card: the author, the channel, a copy
    of the message as it was first reported, and who reported it, why
    and when. The actions are View in channel, Dismiss, and Remove
    message, which asks first. A message edited since shows both as
    reported and as it reads now.
  - **On mobile** a Reports row with the count sits at the top of the
    space's channel list while any report is open, and opens the same
    cards with the same three actions.
  - **A private channel is covered.** Every moderator of the space sees
    the copy of the reported message, whether or not they are in the
    channel. One who is not gets the copy and no link into the channel,
    and can still remove the message.
  - Deleting a reported message in its channel closes its report as
    removed.
  - Closed reports are listed on web, under Closed, with the outcome and
    who closed each, and are kept for 90 days.
- **Report a person.** A member can report another person from their
  profile: Report, above Block, in the profile's menu on web (the
  profile page and the person's card) and on mobile. It has the same
  reasons and note. It goes to the server's admins, not a space's, and
  the person reported is never told. It is not offered for yourself, a
  bot or a deleted account.
- **A Reports queue for server admins.** Reports about people are worked
  by server admins. An admin is never shown a report about themselves.
  - **On web** it is Server admin → Reports, with a count on the tab and
    a red dot on the Server admin entry while any report is open. A card
    shows the person, who reported them and why, and how often they and
    their messages were reported in the last 90 days. The actions are
    Dismiss and Deactivate account, which asks first and does what
    deactivating from Accounts does. The owner and the last active admin
    cannot be deactivated.
  - Closed reports are kept for 90 days. A deactivation made through a
    report can be undone from the Closed list on web with Reactivate
    account.
  - **On mobile** a server admin has a Reports row on the You tab, with
    the count, which opens the open reports with Dismiss and Deactivate
    account. The closed list and Reactivate account are on web only.
- **Moderators and admins are told of a report.** A report of a message
  puts an item in each moderator's Activity and sends a push; a report
  of a person does the same for each active server admin. Selecting
  either opens the queue.
  - The push for a reported message names who reported it and the space,
    never the message's text. The item and the push for a reported
    person name who reported and nothing else: never the person
    reported.
  - No mute silences these and there is no switch for them. Do not
    disturb holds the banner and the push as it does any other.
  - A later report in the same case refreshes an unread item and pushes
    nothing again. The item goes when the case closes.
- **"Also block" in the report forms.** Both report forms have an "Also
  block" row for the author or the person, unticked to begin with.
  Ticked, the report is sent first and the block follows only if the
  report was accepted. It is not shown for someone already blocked or a
  deleted account.
- **A blocked person's channel messages are placeholders.** On web and
  mobile, a message in a space's channel or thread by someone you
  blocked is one line, "Message from someone you blocked", with Show. An
  opened message is marked "Blocked" and can be hidden again; what was
  opened is forgotten on leaving the channel or thread.
  - A poll or a delivered reminder of theirs is a placeholder too. A
    thread they started keeps its line and its reply count.
  - The hiding is done by the app from your block list. Nothing changes
    for anyone else, the blocked person cannot tell, and unread counts
    and bold channel names are as they were.
  - Left as before: search results, pins, quotes of their messages and
    reply headers, and their reactions.
  - **Blocked people on mobile.** The You tab has a Blocked people row
    for the current server, with Unblock on each person, a deleted
    account included.
- **Terms of use.** A person accepts the terms of use before they reach
  the app: on web after sign-in, on mobile before each server's screens.
  Accept lets them in and the server records the version accepted, so
  they are not asked again until the terms change. Decline logs them
  out; on mobile it signs out of that one server.
  - The text is the same on every server and is published with the app
    by getstoop LLC. It can be read again under Account settings → Terms
    on web and from About on mobile.
- **The server's admins are listed.** On web, account settings has a new
  About this server entry: the server's icon, name and description, then
  the server's admins, the owner first, each with a Message button. On
  mobile the same is Server info, in the long-press menu of a server's
  row on the You tab.
  - Under the admins on web, a card named The app says Stoop is
    published by getstoop LLC and links its contact page, for matters
    about the app and not about your server.
- **About Stoop on mobile.** An About screen, from the Welcome screen
  and the You tab, says who publishes the app, links the getstoop LLC
  contact page, and holds the terms of use and the app's version.
- **Deactivating an account puts the person out of voice rooms.**
  Before, someone deactivated during a call stayed in it until they
  left.
- **The space header on web has its actions in view.** Invite people,
  Copy link, Mute space and Reports are a row of icon buttons under the
  space's description, each for those who may use it. Reports carries
  the count of open reports. People who manage the space get a gear for
  Space settings beside the ⋮ menu, which keeps About this space,
  Integrations and Leave space.

**For operators.**

- **Five migrations, all additive.** 00083 adds
  `users.accepted_terms_version` (default 0). 00084 adds the tables
  `message_reports` and `message_report_filings`. 00085 adds
  `activity_items.report_id`, lets `activity_items.channel_id` be null
  and widens the check on an item's kind. 00086 adds `user_reports` and
  `user_report_filings`. 00087 adds `activity_items.user_report_id` and
  widens the same checks. Nothing is backfilled or rewritten. There is
  no contract migration; the floor stays at 70.
- **Rolling back to 0.29.0** needs nothing undone. 0.29.0 ignores the
  new tables and columns. While it runs nobody can report anything or
  work a queue, and the Activity items for open reports are left out of
  the feed and its count. A reported message deleted meanwhile leaves
  its report open, to be dismissed after the return to 0.30.0. Accepted
  terms are kept. A mobile app built from 0.30.0 does not work against
  0.29.0: see the mobile app below.
- **Everyone is asked to accept the terms of use**, existing accounts
  and admins included, the next time their web app loads after the
  upgrade, and on mobile once they have the new app. Tell your members
  before you upgrade. The terms name getstoop LLC as the app's publisher
  and the server's operator as responsible for the server and what is on
  it, and they set a minimum age of 13. There is no setting to change
  the text or to turn the step off.
- **The server itself refuses nothing on account of terms.** Bots,
  personal tokens, webhooks and other API clients carry on as before,
  and so does a mobile app from before this release.
- **Your server's admins are shown to every signed-in member**, by name,
  handle and picture, the owner marked, under About this server on web
  and Server info on mobile. They are never shown on the login page.
  Look at who holds the server admin role before you upgrade.
- **Any signed-in member can now send a direct message to a server
  admin**, sharing a space or not. Blocks work there as everywhere else,
  and a blocked admin stays on the list. A deactivated admin is not
  listed and cannot be reached this way.
- **Who receives reports.** A report of a message goes to the space's
  owner and admins and to a server admin who has joined the space; a
  report of a person goes to every active server admin. Each gets an
  Activity item and a push, with no switch for either.
- **A report keeps a copy of the message**: its text and the names of
  its files, not the files. Moderators of the space see that copy, of a
  message in a private channel they are not in too. The copy is emptied
  when message retention deletes the message. A closed report, of a
  message or a person, is deleted 90 days after it closed; an open one
  is kept until someone closes it. Deleting an account deletes the
  reports that person sent and the reports about them as a person.
- **A new hourly job**, `sweep_reports`, deletes closed reports past
  their 90 days. Diagnostics lists it as "Report retention". The 90 days
  is fixed.
- **Outgoing webhooks are not sent the two new report events.**
- **No new environment variable, server setting or permission.** The
  queues use permissions that exist: `messages.moderate` for a space's,
  `instance.users.manage` for the server's.
- **The web app links to `getstoop.org/contact`** from About this
  server. It is a link people follow themselves; the server contacts
  nothing new.
- **Update the mobile app along with the server.** A mobile app from
  before this release has no terms step, no way to report and no queues,
  and shows a blocked person's messages in full. It is never pushed a
  report. In its Activity a report of a message reads as a mention that
  opens nothing useful, and a report of a person reads as a direct
  message whose preview is "Message deleted".
- **The mobile app** built from this release needs a 0.30.0 server in
  practice, though its own check still accepts 0.24.0 or newer. An older
  server cannot record the terms being accepted, so the app stops at the
  terms step, and it refuses the app's push registration, which names
  the two report kinds. Upgrade the server before people update the app,
  and expect the same if you roll back.
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged.
- **No dependency moves** in the server, the web app or the mobile app.

**API changes.**

- `ChatService` gains `ReportMessage`, `ListMessageReports` and
  `ResolveMessageReport`. `ReportMessage` needs `messages.read` and
  takes a message, a `ReportReason` and a note of at most 500
  characters; past the limit it is `ResourceExhausted`. The other two
  need `messages.moderate` in the space. `ResolveMessageReport` takes
  `REMOVE` or `DISMISS`; a case the caller may not close, or about their
  own message, is `NotFound`.
- `ChatService` gains `ReportUser`, `ListUserReports` and
  `ResolveUserReport`. `ReportUser` needs `preferences.manage`, is
  refused for the caller themselves and for a bot, and shares
  `ReportMessage`'s limit. The other two need `instance.users.manage`.
  `ResolveUserReport` takes `DEACTIVATE` or `DISMISS`; on a case already
  closed the other way it is `FailedPrecondition` and changes nothing.
- A new file, `chat/v1/report.proto`, holds `MessageReport`,
  `UserReport`, their filings, `UserReportSubject` and the enums
  `ReportReason`, `MessageReportStatus`, `MessageReportOutcome`,
  `UserReportStatus` and `UserReportOutcome`.
- `ActivityKind` gains `ACTIVITY_KIND_REPORT` (5) and
  `ACTIVITY_KIND_USER_REPORT` (6). On an `ActivityItem` of either kind
  `channel_id`, `message_id` and `thread_root_id` are empty and `muted`
  is never set; a person report's has no `space_id` and no `preview`
  either. A client that reads every item as pointing at a channel must
  handle these.
- `Space` gains `open_report_count` (field 16): the open reports the
  caller would list, zero for anyone without `messages.moderate`. It is
  set by `ListSpaces` and `GetSpace` only.
- The realtime `ServerEvent` gains `reports_changed` (field 40, carrying
  `space_id`), sent to each moderator of the space, and
  `user_reports_changed` (field 41, empty), sent to each active server
  admin. Neither carries a count: a client fetches again.
- `AuthService` gains `AcceptTerms`, which takes a version of 1 or more
  and only moves the stored version forward. It needs `profile.manage`
  and is refused for a bot. `User` gains `accepted_terms_version` (field
  16; 0 when none is accepted).
- `InstanceService` gains `ListInstanceAdmins`, for any signed-in
  caller: the active person accounts with the server admin role, the
  owner first, as the new `InstanceAdmin` (`user_id`, `username`,
  `display_name`, `avatar_file_id`, `owner`).
- `OpenDirectMessage` now accepts an active server admin whom the caller
  shares no space with. Everyone else named must still share a space
  with the caller.
- `UpdateSettingsRequest` reserves field 19 and the name
  `instance_contact`. No release ever carried that field.
- A push subscription's `kinds` may list 5 and 6. The server pushes a
  report only to a subscription that lists its kind. The payload of
  either has an empty `channelId`, `messageId` and `preview`; a person
  report's has an empty `spaceId` and `spaceName` too
  (`docs/architecture/push-payload.md`).
- Deactivating an account, through `SetUserActive` or a report, now also
  removes the person from voice rooms.

**Schema.** 87, up from 82; the floor stays at 70.

**Pinned alongside this release:** LiveKit, Postgres and `cloudflared`
are all unchanged from 0.29.0.

**Known issues.** As 0.29.0's: deleting a message above the part of a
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
the list is next fetched; an alert can stay on a conversation or channel
you have just read, when the read is handled before the alert arrives;
someone with your profile open keeps seeing your local time after you
turn it off until their app next fetches the profile; the mobile app
does not report its time zone and has no switch for local time; a
private voice room cannot be left from mobile; a thread whose first
message is already deleted cannot be deleted from mobile; after leaving
or being removed from a private channel and being added back, an unread
mention badges with no Activity entry; in a channel you have never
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
every platform. Newly listed: there is no event when a block changes, so
after a block or unblock made in one tab or on one device, another keeps
showing that person's messages, or their placeholders, until it next
fetches the block list: on web when the tab reconnects or is reloaded,
on mobile when the app next connects to the server; a blocked person's
message opened with Show comes back opened if they are unblocked and
blocked again without leaving the channel; a "pinned a message" or "poll
closed" row still shows an excerpt of a blocked person's message; a
moderator or admin who has read the Activity item for a report hears
nothing of later reports in the same case; someone made a moderator gets
no Activity item for reports already open, only the count; each Reports
queue shows the latest 100 and has no further pages; on web, View in
channel for a reported thread reply shows the channel at the thread's
first message and does not open the thread; with attachment retention
shorter than message retention, a report's copy keeps a file's name
after the file has expired, until the message itself is deleted; a
report of a person sent at the moment their account is deactivated or
deleted can still open a case, which can be closed either way; on
mobile, closed reports cannot be listed and a deactivation made through
a report cannot be undone; on mobile, a report's notification stays in
the tray after its case closes, and a banner for a new report still
rings while the Reports screen is open; on mobile, the terms step offers
no way to another server, and a notification or link tapped meanwhile
opens once the terms are answered; on mobile, badges and alerts for a
server still arrive while its terms step is showing; on mobile, Decline
at the terms step takes the server off the app's list, as Sign out does;
on mobile, Message from Server info opens no conversation when that
server's terms step is showing, and the conversation is on the Messages
tab afterwards; on web, the "Send report and block" button's label is
below 4.5:1 contrast in the Brownstone and Boardwalk themes; on web,
focus is not put back after a report dialog opened from a person's card
closes.
Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.29.0:

- STOOP-617 Reports 1: tables and RPCs for reporting a message (1fadc6d9)
- STOOP-617 Reports: fixes from review (8e9f5943)
- STOOP-617 Reports: the message as it is now needs messages.read (77abf1e6)
- STOOP-618 Reports 2: open count, ReportsChanged event and sweeps (8a463574)
- STOOP-618 Reports 2: fixes from review (a521e057)
- STOOP-619 Reports 3: report a message on web (11dc75ae)
- STOOP-619 Reports 3: review fixes for the report dialog (fa89a4fe)
- STOOPMOBIL-115 Reports 5: report a message on mobile (dc567718)
- STOOPMOBIL-115 Reports 5: fixes from review (dd65868a)
- STOOP-619 Reports 3: author as the row shows them, refusal coverage (b9c5581d)
- STOOP-620 Reports 4: the reports queue in Space settings on web (30cbd48b)
- STOOP-628: record the terms version an account accepted (2324b2de)
- STOOP-620 Reports 4: fixes from review (9255c57d)
- STOOP-621 Reports 6: notify moderators through Activity and push (3c178a75)
- STOOP-628: AcceptTerms needs profile.manage (346ef8ce)
- STOOP-626: server contact setting, signed-in read, and the new-account rule (48ce542b)
- STOOP-621 Reports 6: fixes from review (5afdd5bb)
- STOOP-620 Reports 4: fixes from the Copilot review (36efbaac)
- STOOP-626: first account survives an unreadable contact; refuse a port no browser opens (a0e625e0)
- STOOP-629: web terms gate and the Terms entry in account settings (e8d9b1eb)
- STOOP-629: review fixes for the terms gate (c0b74717)
- STOOP-627: web contact field, setup step and About this server (07c93a0f)
- STOOP-621 Reports 6: fixes from the Copilot review (b7870424)
- STOOP-627: review fixes for the contact field and step (9e57e7f8)
- STOOP-629: the account tab lists in two specs gain Terms (b585a917)
- STOOP-627: cancel a contact read still out before the setup step writes (c412a18a)
- STOOPMOBIL-116 Reports 7: Reports screen for moderators on mobile (ce04358f)
- STOOPMOBIL-119: terms gate for a server after sign-in (be0c2399)
- STOOPMOBIL-119: review fixes for the terms gate (4e11de7b)
- STOOPMOBIL-120: Server info from a server row, and the no-contact refusal (1755cef5)
- STOOPMOBIL-116 Reports 7: fixes from the Copilot review (4ac12da9)
- STOOPMOBIL-120: open Server info once the menu's sheet has gone (ef8ba55a)
- STOOPMOBIL-119: the Ready re-ask reads the gate as last set (cae8cb17)
- STOOP-627: badge a missing contact for the admin, notice above the row (ee2c7328)
- STOOP-627: the contact badge asks the permission even with the contact cached (fc173a27)
- STOOP-627: no Back on the setup contact step while it saves (bcce9e85)
- STOOP-627: the missing-contact marks wear the mention badge (27be6d7c)
- STOOP-627: the no-contact notice is filled with the warning colour (cd8271ab)
- STOOP-627: a kit banner for the no-contact warning (812606b8)
- STOOP-627: the no-contact notice is a danger callout, not a banner (7c5c0b03)
- STOOP-627: a kit Banner that takes an icon, for the no-contact notice (dbeab8c8)
- STOOP-627: the New invite dialog says when the server has no contact (826cffbc)
- STOOP-627: the no-contact banner moves to the Invites page (61bb7a27)
- STOOP-627: spec for the Invites page without a contact (d2d9020e)
- STOOP-627: docs for the Invites page without a contact (06547043)
- STOOP-628: the terms migration is 00083 (38b948bc)
- STOOP-629: the contact spec takes its accounts past the terms gate (80929736)
- STOOP-617: the reports migration becomes 00084 (c3c1a6a2)
- STOOP-621: the report activity migration becomes 00085 (13f14df9)
- STOOP-630: list the server's admins, reach them by direct message, drop the join rule (b7a54bf7)
- STOOP-630: web.md no longer says the server refuses sign-ups for want of a contact (d3cb1664)
- STOOP-631: About this server lists the admins; the contact UI is gone (3c080436)
- STOOP-631: an ordered table shows no pager past 25 rows (9f6308a7)
- STOOPMOBIL-121: Server info lists the server's admins, the contact is gone (8ab37b84)
- STOOP-632: the contact setting and its read call are gone (b7ea60b0)
- STOOP-632: contracts.md no longer says the status leaves out the contact (17cc2417)
- Terms: problems on a server go to its listed admins (7073d9f7)
- Drop the spec for the removed join rule (e8525e10)
- Format the trimmed spec (9d6cb742)
- STOOP-634 Offer a block after a report is sent, on web (ebd8ce43)
- STOOPMOBIL-94: Blocked people on mobile, from a held block list (68b1295d)
- STOOP-633: blocked people's messages are placeholders on web (d3b1ab93)
- Blocked people: say an ended sign-in, not a server out of reach (b7cd6a38)
- STOOP-633: the typing line waits for the block list too (8cae0ba6)
- STOOP-634 Report a blocked author from the opened row; keep focus after a block (50013793)
- STOOPMOBIL-123: Offer a block after a report is sent, on mobile (2eb4dcaa)
- STOOPMOBIL-122: blocked people's messages are placeholders on mobile (e25055b8)
- STOOPMOBIL-122: a hold on a placeholder opens nothing (fe15af4e)
- Terms 3: replace the placeholder terms with adapted text (STOOP-635) (b156e04f)
- Terms: the last section names the getstoop contact page (e448fbe1)
- Web: About this server says who publishes the app and links their contact page (ca6ca921)
- Mobile: an About screen with the getstoop contact, the terms and the version (9c7e2dd8)
- Web: the publisher card says less (a395ac21)
- Web: format the publisher card (0e23ac2a)
- Mobile: Welcome scrolls when large text makes it taller than the screen (12419e5d)
- Terms: section 1 speaks of this server only (3d410723)
- Person reports: wire contract for reporting a person (2893da68)
- Deactivating an account puts the person out of voice rooms (a83457cb)
- Person reports: Activity kind for a person report (168c6922)
- Person reports: shared rules and wording for reporting a person (09137aa8)
- Mobile: the report sheet takes its words, send and block from its caller (8e95c06e)
- Person reports: tables and queries (4dbbe81f)
- Web: report a person from their profile (a036a5e2)
- Deactivation eviction: one detached deadline over lookup and rooms (f83af0eb)
- Web: Reports tab in Server admin for reports about people (06fe22af)
- Person reports: push payload and web Activity row for a person report (a6e8e47c)
- Mobile: report a person from their profile (2c4a7bef)
- Mobile: Reports screen for server admins, from the You tab (715057c9)
- Web: spec and docs for the admins' queue of reports about people (ae863a9f)
- Person reports: keep the Connect library out of core (bc764e3b)
- Person reports: report, list and resolve on the server (a46a9372)
- wip: person report activity queries (b2455e0d)
- Mobile: a person report's Activity row opens the server's Reports (b76c09a9)
- Web: spec for reporting a person (459b4f3d)
- Mobile: person report notifications open the server's Reports (ed116181)
- Person reports: an Activity item for each server admin (981ed320)
- Mobile: the profile's report sheet takes the menu's place; menu and block guards (6813a42b)
- Deactivation: evict from voice even when revoking credentials fails (27c17d13)
- Person reports: a closed case answers by how it closed (ed9a7b03)
- Web: review fixes for the admins' queue of reports about people (079f7409)
- Person reports: end-to-end test (a40cdb00)
- Web: close the person report on navigation, pin core's codes, review fixes (5639ae19)
- Person reports: architecture docs (05fa7e10)
- Person reports: say which earlier cases a case counts (87995c3d)
- Person reports: document the person report activity kind (fad5f4ef)
- Person reports: longer names in the tests (0a31d8ca)
- Mobile push: word a person report on iOS and Android (8ef90749)
- Web: ReportFilings moves to components/ now that two features use it (e7352fb3)
- Person reports: test that a deleted account takes its cases' activity items (d7021cae)
- Person reports: a deactivation through a report always revokes (25e47de2)
- Auth: one deactivation path for the Accounts page and reports (d1588b57)
- Mobile: say a stale case's failure, and review fixes (ccae9e82)
- Person reports: say how an older mobile app shows the item, and test more shapes (36662b61)
- Person reports: the closed list runs newest closed first (d08fe02c)
- Mobile: move a failure to the notice by the list shown (48772eb0)
- Person reports: no pool starvation on resolve; deleted filings notify (e8937cfd)
- Person reports: migration test names the constraint each refusal comes from (87f41d91)
- Web: the closed list comes in closing order from the server (e929bdcf)
- Core: wording for the report form's Also block checkbox (0870cc11)
- Mobile: report sheets get an Also block checkbox in place of the Report sent step (ad9471d0)
- Web: Also block checkbox in both report forms (b0370586)
- Web: report block checkbox review fixes (2c0dc0be)
- Mobile: report sheet review fixes (linger cancelled by unblock, announce, steady row) (ad52baeb)
- Mobile: Also block is a dashed row that turns danger-coloured when ticked (46c84a7c)
- Mobile: Also block row scrolls to show all of itself, flag follows the tick (10afd736)
- Web: Also block row as a dashed row that turns danger when ticked (8ace5405)
- Web: Also block row focus ring, alignment and hint (562518b6)
- Web: space header action row and settings gear (ddfd5b2a)
- Web: tooltip re-show is opt-in, and the menu's tip yields to the menu (f58282fa)

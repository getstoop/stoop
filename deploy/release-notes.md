Stoop 0.27.0

Stoop 0.27.0 is still a beta: the API and schema may change between minor
versions. It upgrades in place from 0.26.0 with two migrations, both
additive, so `stoop upgrade rollback` takes it back. What 0.26.0 does
with what 0.27.0 made is under "For operators".

**What's in it.**

- **Everyone has a profile page on web.** View profile on a person's
  card, or their picture or name there, opens it: a large picture, name,
  pronouns, handle, presence, bio, how long they have been on the
  server, and the spaces you share with their role and join date in
  each. The sidebar you came from stays in place.
  - **Your own profile** is the same page, in place of the settings
    form. Edit profile turns the fields editable where they stand.
  - **Local time.** A profile says what time it is for the person
    ("4:12 PM local time") and never names the zone. The web app reports
    the device's time zone. "Show my local time" in the profile editor
    is on by default; while it is off the server sends the zone to no
    one.
  - **Web addresses in a bio are links**, on the page and the card.
    Only addresses starting `http://` or `https://` are.
- **Reminders hold real mentions**, on web and mobile. Typing `@` or `#`
  in the reminder form offers the composer's list, and `/remind` keeps
  the mentions you typed. When the reminder fires, the people and groups
  it names are alerted, as a message would alert them. `@channel` and
  `@here` work for someone allowed to use them at that time. A reminder
  that names you alerts you, though you set it.
- **No push to a device while you are using another.** A device gets no
  push when you used another of your devices in the last 5 minutes. The
  push is skipped, not held for later; Activity and unread marks are
  unchanged. Input on the web page, the mobile app being in front and
  being in a voice call all count as use. Closing the app or tab, or
  putting the mobile app in the background, ends its effect at once; a
  connection lost without a word can take up to 40 seconds.
- **The mobile channel title opens into a menu.** Tap it for the topic,
  Mute, Search and Copy link, and:
  - **Pinned messages**, a list that opens the channel at the pin you
    tap.
  - **Members**, grouped as Online, Offline and Bots.
  - **Leave channel**, in a private channel.
- **A direct message's title opens into a menu on mobile** too, with
  Mute, Copy link and Close conversation, and Block for one person.
- **Delete thread on mobile**, for moderators, in the long-press menu of
  the thread's first message on the thread screen.
- **The direct message list on web shows the newest message** under each
  name, with its time, and is wider. A "Find a conversation" field at
  the top narrows it by name or handle.
- **The space rail on web follows the mobile rail**: rounded squares, a
  ring and a bar on the open one, and one "Add a space" button in place
  of Create and Join.
- **Messages from one person group within five minutes** of the one
  above, on web and mobile. They used to group only inside the same
  clock minute.
- **A new reminder's bell rings on web**: three times, six seconds
  apart, then still. It does not ring with reduced motion on.
- **Fixed on mobile: a channel opened at a message keeps it in view.**
  The list could jump away a moment after landing, and a tall message
  could land with its first lines off the screen.
- **Fixed on mobile: deleting a thread removes its replies' Activity
  entries**, wherever it was deleted.

**For operators.**

- **Two migrations, both additive.** 00081 adds
  `reminders.may_notify_entire_channel` (default false). 00082 adds
  `users.time_zone` (default empty) and `users.show_local_time` (default
  true). There is no contract migration; the floor stays at 70.
- **Rolling back to 0.26.0** needs nothing undone. 0.26.0 ignores the
  new columns. It does not check a reminder's mentions, so one set on
  0.27.0 that comes due there is posted with its mention tokens as raw
  text. In a channel it alerts nobody; in a direct message everyone is
  alerted as before. One already delivered shows its tokens raw too.
- **A reminder waiting from before the upgrade** that says `@channel` or
  `@here` still delivers them as plain words.
- **Local time is on for every account**, existing ones included, from
  the first time their web app connects to 0.27.0. Anyone signed in can
  see the time on a profile, and the API gives them the zone's name.
  Tell your members if that matters on your server. There is no
  server-wide switch. Deleting an account clears its zone.
- **The date an account was created is now visible** to anyone signed
  in, on the person's profile. It is not shown for a deleted account.
- **People may report fewer pushes.** What a device reports about use is
  held in memory, never stored and shown to no one. The 5 minutes is
  fixed.
- **No new environment variable or server setting.**
- **Update the mobile app along with the server.** A mobile app from
  0.26.0 or earlier shows the mentions in a reminder as raw tokens. It
  also does not report use, so it does not quiet your other devices.
- **The mobile app** built from this release still accepts a server of
  0.24.0 or newer. On a server older than 0.27.0, a reminder set from
  it with a mention is posted with the raw token, whose full length
  counts toward the 200 characters. In a channel it alerts nobody; in a
  direct message everyone is alerted as before.
- **The desktop app** is not told to update by this release: the bridge
  level the server publishes is unchanged. In Stoop Desktop 0.6.0, input
  on the Stoop page counts as use, as in a browser. The web app is ready
  for a later desktop release that reports use of the whole computer.
- **Dependencies move** in the server and the web app. Among them: Go
  1.27.4, `tailscale.com` 1.106.1, `pgx` 5.13.0, `goose` 3.30.2 and
  `livekit-client` 2.25.0. `pgx` 5.13.0 carries a security fix
  (GHSA-w9rp-vfrh-q8vv), and it re-reads the files named by `sslcert`
  and `sslkey` in a database URL for each new TLS connection, so they
  must stay readable. `node-forge` 1.4.4 carries one too
  (GHSA-w73w-hhm4-q25p). In the mobile app only build-time packages
  move (`node-forge`, `terser`, `glob`).

**API changes.**

- `AuthService` gains `ReportTimeZone`, which takes an IANA zone name,
  written as the zone database writes it, and keeps the latest report
  from any device. It needs `profile.manage` and is refused for a bot's
  token.
- `PublicProfile` gains `created_at` (field 10; unset for a deleted
  account) and `time_zone` (field 11; empty when the person turned it
  off or has reported none, and for a bot or a deleted account).
- `User` gains `show_local_time` (field 15) and `UpdateProfileRequest`
  the optional `show_local_time` (field 5).
- `CreateReminderRequest.text` may hold the mention and channel tokens a
  message holds. The 200-character limit counts each as the `@handle` or
  `#name` a reader sees, and the text as sent may be at most 4,000. The
  tokens are checked when the reminder is delivered. A delivered
  reminder's message carries its mention fields as any message does, so
  a client must draw the tokens in it. Its other markup is still shown
  as typed.
- A reminder set by a token without `messages.notify_entire_channel`
  is accepted, and `@channel` and `@here` in it are plain words.
- A reminder's time zone must now be written as the zone database writes
  it. A path such as `./UTC` is refused where it was accepted.
- The realtime `ClientEvent` gains `active` (field 13), an empty message
  meaning the person used this device just now. A client that never
  sends it gets pushes as before, except while another device is in use.

**Schema.** 82, up from 80; the floor stays at 70.

**Pinned alongside this release:** LiveKit, Postgres and `cloudflared`
are all unchanged from 0.26.0.

**Known issues.** As 0.26.0's: deleting a message above the part of a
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
tab, the badges in another open tab can stay as they were until that
tab is reloaded; when the retention sweep removes a pinned message, an
open tab keeps showing its pin line's excerpt until it is reloaded;
taking someone out of a space can fail with an error when it collides
with another change to the same channels at the same moment (trying
again works), and a ban that fails this way leaves the person banned
but still a member until the ban is made again; the times the reminder
form shows beside its choices come from the device's clock, so on a
device whose clock is wrong they differ from the time the server sets,
which the notice then shows; a reminder that is dropped at its time
tells nobody, the person who set it included; a reminder left waiting
by someone who has gone still counts toward their 50 until its time
passes; on mobile, if the device's time zone changes while the app is
open, Find a time can post a time on the wrong day and name the zone
with the wrong offset until the app is restarted; on web, a time typed
inside the hour a clock change skips is moved an hour later without a
message; on mobile, the last line of the Find a time form's zone note
stays dimmed at the end of its scroll; a clip a device cannot play is
shown as a download card, and which devices play which clips has not
been checked everywhere (a camera clip from an Android phone can be
HEVC, which some browsers do not play); a voice clip stops playing when
its row is scrolled far enough away to be removed from the page; a
camera clip closed from its review is discarded without a question; a
portrait video sits in a wide frame; on Android, Camera in the attach
sheet takes a photo only, and video is the message box's camera button;
the alert for a reminder names the person who set it as its sender, in
your own notes too, and your own Do not disturb or mute silences it;
the web plus menu has no arrow-key movement; the Aa choice reaches
other open tabs on reload; an image uploaded before the server measured
sizes still grows its row as it loads; a server icon or description
changed by an admin reaches other people's open apps when they next
reconnect or come back to the window, not at once; removing the icon
within moments of uploading one can bring the uploaded one back, and
Remove again clears it; in a narrow race between two admins changing
the icon at the same moment the server can name an icon that does not
load, shown as the letter until the icon is set again; an upload in
parts does not carry on after the page is reloaded or the app
restarted, and starts over; on mobile, a file over the cap shows a chip
whose reason can be cut short ("Too big — 500…"); the mobile app has no
switch for making a new channel an announcement channel. Newly listed:
on web, a space's unread dot can stay after its channel is read, when
the list of spaces was being fetched at that moment, until the list is
next fetched; an alert can stay on a conversation or channel you have
just read, when the read is handled before the alert arrives; someone
with your profile open keeps seeing your local time after you turn it
off until their app next fetches the profile; the mobile app does not
report its time zone and has no switch for local time; on mobile, View
profile and People in a direct message's menu, and the rows of the
Members list, do nothing yet, and a blocked person is unblocked on web;
a private voice room cannot be left from mobile; a thread whose first
message is already deleted cannot be deleted from mobile; after leaving
or being removed from a private channel and being added back, an unread
mention badges with no Activity entry; on web, a grouped message shows
no time of its own; in a channel you have never opened, old reminders
ring once as you scroll to them; on mobile, Jump to latest can flicker
images and stop a voice clip that is playing; on mobile, a row that
grows after a jump lands on it, such as by a late link preview, is not
placed again; on mobile, leaving a channel on another device does not
clear this device's notifications for it; on Android, Back and a tap
outside do not close the Block and Leave confirmations, and TalkBack
can reach the messages behind an open title menu; on mobile, a channel
link in a reminder cannot be opened with a screen reader; a server
restart forgets which devices were in use until they next report.
Report problems in [GitHub issues](https://github.com/getstoop/stoop/issues);
security problems go through
[private reporting](https://github.com/getstoop/stoop/security/advisories/new).

Changes since 0.26.0:

- build(deps): bump node-forge from 1.4.2 to 1.4.3 in /mobile (12a18942)
- Bump glob from 13.0.6 to 13.0.7 in /mobile (f5d3af3a)
- Bump glob from 13.0.6 to 13.0.7 in /web (904ade0d)
- STOOP-585: no push to a device while the person is active elsewhere (0bac7b75)
- STOOP-585: the push tests check who and which window is asked about (8d280c35)
- STOOP-587: the mobile app reports while in front and in a call (55727164)
- STOOP-587: the reporter comes before its socket, and unmount is tested (48fb7737)
- STOOP-586: the web page reports input and voice as active (4b799abb)
- STOOP-589: the web page follows the desktop app's in-use signal (006ff088)
- STOOP-587: the report stops when the session ends (d001d786)
- STOOP-590: the public profile says when the account was created (ee3a67ce)
- STOOP-591: a profile page for other people (a5901282)
- STOOP-591: a profile page hears that the person joined a space (90f4dc8a)
- STOOP-592: your own profile page, edited in place (0a8246db)
- STOOP-592: Edit profile on your own card opens the fields (aaa1ed09)
- STOOP-592: review fixes for the profile editor (745cfdbd)
- STOOPMOBIL-102: Delete thread on the thread's first message (d618350d)
- STOOP-593: the web space rail follows the mobile rail (3c0240f4)
- STOOPMOBIL-102: review fixes for Delete thread (5b543a01)
- STOOPMOBIL-97: the channel's title opens into a menu (58e8a464)
- STOOPMOBIL-102: a deleted thread takes its replies' activity on mobile (afa99017)
- STOOPMOBIL-97: review fixes for the title menu (925f9f72)
- STOOP-594: group an author's messages within five minutes (0b7d96f1)
- STOOP-597: a reminder's mentions are checked and alerted when it fires (da1a9995)
- STOOP-595: DM list rows show the newest message under the name (2070eb46)
- STOOP-595: review fix, ask for the preview after the read is patched (4ffd1fdc)
- STOOP-595: a wider DM list, group titles on two lines, names on hover (c71d4901)
- STOOPMOBIL-101: a conversation's title opens into its menu (b82a46fa)
- STOOP-595: a group's header names everyone on hover, as its row does (8490ea64)
- STOOPMOBIL-98: pinned messages in the channel's title menu (18d9aea3)
- STOOP-597: review fixes, a token needs the grant to @channel in a reminder (facf1a9b)
- STOOPMOBIL-98: a pin opens the channel under the list (660c1e4f)
- STOOP-597: the @channel grant is recorded when a reminder is set (ae1b97f3)
- STOOPMOBIL-101: review fixes for the conversation menu (c35c651a)
- STOOP-600: a search field at the top of the DM list (d1c3aa55)
- STOOP-598: web reminder form picks mentions, reminder row draws them (3d6c5c97)
- STOOP-598: an own reminder that names you is an alert; no list in code (d0b0992e)
- STOOP-598: review fixes for the reminder form's mentions (f8048a77)
- STOOPMOBIL-98: review fixes for the pinned messages list (e78c2838)
- STOOP-598: Copilot review fixes for the reminder field (738464ae)
- STOOPMOBIL-98: pins list: no stale answer, no refetch per vote (3d2fed13)
- STOOP-601: web addresses in a bio are links (2f89017b)
- STOOP-601: review fix, an address with no host stays text (7fb07417)
- STOOPMOBIL-99: members in the channel's title menu (8320af2d)
- STOOPMOBIL-99: review fixes for the members list (cca9dca8)
- STOOP-602: devices report their time zone, and a profile carries it while the person lets it show (bdde5679)
- STOOP-602: a profile page says what time it is for the person (90e2ab2b)
- STOOP-602: review fixes, a zone change without a reconnect and canonical names only (c303abe0)
- STOOPMOBIL-101: a gone conversation's thread notifications go too (66eb6268)
- STOOP-598: second Copilot round, spoiler opener and side-by-side pills (a3bb76f4)
- STOOP-602: review fixes, a late report cannot restore a deleted account's zone (1d86ad27)
- A new reminder's bell rings on web (3c5bb739)
- STOOP-602: review fixes, own profile refetched only for a new zone, staleness worded as built (00af34c4)
- STOOPMOBIL-100: leave a private channel from its title menu (e82fd9a9)
- STOOP-603: profile page presence is a dot and a plain label (27281317)
- STOOP-598: third Copilot round, spoiler closer and pill after a word (9109bcc9)
- STOOP-603: review fix, the do not disturb dot stays in the row (a3b0b587)
- STOOPMOBIL-100: review fixes for leaving a channel (2afd3252)
- STOOPMOBIL-100: a late leave keeps to its session; Activity drops a gone channel's older rows (c4907f0a)
- STOOP-598: /remind hands the reminder form the composer's mention tokens (850d48e7)
- STOOP-599: mobile reminder form picks mentions, the row draws them (c9b3ba62)
- STOOP-599: review fixes, a pick in the reminder field shuts the list (1912dc4b)
- STOOP-599: the reminder field follows web's code and opening rules (82037449)
- STOOP-599: the reminder field's opening and code rules move to core (a681f00e)
- STOOP-599: /remind's mention tokens reach the mobile form (5d94c46f)
- STOOPMOBIL-104: a channel opened at a message keeps it in view (8bb8f903)
- STOOPMOBIL-104: review fixes for the landing (a481fac1)
- Bump the go group across 1 directory with 9 updates (7fc5a7ef)
- Bump the web group across 1 directory with 20 updates (5ebf8edd)
- Bump node-forge from 1.4.3 to 1.4.4 in /mobile (a14912ca)
- Bump terser from 5.51.2 to 5.51.4 in /mobile (b55b0691)

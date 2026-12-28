Stoop 0.40.0

Stoop 0.40.0 is still a beta: the API and schema may change between
minor versions. It upgrades in place from 0.39.0, and `stoop upgrade
rollback` can take it back to 0.39.0: it has no migration.

**What's in it.**

- **Every server in the desktop app's strip.** Stoop Desktop 0.10.0
  shows each server as a plate with its count, and a dot for a server
  with unread messages and nothing addressed to you. This release's web
  app sends that dot (`setUnread`, bridge 9).
- **A server's count matches its badges.** The total for a server, on
  the desktop app's plate, dock and tray and on the mobile app's icon,
  switcher and You tab, now counts every unread direct message, as the
  Direct messages badge does, rather than one per conversation. It is
  the red badges you see on opening the server, added up. The count a
  push carries for the phone's icon follows.
- **A deleted message takes its notification with it** on mobile: in a
  channel, a conversation or a thread, on any saved server. Deleting a
  thread takes its replies' notifications too.
- **On Android, a mention's icon stays on its handle's line.**
- **The mobile app needs server 0.39.0 or newer**, and refuses an older
  one when it is added.

**For operators.**

- **Desktop apps before 0.10.0 ask to be updated.** The bridge level
  `GET /version` reports goes from 2 to 9. It had been left at 2 while
  the desktop contract reached 8; an app below 9 now shows "Update the
  app" for this server. 0.10.0 is published, and installed apps update
  on their own.
- **No migration.** Rolling back to 0.39.0 is safe.

**API changes.** None. `GET /version` reports `bridge: 9`.

**Schema.** 106, unchanged; the floor stays at 97.

**Pinned alongside this release:** LiveKit, Postgres, `cloudflared` and
the noise-removal model are all unchanged from 0.39.0.

**Known issues.** As 0.39.0's.

Changes since 0.39.0:

- Mobile: raise the minimum server to 0.39.0 (e915f90e)
- Docs: the time polls note points at the minimum server constant (94f1a1c2)
- STOOPMOBIL-200: a deleted message takes its notification with it (4413392f)
- STOOPMOBIL-200: a deleted thread takes its replies' notifications (38c781fd)
- STOOPMOBIL-147: Keep a mention's icon on its handle's line on Android (9364ade1)
- Tell the desktop shell whether a server has anything unread (f2ff45f4)
- Count each unread direct message in a server's total (3072390a)

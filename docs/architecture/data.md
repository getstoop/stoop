# Data: schema, migrations, and queries

Postgres holds all of Stoop's durable state, and the blob store holds the
bytes of uploaded files. There is nothing else — no cache to warm, no
search index to rebuild, no queue whose contents matter across a restart.
A backup is `pg_dump` plus the storage directory, and that is the whole
recovery story.

The database is also the only shared thing between modules, which is why
ownership of it is a rule rather than a convention.

## Ownership

Every table has exactly one owning module. Only that module's code queries
its columns; anything else goes through a port
([modules.md](modules.md#rule-3--each-module-owns-its-tables)).

Ownership is stated three times, so it stays true: in a comment at the top
of the migration that creates the table, in the directory the sqlc queries
live in, and in the port a consumer has to use instead.

## The schema

### auth

**`users`** — one row per account, and the row is never deleted. A
deactivated or deleted account keeps its row so that its old messages keep
an author ([identity.md](identity.md#deleting-your-account)).

| Column | Notes |
| ------ | ----- |
| `id` | UUIDv7. The durable identity everywhere in the system. |
| `username` | `citext UNIQUE` — case-insensitive, so `Casey` and `casey` are one handle. Freely renameable. |
| `display_name` | What people actually see. |
| `password_hash` | Nullable: an account created by an identity provider has no password until its owner sets one. "Has a password" is a schema fact, not a sentinel value. |
| `role` | `admin` or `member`, checked by constraint. See [permissions.md](permissions.md). |
| `kind` | `person` or `bot`. Only a person holds a session or counts toward the last-admin guard. |
| `deactivated_at` | Set on deactivation; can't log in, every credential revoked. |
| `deleted_at` | Set when a person deletes their own account; a deleted account is a deactivated one that never comes back. |
| `is_owner` | The one server owner. See [identity.md](identity.md#the-server-owner). |
| `created_by` | → `users(id) ON DELETE RESTRICT`. The server admin who created a bot; required of a bot (`users_bot_has_creator`), null for a person. The view `running_accounts` lists the accounts that may act: not deactivated and, for a bot, neither is its creator. See [identity.md](identity.md#a-bots-creator). |
| `dnd`, `dnd_until` | Do not disturb, and its optional end. See [realtime.md](realtime.md#presence-and-do-not-disturb). |
| `avatar_file_id` | → `files(id) ON DELETE SET NULL`. A pointer, not a copy. |
| `username_pending` | The handle was derived from a provider claim and hasn't been confirmed; the client nudges about it. |
| `username_frozen` | An admin locked self-service renames on this account. Admin renames bypass it. |
| `pronouns`, `bio` | 40 and 300 characters, whitespace-collapsed. Shown on the profile card and nowhere else. |
| `time_zone`, `show_local_time` | The IANA zone a device of the person's last reported (empty until the first), and their switch for the local time on their profile, on by default. See [identity.md](identity.md#local-time). |
| `accepted_terms_version` | The highest terms of use version the person accepted; 0 (the default) for none. Only moves forward. See [identity.md](identity.md#terms-of-use). |
| `last_active_at` | The person's last signed-in use of the app, stamped with a session's use (at most once a minute), never a token's; null until the first, for a bot, and once deleted. See [identity.md](identity.md#last-active). |
| `first_session_pending` | True on the server's first account until its first session is made, which takes it. See [identity.md](identity.md#confirm-its-you). |

**`credentials`** — every way of presenting yourself; `kind` is `session`,
`personal_token` or `bot_token`. `token_hash bytea UNIQUE`
is the SHA-256 of an opaque 32-byte token, never the token, so a database
dump does not hand over live credentials. `grants` is NULL only for a
session, which covers every action. Its kind says whether it is bounded
(`authctx.CredentialKind.Bounded`): a bot token is, and its row in
**`credential_bounds`** (one space, cascading with it) limits where it
reaches, so one with no row left reaches nothing; a session and a
personal token never are. The `bounded` column that once said so went in
00096.
A bot token's row also names the membership it was minted under
(`member_id`, `member_since`), a foreign key onto `space_members
(space_id, user_id, joined_at)`, `MATCH FULL` so every bound has one,
that cascades: the bot leaving the space, or the space going, takes the
row, and the integrations sweep revokes the token. A space bound counts, when a credential is verified, only while
`member_id` is the credential's holder. `joined_at` is a membership's
generation: set once, never updated. An index on the bound's membership
columns (`credential_bounds_membership_idx`) is what
the cascade looks bounds up by, so deleting a membership doesn't scan
every bound on the server while the removal holds its locks. `hint` keeps the token's last four characters, for telling tokens
apart in a list. See [identity.md](identity.md#personal-tokens).
`recent_until` is set on one session only, the first of the server's first
account: until then it counts as a recent sign-in whatever its age
([identity.md](identity.md#confirm-its-you)).

**`user_identities`** — `(provider, subject) PRIMARY KEY` maps an OIDC
subject to an account, with `UNIQUE (user_id, provider)` so one account
links at most one identity per provider. No provider tokens are stored:
the provider is consulted at sign-in and never again.

### chat

**`spaces`** — `name`, `owner_id`, `description` (the public one line an
invite shows a stranger), `welcome` (Markdown a new member reads on
arrival, not public), `members_can_invite`, `voice_enabled`,
`welcome_new_members` (a welcome line for each invite join, default on;
[messaging.md](messaging.md#system-messages)), `icon_file_id`.

**`space_members`** — `PRIMARY KEY (space_id, user_id)` plus `role`
(`owner`, `admin`, `member` or `bot`, checked by constraint) and
`user_kind`. A partial unique index enforces the model's most important
invariant in the database rather than in code:

```sql
CREATE UNIQUE INDEX space_members_one_owner_idx
  ON space_members (space_id) WHERE role = 'owner';
```

Exactly one owner per space, always — an ownership transfer that half-ran
cannot leave a space with two owners or none.

`user_kind` (00091) is a copy of the account's `users.kind`, there so the
database can tie the `bot` role to bots without a trigger
([permissions.md](permissions.md#the-bot-role)): a foreign key on the
pair keeps the copy true, and a check reads it.

```sql
FOREIGN KEY (user_id, user_kind) REFERENCES users (id, kind) ON DELETE CASCADE
CHECK ((role = 'bot') = (user_kind = 'bot'))   -- space_members_bot_role
```

So a bot's row always holds `bot` and a person's never does, whatever
writes it, and a bot can be neither an owner nor an admin. `users` has
`UNIQUE (id, kind)` for the key to point at. Every insert of a membership
names the kind: chat's two insert queries read it from `users` in the
statement, the one place chat reads that table to write.

**`space_bans`** — `(space_id, user_id)`, with `banned_by` and a `reason`
kept for the people who manage members. A ban is a kick that survives
re-invite; every join path consults it.

**`user_blocks`** — `(blocker_id, blocked_id)`, indexed both ways. Personal,
not a space power.

**`channels`** — `name`, `kind` (1 text, 2 voice, 3 DM), `position`,
`topic`, `last_message_id`, `post_policy` (who may post; see
[messaging.md](messaging.md#announcement-channels)), `seq` (the channel
log, under `messages` below), and the two columns that make direct
messages work:

```sql
ALTER TABLE channels ALTER COLUMN space_id DROP NOT NULL;
ALTER TABLE channels ADD COLUMN dm_key text UNIQUE;
ALTER TABLE channels ADD CONSTRAINT channels_dm_shape
  CHECK ((kind = 3) = (space_id IS NULL) AND (kind = 3) = (dm_key IS NOT NULL));
```

That constraint is the whole DM data model in three lines. A DM is a
channel with no space. `dm_key` is every participant's id sorted and
joined — two of them or ten — and its `UNIQUE` makes "open the conversation
with these people" idempotent under a race: two people opening it
simultaneously get the same row because the second insert loses to a unique
constraint rather than to a check that could interleave. Membership never
changes, so the key never goes stale ([messaging.md](messaging.md) →
Direct messages). `last_message_id` is maintained on send so the channel
list can answer "anything new?" without touching `messages`.

**`dm_members`** — a participants *table* rather than two columns on the
channel, which is what let group conversations arrive with no migration at
all. `closed_at` is one person taking the conversation off their own list.

**`channel_members`** — the people in a private channel
(`channels.private`), keyed `(channel_id, user_id)`. Only private channels
have rows. A foreign key on `(space_id, user_id)` to `space_members` takes
someone who leaves the space out of its private channels.

**`groups`** and **`group_members`** — the groups a mention reaches
([messaging.md](messaging.md#groups)). `(space_id, handle)` is unique.
`group_members` carries the space id so that two foreign keys hold a
group's people to members of its own space: one to `groups (id,
space_id)`, one to `space_members`, which takes someone who leaves the
space out of its groups.

**`custom_emoji`** — the server's custom emoji
([messaging.md](messaging.md#custom-emoji)): `name` (unique, checked
against `^[a-z0-9_]{2,32}$`), `file_id`, `still_file_id` (an animation's
first frame, null for a still one), `created_by`, `created_at`. None of
its foreign keys has a rule: removing an emoji deletes the row and then
its files, the sweep leaves files a row names, and an account is never
hard-deleted once anything points at it.

**`channel_reads`** — `(user_id, channel_id) → last_read_message_id`, only
ever moving forward. Because message ids are time-ordered, "unread" is an
id comparison against `channels.last_message_id`, not a count.

**`channel_mutes`** — `(user_id, channel_id)`. Persisted because it is a
decision about a channel rather than about a device.

**`space_mutes`** — `(user_id, space_id)`, its twin: muting a space
silences every channel in it. Two tables and two raw flags on the wire;
the client derives the effective state for the room-shaped surfaces and
the server stamps it on each activity item (see
[messaging.md](messaging.md#mutes)). Leaving or being kicked drops the
row in the same transaction as the membership, so a rejoin starts
unmuted; channel mutes are left alone and go when the channel does.

**`messages`** — `channel_id`, `author_id`, `content`, `created_at`,
`edited_at`, `reply_to_message_id`, `mentions_entire_channel`, `mentions_here`,
`thread_root_id`, `in_channel`, `deleted_at`, `seq`, the four
[system message](messaging.md#system-messages) columns (`kind`, `data`,
`quiet`, `reference_message_id`), and `search`, a stored column Postgres generates from `content`
(`to_tsvector('simple', content)`) for message search. The index that
matters for history:

```sql
CREATE INDEX messages_channel_recent_idx ON messages (channel_id, id DESC);
```

Every history read is a range scan on that index. There is no separate
timestamp ordering because ids are UUIDv7 — see below. Search reads the
GIN index on `search` instead
([messaging.md](messaging.md#search)).

`seq` is the channel log ([channel-log.md](channel-log.md)).
`channels.seq` counts the channel's render-affecting message writes, and
each one — a send, an edit, a delete, a reaction, a pin or unpin, a link
preview arriving or dismissed, a root whose thread summary changed —
takes the next value with
`UPDATE channels SET seq = seq + 1 … RETURNING seq` and stamps the row in
the same transaction. The row lock is the point: writes to one channel
commit one at a time, so "next" is exact, and every transaction that
writes message rows takes the channel row first (`internal/chat/seq.go`),
the retention sweep included. A client learns what the sweep took from
the retention floor on `ListMessages` and `ListChanges`
([messaging.md](messaging.md#catching-up-listchanges)).
(`channels.swept_seq`, where 0.14.0's sweep recorded the highest seq it
had hard-deleted, was read by nothing; 0.15.0 stopped writing it and
00070 dropped it.)
`messages.seq` is `NOT NULL`: migration 00068 added it nullable and
backfilled it as each row's rank by id in its channel, and 00069 (the
contract half, one release later) gave any row still without one — written
by a 0.13.0 binary during a rollback — a position above its channel's
counter, moved the counter past it, and made the column required.

**Deleting a message leaves a tombstone.** `deleted_at` is set, `content`
is blanked (so the generated `search` column is empty), the row's
`message_reactions`, `message_attachments`, `message_mentions`,
`message_links`, `channel_pins`, `activity_items`, (a poll's)
`poll_votes` and (an event's) `scheduled_events` row, with the answers
that cascade from it, are deleted in the same statement
(`TombstoneMessage`), and the row is stamped.
`reply_to_message_id`, `thread_root_id` and `in_channel` stay as they
were, so a quote of it reads as a quote of a deleted message and a
deleted reply keeps its place in its thread. Only the retention sweep
hard-deletes message rows, tombstones with everything else past the
cutoff; deleting a channel or a space still cascades through `messages`.
A tombstone is *shown* to a reader only when it is a root whose thread
still has live replies (a `threads` row exists exactly then), and every
query that hands rows to a client — the channel and thread pages,
`around_id`, search, pins, `last_message_id`, unread counts, the thread
summary and `GetMessage`, where every RPC starts — reads by that rule, so
a hidden tombstone answers as a message that does not exist.

```sql
CREATE INDEX messages_channel_seq_idx ON messages (channel_id, seq);
```

Threads add three columns. `thread_root_id` points a reply at its root,
`ON DELETE CASCADE`, so the sweep's hard delete of a root takes its
replies; a deleted root is a tombstone, shown as a placeholder while its
thread has live replies. `in_channel` says whether a row shows in the channel's
timeline: true for every top-level message, false for a reply that stays
in its thread, and a `CHECK` refuses false without a root.
`messages_channel_timeline_idx` is `(channel_id, id DESC) WHERE
in_channel` and `messages_thread_idx` is `(thread_root_id, id DESC)`, so
a channel page and a thread page are each one range scan.
`messages_author_idx` is `(author_id, id DESC)`: a search narrowed to
one author (`from:`) reads that person's messages from it.

System messages add four columns (00077). `kind smallint NOT NULL
DEFAULT 0` is 0 for a message someone wrote; `data jsonb` is the kind's
values; `quiet boolean NOT NULL DEFAULT false` keeps a row out of unread
counts and `last_message_id`; `reference_message_id` points at the
message the row is about, `ON DELETE SET NULL`. Two checks tie them
together:

```sql
CHECK ((kind = 0) = (data IS NULL))                    -- messages_kind_has_data
CHECK (reference_message_id IS NULL OR kind <> 0)      -- messages_reference_needs_kind
```

`content` is empty on a system row, except a [poll](messaging.md#polls)
and its closing row (kinds 7 and 8), which keep the question there, a
delivered [reminder](messaging.md#reminders) (kind 9), which keeps its
text there, its mention tokens checked as a message's are, and an
[event](messaging.md#events)'s card and the lines about it (kinds 10 to
12), which keep the title there.

**`threads`** — one row per root with live replies: `reply_count`,
`last_reply_id`, `last_reply_at` and `recent_author_ids`, the summary
under the root, kept by the send and delete paths so a page of history
needs no count per message. A delete recounts it over the replies that
are not tombstones and drops it when none is left; it goes with its root.

**`thread_mutes`** and **`thread_reads`** — `(user_id, root_message_id)`,
the thread twins of `channel_mutes` and `channel_reads`; both go with the
root, and with its thread when a tombstoned root loses its last live
reply. Who is in a thread is not stored: it comes from the thread's
messages.

**`message_with_reply`** is a view: every `messages` column but `search`,
plus the replied-to message's author, content and first attachment, its
own thread summary from `threads`, and the same three columns for the
message a system row is about (`reference_message_id`, a second join on
`messages`) with that message's `kind` (`reference_kind`, 00078), which
words the excerpt of a poll.
Queries that hand a message to a client read it
([messaging.md](messaging.md#search)). Postgres refuses to drop or retype
a column a view reads, so a migration that does either recreates the view
in the same file.

**`channel_readers`** is a view of `(channel_id, user_id)`: who may read
a channel, as the members of a public channel's space, the people in a
private channel, or the participants of a direct message. Every query
that reads channels for a person asks it, lists as well as single checks,
so the rule is written once. `TestQueriesAskTheViewWhoMayReadAChannel`
fails when a query reads the `channels` table without it and is not on
that test's short list of exceptions, each with its reason.

**`channel_pins`** — `message_id` (the primary key, because a message
belongs to exactly one channel), `channel_id`, `pinned_by`, `pinned_at`,
with `(channel_id, pinned_at DESC)` for the list. The three cascades are
the whole cleanup story: deleting the message, the channel or the
pinner's account drops the pin. Capped at 50 per channel in the chat
module, which is what lets the list be one query with no paging
([messaging.md](messaging.md#pins)).

**`message_mentions`** — `(message_id, user_id)`. Recipients of
`@channel` and `@here` are *materialised* here at send time, not
recomputed at read time, so activity delivery has one shape regardless
of how the mention was written and a later membership change doesn't
retroactively change who was mentioned.

**`message_reactions`** — `(message_id, user_id, emoji)`. The emoji is its
Unicode string, validated as a single grapheme cluster of at most 16 bytes;
skin-tone and other modifiers make variants genuinely distinct. Or it is
a custom emoji's token, `<%ID:name>`, and `custom_emoji_id` (00101) is
that ID, a foreign key that cascades, so removing the emoji removes its
reactions.

**`reminders`** — `id`, `channel_id`, `user_id`, `content`, `remind_at`,
`created_at` (00079), `may_notify_entire_channel` (00081),
`credential_id` (00095): a
[reminder](messaging.md#reminders) waiting for
its time, seen by nobody but the person who set it. `content` holds its
mention tokens as sent, unchecked until delivery.
`may_notify_entire_channel` is whether the credential that set it
covered `messages.notify_entire_channel` in the channel, false by
default: delivery has no credential to ask, and without it `@channel`
and `@here` in the text are plain words. That is a person's
reminder; a bot's records the bot token that set it in `credential_id`
(null for a person's) and is checked against that token when due,
which decides `@channel` and `@here` too. Its foreign key onto
`credentials` cascades, so revoking the token deletes the reminders it
set; nothing else points at a reminder. Delivery deletes the
row as it posts the message, so the table holds only what is waiting,
at most 50 rows a person. `remind_at` is a whole minute. `channel_id`
cascades, so a channel's delete takes its waiting reminders; `user_id`
does not, since an account is never hard-deleted once anything points
at it. Three indexes: `remind_at` for the delivery job's read of what is
due, `(user_id, remind_at)` for the cap's count, and a partial one on
`credential_id` for the cascade.

**`scheduled_events`** — one row per [event](messaging.md#events),
keyed by `message_id`, its card (00088): `channel_id`, `details`,
`starts_at`, `ends_at` (null for an event with no end, which lasts an
hour), the place as `voice_channel_id`, `address` and `link`,
`cancelled_at`, `cancelled_by`, `started_at` (when the start line was
posted or skipped), `revision` (the edits and the cancel, counted
from 0) and `credential_id` (00095: the bot token that made the event
or last changed it, null for a person's; `ON DELETE SET NULL`, so
revoking the token keeps the card and its start line is not posted). There is no title or creator column: they are the card's
`content` and `author_id`. Two checks: an end is after its start, and
at most one of the three place columns is set. `message_id` and
`channel_id` cascade, so the retention sweep's hard delete and a
channel's delete take the event; a tombstone does not cascade, so
`TombstoneMessage` deletes the row itself. `voice_channel_id` is `ON
DELETE SET NULL`: an event outlives its voice room with no place.
`DeleteChannel` clears it itself first, so it can stamp each card; the
rule is the backstop ([messaging.md](messaging.md#events)).
`cancelled_by` has no rule, since an account is never hard-deleted once
anything points at it. Three indexes: `starts_at` where the event has not
started and is not cancelled, for the start job's read of what is due,
`(channel_id, starts_at)` for a channel's cap and a space's list, and a
partial one on `credential_id` for the key's rule.

**`scheduled_event_responses`** — `(message_id, user_id)` with `going`
and `created_at` (00088): one answer a person to an event, Going or
Can't go, with the time that answer was given. `message_id` references
`scheduled_events` and cascades, as `user_id` does. An answer is never
removed when its person leaves the channel or the space: reads keep only
the people in `channel_readers`.

**`poll_votes`** — `(message_id, user_id, option_id)` with `created_at`
(00078): one row per person and option of a
[poll](messaging.md#polls), so a poll of several choices holds several
rows for one person. `option_id` is an id from the poll row's `data`;
that it exists, and that a single-choice poll gets one, is the write
path's rule and not a constraint, since both live in `data`. The primary
key leads with `message_id` for the foreign key
([below](#foreign-keys)). Both keys cascade: the retention sweep's hard
delete takes a poll's votes, and a tombstone deletes them itself.
`created_at` is the clock's time when the vote was let in, not the
transaction's start, and orders an option's voters. An
account's deletion is a soft delete, so the cascade on `user_id` never
fires for one and its votes stay.

**`message_reports`** — one case per reported message (00084;
[messaging.md](messaging.md#reports)): `space_id` and `channel_id`,
which cascade, so a deleted channel or space takes its cases;
`message_id`, `author_id` and `closed_by`, which go `NULL` when their
row does, so a case outlives the retention sweep's hard delete of its
message; `message_sent_at`; the copy of the message as first reported,
`snapshot_text` and `snapshot_files` (file names only), both emptied
when the retention sweep takes the message; `status` (1 open, 2
removed, 3 dismissed, by constraint), `closed_at` and `created_at`.
Three indexes: a unique partial index on `message_id WHERE status = 1`
is the rule that a message has one open case, and what a second report
of it loses to; a partial index on `message_id WHERE message_id IS NOT
NULL` for the foreign key, for cases of any status
([below](#foreign-keys)); and `(space_id, status, id DESC)` for a
space's queue and its open count. `closed_at` has no index: the hourly
sweep of cases closed 90 days ago reads a table that holds only the
open cases and the last 90 days of closed ones. Nor does an index lead
with `channel_id`: the retention sweep's emptying of the copies in a
channel, and a channel delete's read of its open cases, scan the same
small table.

**`message_report_filings`** — `(report_id, reporter_id)`, the primary
key, so one person reports a message once, with `reason` (1 to 5,
`chat.v1.ReportReason`, by constraint), `note` and `created_at`. Both
keys cascade. An account's deletion is a soft delete, so the cascade on
`reporter_id` never fires for one: deleting an account deletes its
filings itself.

**`user_reports`** — one case per reported person at a time (00086;
[messaging.md](messaging.md#person-reports)): `subject_id`, the person,
which cascades; `status` (1 open, 2 deactivated, 3 dismissed, by
constraint); `closed_by`, which goes `NULL` with its row; `closed_at`
and `created_at`. Nothing is copied. Three indexes: a unique partial
index on `subject_id WHERE status = 1` is the rule that a person has one
open case, and what a second report loses to; `subject_id` for a
person's earlier cases, which the queue counts, and for account
deletion's delete of the cases about a person; and `(status, id DESC)`
for the server's queue. An account's deletion is a
soft delete, so the cascade on `subject_id` never fires for one:
deleting an account deletes the cases about it itself. `closed_at` has
no index, for the same reason as `message_reports`'.

**`user_report_filings`** — `(report_id, reporter_id)`, the primary key,
so one person reports a person once per case, with `reason` (1 to 5,
`chat.v1.ReportReason`), `note` and `created_at`. Both keys cascade;
account deletion deletes a person's filings itself, as for messages.

**`message_attachments`** — `(message_id, file_id)` with `file_id UNIQUE`.
That `UNIQUE` is what makes "this upload is already attached elsewhere" a
database fact instead of a check-then-act race.

**`message_links` / `link_previews`** — links are recorded per message with
a position; the preview is cached per URL and shared by every message that
links it, with a `state` of `pending`/`ok`/`failed`. Failures are cached
too, so a dead link isn't refetched once per message that mentions it.

**`activity_items`** — `kind` (`mention` | `reply` | `dm` | `thread_reply`
| `report` | `user_report`, by constraint),
pointers at space/channel/message, `actor_id`, `read_at`. `space_id` is
nullable because a DM has no space. A `report` row (00085) has
`report_id` → `message_reports(id) ON DELETE CASCADE` and no channel or
message. A `user_report` row (00087) has `user_report_id` →
`user_reports(id) ON DELETE CASCADE` and no space, channel, message or
`report_id`. A second constraint (`activity_items_shape`) holds each kind
to its shape ([messaging.md](messaging.md#report-activity)); every other
row has a channel and neither report column. Five indexes:
`(user_id, id DESC)` for the feed, a partial index on unread rows for the
badge, `message_id` for the foreign key ([below](#foreign-keys)), and
unique partial `(report_id, user_id)` and `(user_report_id, user_id)`,
each one item per case per recipient and the foreign key to its cases'
table.

**`invites`** — `code UNIQUE`, `expires_at` (NULL = never), `max_uses`
(NULL = unlimited), `use_count`, `revoked_at`, a `label` for the people
who list invites, and the `role` the code grants (always `member` since
admin invites were withdrawn). Validity is evaluated at join time rather
than materialised, so an expiry needs no sweeper.

**`invite_uses`** — one row per join through an invite: `invite_id`,
`user_id`, `used_at`, indexed `(invite_id, used_at DESC)` for "who joined
with this". Both foreign keys cascade.

### instance

**`instance_settings`** — `key text PRIMARY KEY, value jsonb`. One table
for settings of every shape: the registration policy is a string, the
login-provider list is an array of objects, the LiveKit key pair is a
struct. A new setting is a new key, not a migration.

The rule that makes this work: **the environment seeds, the database
decides.** A variable is copied into its row when the row doesn't exist
yet; after that the admin page owns it, and an empty row means cleared.
See [runtime.md](runtime.md).

### files

**`files`** — `kind` (`avatar` | `space_icon` | `instance_icon` |
`attachment` | `link_preview` | `attachment_thumbnail` | `emoji`), `owner_id`, optional `space_id`,
`name`, `content_type`, `size`, `sha256`, `storage_key UNIQUE`,
`expired_at` (set by attachment retention), optional `width` and
`height` (an image attachment's size, read at upload), optional
`clip` (`voice` | `camera` | `screen`), `duration_ms` and `waveform` (a
recording made in the composer, as its sender's device described it), and
`thumbnail_of` (a thumbnail's original, `ON DELETE CASCADE`, unique). The bytes live in the blob store
under `storage_key`; this table is the record of truth for everything
*about* them, including the content type used to serve them. See
[files.md](files.md).

### integrations

**`outgoing_webhooks`** — a URL somebody else hosts: `url`, the raw
signing `secret`, `event_types`, an optional `channel_id` filter (SET NULL
on delete: losing the channel widens the hook and must not destroy its
secret), and `sequence`,
the `Stoop-Sequence` counter.

**`webhook_deliveries`** — the delivery log: one row per delivery,
written pending by the `fan_out_webhook_event` job and rewritten by the `deliver_webhook`
job after each attempt; `body` is cleared on success. `mention_user_id`
(00094) is the bot whose mention made a `message.mentioned` delivery,
null for any other. 00096 gave a row queued before 00094 its hook's
bot, so a redelivery by hand is checked against that bot; the job
already queued for it names no bot in its arguments, and is ended
unsent, as for a bot that does not run. The queue is the
`jobs` table. One index, `(webhook_id, created_at DESC)`, for the
settings page. See
[integrations.md](integrations.md#deliveries-as-jobs).

### push

**`push_keys`** — one row (`id boolean PRIMARY KEY CHECK (id)`): the
server's P-256 signing key for push (RFC 8292), `private_key` as PKCS #8
DER and `public_key` as the uncompressed point clients are handed. Made on
first use; two servers racing both insert with `ON CONFLICT DO NOTHING`
and read back the row that stood. The private key never leaves the server.

**`push_subscriptions`** — a device's Web Push subscription, at most one
per session: `credential_id` → `credentials(id) ON DELETE CASCADE`,
`UNIQUE`, so signing out, signing out everywhere, a replaced session
(confirm it's you), deactivation and the expiry sweep all remove it with no
code of their own. `user_id`, `endpoint` (https, 2048 characters at most),
`p256dh` (65 bytes) and `auth` (16 bytes), the device's keys (RFC 8291),
`local_server_id` (the device's own short name for this server, 1 to 32
ASCII letters, digits, `-` or `_`), `kinds` (`chat.v1.ActivityKind` numbers, sorted; empty means
none wanted), `created_at`, and the delivery record: `last_success_at`,
`failures` (failed attempts since the last success), `last_failure_at`
and `last_failure` (why, in fixed words). Registering again replaces the
row and clears its record. Failures never delete a row; a push service
answering 404 or 410 does
([push-payload.md](push-payload.md#what-the-push-services-answer-does)).
Indexed by `user_id`. A `deliver_push` job's `args` in `jobs` hold
identifiers only, never message text or names
([push-payload.md](push-payload.md#when-a-device-gets-one)).

## Identifiers

**Every id is a UUIDv7**, minted by the application (`rowid.New()`), not
by the database.

UUIDv7 embeds a millisecond timestamp in its high bits, so ids sort
chronologically. That single property buys a surprising amount:

- History paging is `WHERE channel_id = $1 AND id < $2 ORDER BY id DESC` —
  one index, no tiebreaker, no `(created_at, id)` composite, and no
  ambiguity when two messages share a millisecond.
- The read marker is a single id, and "unread" is `last_message_id >
  last_read_message_id`.
- The activity feed orders by `id DESC` and gets creation order for
  free.
- Ids are generated before the insert, so a message's id is known while
  building the transaction that also writes its attachments and links.

The cost is that ids leak an approximate creation time. For a chat service
where every message already carries a visible timestamp, that is not a
disclosure.

## Foreign keys

Postgres indexes the referenced side of a foreign key and not the
referencing side. Deleting a parent row runs a trigger per foreign key
that looks for children, and without an index on the referencing column
that lookup scans the child table, once per deleted row.

The rule: **a foreign key gets an index on its column when the parent is
deleted in bulk and the child table grows with use.** Messages are the
parent that qualifies, since the retention sweep deletes them a thousand
at a time and deleting a channel cascades through all of its messages.
Every table that grows and references `messages` leads an index with
that column. Most do through their primary key; the four nullable columns
use partial indexes:

```sql
CREATE INDEX messages_reply_to_idx ON messages (reply_to_message_id)
    WHERE reply_to_message_id IS NOT NULL;
CREATE INDEX messages_reference_idx ON messages (reference_message_id)
    WHERE reference_message_id IS NOT NULL;
CREATE INDEX activity_items_message_idx ON activity_items (message_id)
    WHERE message_id IS NOT NULL;
CREATE INDEX message_reports_message_idx ON message_reports (message_id)
    WHERE message_id IS NOT NULL;
```

At a million messages, deleting a batch of 1000 took about 65 s before
these indexes and 18 ms after.

Foreign keys left unindexed on purpose: those whose parent is a user,
space or channel (one parent row deleted at a time, so one scan per
child table), and those whose child table is small (`channels`,
`spaces`, `users`). `link_previews.image_file_id` is the nearest to the
line: files are deleted in bulk, and the scan cost 1.4 ms per file at
50,000 cached previews.

## Migrations

Goose, embedded in the binary, applied automatically at startup by
`db.Migrate` before anything else is constructed. **Upgrading is pull and
restart** — there is no separate migration step for an operator to forget,
and no window where a new binary runs against an old schema.

Conventions:

- One numbered file per change, `NNNNN_name.sql`, created with
  `make migrate-new name=…`.
- The first comment says which module owns what the migration touches.
- Every migration has a real `-- +goose Down`. They are for developing
  against a live database and for the test harness, not for production
  rollback — that story is below.
- Backfills go in the same migration as the column they fill (see
  `00004_space_roles.sql`, which adds `role`, backfills owners from
  `spaces.owner_id`, and then creates the unique index that the backfill
  makes satisfiable).

## Upgrades and rollback

Upgrading is the new binary against the old database; migrations run
before anything else. Rolling back is the old binary against the *new*
database, and the schema has to allow that, because "put the previous
image back" is the only rollback a self-hoster has that doesn't involve a
restore. So migrations follow **expand/contract**:

- A release may **add** tables, nullable or defaulted columns, indexes and
  backfills freely. The previous release's code never touches them and
  keeps working.
- A release may **drop, rename, or tighten** (`NOT NULL`, a narrower type,
  a new constraint) only what the *previous* release already stopped
  reading and writing. Removing something therefore takes two releases:
  N stops using it, N+1 drops it. Mind that sqlc expands `t.*` and
  `RETURNING *` into explicit column lists, so every column of a table
  sqlc reads is *read* by every shipped release: dropping one is always a
  contract against the previous release, and the floor goes to the
  dropping migration's own number (00070). The two releases buy the
  write-stop, not a rollback-safe drop.
- A backfill the new code depends on runs in the migration, not lazily, so
  the new binary never sees the half state — but the column it fills stays
  nullable or defaulted until the release after.

Review question for any PR with a migration: would the binary from the
last tag start against this schema and pass its tests? If not, split it.

Goose itself is fine with this: it ignores applied versions it has no file
for, so an older binary sees "nothing to run" against an additive newer
schema (`TestMigrateToleratesNewerAdditiveSchema`).

The exception is a contract migration, which by definition breaks an
older release. It says so by raising the one-row `schema_floor` table to
the last migration of the oldest release that still works against the
result (00049 sets 37: it refuses 0.1.0 only), and
`db.Migrate` refuses to start a binary whose newest embedded migration is
below that floor, naming both numbers, instead of failing at some later
query. Expand-only releases never touch the floor, so rolling back across
several of them still works. The fix for a refused start is the newer
binary, or the backup taken before it ran.

Three migrations raise the floor to themselves without dropping anything.
00063 adds private channels: an older binary would start against it and
treat every private channel as public, so it has to be refused. 00091
adds the `bot` space role: an older binary ranks a role it does not know
below member and inserts memberships with no `user_kind`. 00093
requires a creator of every bot: an older binary's bot insert names
none and would fail. Until the
release that ships such a migration is tagged, the floor names a
migration no release has.

00091 also moves data: every bot's membership becomes `bot`, and a space
a bot owned goes to the server's owner, or to the longest-standing
active server admin on a server with no owner, who joins it as its owner
when not already in it. With a bot-owned space and neither person, the
migration stops with an error. A report activity item a bot held is
deleted.

The usual shape is 00069, which makes `messages.seq` `NOT NULL` one
release after 00068 added it nullable: the floor goes to 68, the last
migration of 0.14.0, whose code always writes the column and so still
runs against the result, while 0.13.0 (newest 67) never wrote it and is
refused. 00065 set the floor to its own number because the release before
it could not run against a renamed column at all, and 00070, which drops
`channels.swept_seq`, does the same because 0.15.0's generated queries
name the column in every read of a channel row, as does 00096, which
drops `credentials.bounded`, and 00097, which drops `incoming_webhooks`
and `credential_bounds.channel_id`; a contract migration the
previous release *can* live with points at that release, not at itself.

A contract migration raises the constant `db.Floor` in the same PR.
`TestFloorMatchesSchema` migrates a fresh database and checks
`schema_floor` equals the constant, so the two cannot drift, and a binary
can say what an upgrade means for rollback with no database in front of
it. `db.Releases` maps each tag to the last migration it shipped; a
release candidate appends a row ([releasing.md](../releasing.md)). Together they
turn "the floor is 37" into "0.2.0 and later can start against this
database", which is what an operator needs to hear.

**A migration is self-contained.** It must be correct against a database
that has had every earlier migration and *no code* from any release in
between. That is why backfills live in the migration and never lazily in
code, and it is what lets a forward upgrade jump any number of minors.
What it forbids: a contract migration that assumes release N's code ran
for a while and cleaned something up. If N+1 drops a column, the migration
that drops it carries whatever copy N's code would have made.

**A long migration may run twice.** The compose health check gives startup
twenty seconds, and a container killed in the middle of a migration comes
back and runs it again. A migration that could take longer than that on a
large install, a rewrite of `messages`, needs a plan for being run
again from the start. An index over all of `messages` is not one: a
plain build took a third of a second per million rows on a laptop, and
nothing else writes during migration. `CONCURRENTLY` is not an option:
it waits for every open transaction, including a second instance queued
behind the migration lock, so the two wait on each other forever.
A check constraint or a foreign key added to `messages` is in the same
class: each reads every row once and rewrites nothing. 00077 adds two
checks, a foreign key and a partial index, and took 0.37 s for the
`ALTER TABLE` and 0.09 s for the index at two million rows (868 MB, in
cache, on a laptop). Goose runs the file in one transaction, so a start
killed midway leaves nothing behind and runs it again from the top.

A **patch release carries no migrations.** A fix that needs the schema
ships as a minor ([releasing.md → Versions](../releasing.md#versions)).

## Queries and sqlc

Hand-written SQL, generated Go. `sqlc.yaml` points at
`internal/db/migrations` for the schema and at one query directory per owning
module, and emits `internal/dbgen`.

Type overrides worth knowing: `uuid` maps to `string` (ids cross the
protobuf boundary as strings, and converting at every edge would be noise),
`citext` to `string`, `timestamptz` to `time.Time`, and nullable columns to
pointers. So a `*time.Time` in `dbgen` means the column is genuinely
nullable, which reads well at the call site.

Transactions go through `db.InTx` (a module's `inTx` wraps it), and there
are few of them, on purpose.
The two that matter:

- **`SendMessage`** writes the message, its attachment links, and its link
  records in one transaction. An attachment claim that fails — because the
  file is already attached to another message — must not leave a bare
  message behind.
- **`createAccount`** inserts the user and, for a provider sign-up, its
  `user_identities` row together — a provider sign-up can never leave an
  account with no identity attached. The same transaction takes a Postgres
  advisory lock and re-counts users inside it, because the first account on
  a fresh instance becomes the instance admin and two simultaneous first
  registrations must not both observe an empty table.

Registration with an invite is deliberately *not* one transaction: it
cannot be, since redeeming the code is chat's work reached through a port.
The account is created first and the code redeemed after, best-effort. If
the code was exhausted in the interval the account still stands and the
person can try another once signed in — the opposite ordering would throw
away a valid account over a race on an invite.

Everything else is a single statement, which for a single-instance service
with a bounded working set is both simpler and fast enough.

## What is deliberately not in the database

| State | Where it lives instead | Why |
| ----- | ---------------------- | --- |
| Presence and status | Gateway memory | It is a fact about a live TCP connection. Persisting it means reconciling it after a crash, and the reconciliation is always wrong for a while. A restart drops it and clients reconnect. |
| Typing hints | Gateway memory, rate-limited | Worthless two seconds later. |
| Voice participation | Gateway memory, client-reported and checked against LiveKit every 15 s | LiveKit is the source of truth for media ([voice.md](voice.md#presence-in-a-voice-channel)). |
| The chosen theme | `localStorage` | A per-browser preference. Nothing a space or an admin sets should be able to recolour someone's client. |
| The voice cue switch | `localStorage` | A per-browser preference about this device's speakers; the desktop app keeps one for every server it holds. |
| Draft messages | `localStorage`, per account and conversation | Signing out deletes them; one untouched for seven days expires. |

## Testing against Postgres

`internal/db/dbtest` creates a throwaway database per test when
`STOOP_TEST_DATABASE_URL` is set, and the tests skip otherwise — so `go
test ./...` works on a clean checkout with no services running, and the
same command exercises the real schema in CI where Postgres is available.
The migrations run once, into a template database named after a digest of
the migration files and the base database, and each test gets a copy of it, because copying is
far quicker than migrating. A run whose migrations match an existing
template reuses it; a new or edited migration changes the digest, so that
run builds a template of its own, which means every such run is still a
migration test. Templates are left behind on a long-lived Postgres
(`stoop_test_template_*`) and can be dropped by hand. A test that needs an
empty database, to migrate it itself, asks for one with `dbtest.NewURL`.

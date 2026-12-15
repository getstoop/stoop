# Modules, ports, and the composition root

Stoop is one process, and the code inside it is organised as if it weren't.
This document explains what the boundaries are, how they are enforced, what
they cost, and what they buy.

## Why a modular monolith

A five-person community does not need a service mesh, and an operator with
a Raspberry Pi cannot run one. So Stoop ships as a single binary. But
"single binary" and "single ball of mud" are different claims, and only the
first one is a virtue.

The boundaries exist so that if one part of Stoop ever does need to run
separately — a voice service somewhere with better connectivity, a file
service on the box with the big disk — the change is confined to the
package that wires things together. Everything a module knows about the
outside world it knows through an interface it declared itself. Swapping
that interface's implementation for a Connect client that talks to another
process is a change in `internal/app` and nowhere else.

The boundaries also pay for themselves before any extraction: they make it
possible to read one module and know that nothing outside it is reaching
into its tables, and they make a change's blast radius legible from the
import graph.

## Modules and support packages

A **module** owns a slice of the domain, owns the tables that slice lives
in, and usually exposes a Connect service. There are nine: `auth`,
`chat`, `instance`, `realtime`, `voice`, `files`, `integrations`, `jobs`,
`push`.

A **support package** owns a mechanism, not a domain, and may be imported
by anyone (subject to the rules below): `events`, `eventrelay`, `restart`,
`db`, `dbgen`, `config`,
`authctx`, `accesswire`, `apierr`, `rowid`, `text`, `pbtime`, `zone`, `release`, `diag`, `blob`,
`unfurl`, `kv`, `mail`, `netguard`, `ratelimit`, `trustedproxy`, `tailnet`, `cftunnel`,
`buildinfo`, `webui`.

A helper two modules both write earns a support package when it has
callers in several packages and the package name says what it holds;
there is no util package. Two sites of a one-liner stay as copies.

Keyed state that lives and dies in memory — a lockout per username, a
sign-in attempt per desktop window, a bucket per client address — goes in
a `kv` store, never in a new map with its own mutex. Every store has a
cap and every entry a ttl. `internal/app` opens the backend and hands it
to the modules; today that is the in-process one, and a shared one would
be another backend wired in the same place.

Locks are the exception. A store may evict or expire an entry, and a lock
that vanishes while it is held lets a second holder in. The files module
keeps the lock and running hash of each unfinished upload in a map of its
own (`internal/files/upload_state.go`), bounded by the unfinished uploads
an account may have and pruned when one ends
([files.md](files.md#chunked-uploads)).

`internal/app` is neither. It is the composition root, and it is allowed to
know everything.

`cmd/stoop-mcp` and `internal/mcptools` are not part of the server at
all: they make up the MCP program, which reaches the server
only through its Connect API with a token ([mcp.md](mcp.md)).

## Rule 1 — modules never import each other

`internal/chat` must not import `internal/auth`, and so on for every pair.

What a module *may* import: `gen/` (generated protobuf and Connect code),
`internal/db` helpers, its own slice of `internal/dbgen`, the other support
packages above, the standard library, and third-party libraries.

**Enforcement is mechanical.** `.golangci.yml` configures `depguard` with
one rule block per module, denying every other module path by import
path. A violation fails `make lint` and therefore fails CI, which is what
makes the rule a rule rather than a preference. Some deny entries are
written as globs (`…/internal/auth{,/**}`) so that `internal/authctx` — a
different package whose path merely starts the same way — stays allowed.

Two extra deny entries encode boundaries that are not module-to-module:

- **`internal/realtime` may not import `internal/dbgen`.** The gateway has
  no database access at all. Everything it knows about who may hear what,
  it learns through a port. This is what keeps it a pure fan-out layer, and
  it is why a multi-node deployment could move it behind a network bus
  without dragging query code along.
- **`internal/blob` may not import `internal/dbgen`.** The blob store is
  bytes by key; the metadata that gives those bytes meaning belongs to the
  files module.

One rule is an allow list rather than a deny list: **`mcp-tools`**, for
`internal/mcptools` and `cmd/stoop-mcp`, admits the standard library,
Connect, protobuf, the MCP SDK, `gen/`, itself, and two small helpers
that touch no database or module (`internal/buildinfo`,
`internal/accesswire`), so no
server module can creep into a program that is only a client
([mcp.md](mcp.md#the-package-split)).

## Rule 2 — cross-module needs are consumer-owned ports

When a module needs something another module has, it does **not** get a
reference to that module. It declares an interface, in its own package,
describing the narrowest thing it needs — and `internal/app` supplies an
adapter.

The direction matters. If `chat` imported an interface that `auth` defined,
the coupling would still be there, just spelled differently. Because the
interface belongs to the consumer, it is shaped by what the consumer needs
rather than by what the provider happens to expose, and it stays small.

### The port catalogue

| Consumer | Port | Backed by | What it buys |
| -------- | ---- | --------- | ------------ |
| `chat` | `UserDirectory` | auth | Author and member records for rendering messages and rosters; whether an account is an active instance admin, whom anyone may message directly; whether an account is deleted or deactivated, or a bot stopped with its creator, which reminder delivery asks before it posts in someone's name; whether an account owns the server and when it was made, for a report of the person. |
| `chat` | `PresenceLister` | realtime | Which of these users are connected — the whole of `@here`. |
| `chat` | `InstancePolicy` | instance | Whether space admins may create spaces, and whether voice is available. |
| `chat` | `FileDirectory` | files | Verify an attachment claim; delete a deleted message's files. |
| `chat` | `Unfurler` | `internal/unfurl` | Fetch a URL's Open Graph metadata, through `internal/netguard`. |
| `chat` | `PreviewImages` | files | Store a fetched preview image as a file. |
| `chat` | `VoiceRooms` | voice | Clear a voice room when its channel or space goes, or a member is removed. |
| `chat` | `ServerAdmins` | auth | The active server admins, who review reports of a person and hear `user_reports_changed`. |
| `chat` | `BotTokens` | auth | Delete a departing member's dead bot tokens (those left with no bound; never one bound to a membership it holds), from the one removal path that leaving, a kick, a ban and `RemoveBotFromSpace` share. They already reach nothing (each is bound to the membership row the removal deleted); this is clean-up after the commit, and the integrations sweep deletes any it missed. And read one bot token by id as a request with it would carry it (`BotToken`: its grant, and the space its bound still reaches), which a bot's reminder is prepared under before the lock (its mentions); and the same read inside chat's own transaction, found only while the bot runs (`RunningBotTokenIn`, given the `pgx.Tx`, as `EnqueueInLaneTx` is), on which the one decision whether a bot's reminder or event start line posts is made, under the channel's lock, with auth's own query. |
| `chat` | `AccountDeactivator` | auth | Deactivate an account through a report of the person: `auth.EnsureDeactivated`, the Accounts page's refusals (the owner, the last active admin), safe to retry (keeps an earlier deactivation's time, revokes every credential again). |
| `chat` | `EmojiImages` | files | Re-encode and store a custom emoji's image and its still, refusing in words a person reads. |
| `chat` | `EmojiPolicy` | instance | Whether the owners and admins of spaces may add custom emoji (`emoji_creation`). |
| `chat` | `People` | auth | Every active person, who each hear `custom_emoji_changed` on their own topic. |
| `auth` | `RegistrationPolicy` | instance | May this registration proceed? |
| `auth` | `InviteRedeemer` | chat | Validate a code before creating an account; redeem it after. |
| `auth` | `ProviderSource` | instance | The effective OIDC provider config and its exact callback URL. |
| `auth` | `PasswordPolicy` | instance | Whether the password form is open to this account. |
| `auth` | `TokenPolicy` | instance | Who may use personal tokens. |
| `auth` | `SessionPolicy` | instance | How long a sign-in lasts. |
| `auth` | `DeletionPolicy` | instance | Whether people may delete their own accounts. |
| `auth` | `EmailRequirement` | instance | Whether the server requires an email address (`require_email`). |
| `auth` | `AccountDeparture` | chat | Hand on the spaces a deleted account owns, and take it out of every space. |
| `auth` | `SpaceMembership` | chat | Whether an account is a member of a space: a bot reads the profile only of a member of its token's space. |
| `auth` | `VoiceEviction` | chat | Take a deactivated account, and the bots a deactivated, demoted or deleted person created, out of the voice rooms of every space they are in, and a bot whose token was revoked out of that token's space's. Best-effort. |
| `instance` | `UserAdmin` | auth | List, promote, deactivate, rename, reset — the admin page's user tab. Also the active admins, for `ListInstanceAdmins`. |
| `instance` | `TailscaleController` | `internal/tailnet` | Apply saved settings to the embedded node; report its status. |
| `instance` | `CloudflareTunnelController` | `internal/cftunnel` | Apply saved settings to the cloudflared child process; report its status. |
| `instance` | `LiveKitReporter` | `internal/app` | What the Hosting page can say about the voice sidecar. |
| `instance` | `UpdateChecker` | `internal/app` | The newest release in the release index, cached. |
| `instance` | `RetentionCounter` | chat, files | What a retention period would delete now, for `PreviewRetention`. |
| `instance` | `JobRecords` (a function port) | jobs | One row per schedule with its latest run, for the Background work panel, the `jobs` check and `/metrics`. |
| `realtime` | `SessionVerifier` | auth | Authenticate the WebSocket upgrade: the identity and the credential it presents. |
| `realtime` | `MembershipLister` | chat | Which space topics this connection subscribes to. |
| `realtime` | `ChannelLookup` | chat | Resolve a voice channel's space; list a DM's participants. |
| `realtime` | `DoNotDisturbLookup` | auth | Whether a person is on do not disturb, and until when. |
| `realtime` | `VoiceRooms` | voice | Who LiveKit has in which room, and one removal with no repeat, for the voice check. |
| `realtime` | `VoiceAccess` | chat, auth | Whether a room is one of our channels and which of the people in it may be: readers of an open voice channel (chat) whose accounts may act (auth). |
| `voice` | `ChannelDirectory` | chat | Is the caller a member of this channel, and is it a voice channel? |
| `voice` | `UserDirectory` | auth | The display name other participants see. |
| `voice` | `RelayProvider` | instance | The TURN relay in force, read per join. |
| `files` | `Avatars` | auth | Set the avatar pointer; report which files are still someone's avatar. |
| `files` | `Spaces` | chat | Authorise an icon upload; set the icon pointer once the job has normalised it; authorise downloads; report referenced files. |
| `files` | `InstanceIcon` | instance | Set the server icon pointer once the job has normalised an upload, or clear it; read the id in force, for the download rule and the sweep. |
| `files` | `SessionVerifier` | auth | Authenticate the plain-HTTP download handler: the identity and its credential. |
| `files` | `Policy` | instance | The storage quota and the per-upload cap. |
| `files` | `JobQueue` | jobs | Queue the file sweep by hand, a `normalise_image` job per avatar or icon upload in a lane per target, and a `thumbnail_attachment` job per large image attachment; the kinds files performs. |
| `integrations` | `SpaceAccess` | chat | A channel's space and the space's name; add a bot to a space, with the Bot role, and take it out; when a bot joined a space (`MemberSince`), the membership a bot token is bound to; which space actions the caller holds in a space, the cap on what they may give a bot token there and, through `members.manage`, whether they oversee it, for what a bot's profile shows them. |
| `integrations` | `BotIdentities` | auth | Create (recording the creator), rename and deactivate bots; whether a bot runs; mint and revoke their tokens; delete the tokens whose membership has ended, of a bot about to join a space or of every bot in the sweep; the people behind creator ids. |
| `integrations` | `Policy` | instance | Whether outgoing webhooks are on, whether private targets are allowed, the public URL. |
| `push` | `Accounts` | auth | Whether the recipient is on do not disturb; which of their sessions have not expired, when heard and before each attempt. |
| `push` | `Sockets` | realtime | Whether a session has a live socket now, so the item is not pushed to that device too; whether the person used another of their sessions in the last 5 minutes, so it is not pushed to this one. |
| `push` | `Chat` | chat | The channel's and space's names, and the recipient's waiting total, for the payload; before each attempt, the item as the feed shows it now (actor and preview) or nothing once it is no longer pending (read, gone, unreadable, muted) ([push-payload.md](push-payload.md)). |
| `push` | `Policy` | *(none yet)* | The server-wide switch. Nothing implements it: with no setting, push is on. |
| `push` | `Jobs` | jobs | Queue a `deliver_push` job per device; deliveries go out through `internal/netguard`. |
| `integrations` | `Jobs` | jobs | Queue a `fan_out_webhook_event` job in the space's lane, and a `deliver_webhook` job in the hook's lane inside the transaction that writes its log row; discard a deleted hook's lane; read a delivery's job state for the sweep; see [integrations.md](integrations.md#deliveries-as-jobs). Deliveries go out through `internal/netguard`. |

Two patterns recur in that table and are worth naming.

**Authorisation is asked, never re-implemented.** `files` does not know what
a space member is. It asks chat — `Spaces.ChannelSpaceToPostIn`,
`Spaces.RequireManageSpace`, `Spaces.IsSpaceMember` — and gets back either
an answer or a Connect error it can return unchanged. There is exactly one
implementation of "may this person read this channel", and it lives in the
module that owns membership.

**A module enqueues only kinds it performs**, through its own port onto
`jobs`; the performers are registered in `internal/app`, the one package
that sees both the registry and the module methods, and a kind's argument
type is declared beside its performer in the owning module
(`files.NormaliseImageArgs`, `integrations.DeliveryArgs`). Another module
that wants that work publishes an event instead.

**The sweep is a question, not a scan.** `files` cannot look for orphans by
querying other modules' tables, so instead it asks: *of these ids, which do
you still point at?* (`Avatars.ReferencedFiles`, `Spaces.ReferencedFiles`).
The boundary forced a design that is also the better one — a batched
question with a bounded answer, where a future module that starts holding
file pointers only has to implement the same method.

### The one cycle

`auth` needs `instance` (registration policy, password policy, providers)
and `instance` needs `auth` (user administration). Both cannot be
constructor arguments, so the cycle is closed with setters after both
services exist:

```go
authSvc := auth.New(pool, opts)
instSvc := instance.New(pool, userAdmin{authSvc})    // instance ← auth
chatSvc := chat.New(pool, bus, userDirectory{authSvc})
authSvc.UseRegistrationPorts(instSvc, chatSvc)       // auth ← instance, chat
authSvc.UseProviders(providerSource{instSvc})
authSvc.UsePasswordPolicy(instSvc)
// ...and the same for the token, session and deletion policies
```

Every port wired this way has a documented nil behaviour, so a module works
before its optional ports arrive and in tests that never wire them: no
`RegistrationPolicy` means registration behaves as open, no
`PresenceLister` means `@here` reaches nobody, no `FileDirectory` means
`SendMessage` refuses attachments, no `Policy` means uploads are unlimited,
no `InstanceIcon` means the server has no icon.
This is not defensive coding for its own sake — it is what lets each
module's tests construct it alone.

## Rule 3 — each module owns its tables

| Module | Tables |
| ------ | ------ |
| `auth` | `users`, `credentials`, `credential_bounds`, `user_identities` |
| `chat` | `spaces`, `space_members`, `space_bans`, `user_blocks`, `channels`, `channel_reads`, `channel_mutes`, `space_mutes`, `channel_pins`, `dm_members`, `messages`, `message_mentions`, `message_reactions`, `message_attachments`, `message_links`, `link_previews`, `activity_items`, `invites`, `invite_uses`, `reminders`, `message_reports`, `message_report_filings`, `user_reports`, `user_report_filings`, `custom_emoji` |
| `instance` | `instance_settings` |
| `files` | `files` |
| `integrations` | `outgoing_webhooks`, `webhook_deliveries` |
| `jobs` | `jobs`, `job_schedules`, `job_dispatchers` |
| `push` | `push_keys`, `push_subscriptions` |
| `realtime` | *(none — by rule)* |
| `voice` | *(none)* |

Ownership is auditable from the filesystem: sqlc query files live one
directory per module
(`internal/db/queries/{auth,chat,instance,files,integrations,jobs,push}/`),
one file per entity. A query against another module's columns would have to
be written into that module's directory, where it would be obvious in
review.

**Foreign keys across module lines are fine.** `spaces.owner_id` references
`users(id)`; `users.avatar_file_id` references `files(id)`. Referential
integrity is the database's job, and giving it up would be a real cost for
a notional benefit. What is forbidden is *reading* another module's columns
— that goes through a port. A future extraction would drop those
constraints and keep the ports; that is a known, bounded consequence rather
than a surprise.

## Rule 4 — async decoupling via the events bus

`chat` never calls the gateway. It publishes a
`stoop.realtime.v1.ServerEvent` to a topic; the gateway subscribes to the
topics each connection is entitled to and writes frames. Neither package
imports the other. [realtime.md](realtime.md) covers the protocol, the
topics, the delivery guarantees (there are deliberately almost none), and
the recovery model.

## Rule 5 — `internal/app` is the only all-knowing package

`app.New` is the whole assembly, in order:

1. **Connect and migrate.** `db.Connect` opens the pgx pool and pings it;
   `db.Migrate` applies the embedded goose migrations. Both must succeed
   before anything else is constructed — a server that started on an
   unmigrated schema would fail later and less clearly.
2. **Build the bus and the blob store.** `blob.NewFS` is the only place a
   store is constructed anywhere in the codebase, which is what makes a
   second backend a change here rather than a change in `files`.
3. **Construct the modules** and seed the instance settings from the
   environment (first boot only).
4. **Wire the ports**, including the cyclic pair via setters.
5. **Settle the LiveKit credentials** (`livekitKeys`). This is the one
   piece of startup logic with real policy in it, and it lives here because
   it spans config, instance settings, and the filesystem — see
   [voice.md](voice.md).
6. **Build the interceptor chain**: a 4 MiB read cap on every Connect
   message, then the rate-limit interceptor — which must run *before* auth,
   since its whole job is protecting unauthenticated procedures — then the
   auth interceptor.
7. **Mount one mux**: seven Connect handlers, the multipart upload endpoint,
   the file download handler, `/ws`, `/auth/` for the OIDC redirects,
   `/livekit/` for the signaling proxy, `/healthz`, `/version`, `/metrics`, and the embedded SPA at
   `/` as the fallback.
8. **Wrap the mux**: `securityHeaders` inside, `secureTransport` outside.
   The order is load-bearing — the headers read the TLS verdict that
   `secureTransport` puts on the context, so HSTS is only promised on a
   request that actually arrived over HTTPS.
9. **Seed from the environment**: hand reachability, login providers and
   password sign-in their environment values, then `SeedFromEnv` copies
   each into its row if it has none.

Steps 1 to 4, with the jobs registry, the schedules and link previews,
are one unexported builder that `app.New` and `app.NewRunner` share;
`New` adds the rest, which only the server runs, and `NewRunner` (the
root of `stoop jobs`) adds nothing.

`cmd/stoop/main.go` stays short: dispatch the `admin`
subcommand, load config, install a signal-cancelled context, `app.New`,
`app.Run`.

`app.Run` starts the plain listener, then `StartBackground` (the job
dispatcher, the webhook subscriber, the push listener, the Tailscale and Cloudflare Tunnel
managers, the sampler and, with voice configured, the voice check;
[runtime.md](runtime.md#background-work)),
then blocks. On cancellation, or when the listener fails, it gives the
HTTP server and the background goroutines ten seconds together, then
closes the pool. A failure on the Tailscale listener is logged, never
fatal: the plain listener is the baseline and must not be taken down by
an optional front door.

## What extraction would actually involve

Take `voice`, the easiest case. It owns no tables, and its ports are two
lookups and a settings read. To run it as its own service:

1. Give it a `main` that constructs `voice.New` with Connect clients in
   place of the adapters.
2. In `internal/app`, replace `voiceSvc` with a Connect client for
   `stoop.voice.v1.VoiceService` and drop the local mount.
3. Point the browser's `/livekit` proxy at wherever the new service lives.

Nothing in `internal/voice` changes. `chat` and `auth` never learn about
it. The proto contract the modules already speak is the same contract the
network would carry — which is the entire reason the contracts are protobuf
rather than Go interfaces over Go structs.

`chat` would be the hard case, because both the gateway's fan-out and the
attachment-claim transaction currently benefit from being in-process. That
is a genuine cost of extraction, and it is why nothing is extracted today:
the boundaries are kept honest so the option stays open, not because the
option is about to be taken.

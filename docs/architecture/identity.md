# Identity: accounts, sessions, and sign-in

`internal/auth` owns who someone is. It does not own what they may do —
that is [permissions.md](permissions.md) — and it deliberately owns very
little machinery, because the machinery is where authentication systems go
wrong.

Two design commitments shape everything below:

**One account per instance, many spaces.** You sign in once and
participate in every space you belong to; a space never has an identity
of its own.

**Email is optional.** A server works with no mail set up. With an SMTP
server connected ([email.md](email.md)), a person can add and confirm an
email address (below) and reset a forgotten password through it
([Recovery](#recovery)), and the admins can require one of every person
([Email address](#email-address)).

## Accounts

`users` rows are never deleted. Deactivation (`deactivated_at`) prevents
login and revokes every session immediately, but keeps the row so old
messages keep an author. It also puts the person out of every voice room
they are in, through auth's `VoiceEviction` port, which chat implements
(best-effort, like every voice eviction: an unreachable media server does
not fail the deactivation). Deleting the row would either orphan authorship or
destroy other people's conversations; neither is a defensible answer to
"someone left".

A deactivated person can be reactivated; a deactivated bot never is
([A bot's creator](#a-bots-creator)). While a person is deactivated the
bots they created are stopped, and leave voice with them.

**A deactivated account leaves other people's lists of people.** Its
`space_members`, `channel_members`, group and conversation rows all
stay, so reactivating restores everything, but chat leaves it out of
`ListMembers` (the member list, online and offline, and the @mention
suggestions built on it), `ListChannelMembers`, each group's people in
`ListGroups`, the new-message picker (`ListDirectMessageCandidates`)
and the member counts: a space's on the server admin's Spaces page and
on an invite's preview, and a private channel's on Space settings →
Channels. Chat reads no `users` column for any of this: it resolves the
member ids through its `UserDirectory` port, once per request, and
counts in Go; only the new-message picker's query, which has a limit,
filters on `users.deactivated_at` itself. A bot deactivated is left out the same way; one that is only
stopped with its creator is not deactivated and stays listed.
`GetMember` and `GetUserProfile` still answer for the account (a
profile card opened from an old message), and its old messages keep
their author. `MessageAuthor.deactivated` and `PublicProfile.deactivated`
say an admin deactivated it; neither is set for a deleted account, which
has `deleted`. A one-to-one conversation with a deactivated person is
read-only until they are reactivated, and no new one is started with
them ([messaging.md](messaging.md#direct-messages)). Server admin →
Accounts lists every account, deactivated or not, so admins can find
one to reactivate or rename.

A deactivated account also collects nothing while it is off: no
Activity item and no mention row, for any message, reminder, event or
report ([messaging.md](messaging.md#activity)). What it had stays, and
nothing is backfilled when it comes back. Nor can it be put in a
private channel (`AddChannelMembers` refuses with `FailedPrecondition`
on `user_ids`) or a group.

Deactivating and reactivating are announced once the write commits,
through auth's `MemberAnnouncer` port, which chat implements
(`AnnounceMemberUpdated`, the same call a rename makes): `member_updated`
goes to each of the person's spaces, to their own devices, and to the
people in a conversation with them who share no space with them, and
open clients refetch the person and the lists that show them. The bots
a demotion or a deletion deactivates for good are announced the same
way. `member_removed` is not used: the account has not left anything.

An admin can rename a deactivated person from the Accounts page to free
their username for someone else (`RenameAccount`, as for any rename).
Unlike a [deleted account](#deleting-your-account), the display name does
not follow the username, because the person may come back: if they are
reactivated, they sign in with the new username.

An admin deactivates an account from the Accounts page
(`InstanceService.SetUserActive`) or by closing a
[report of the person](messaging.md#person-reports) with deactivate
(`ChatService.ResolveUserReport`). Both write under the admin roster
lock (`underAdminGuard`) with the same refusals, the owner and the last
active admin, and then put the person out of voice and revoke every
credential: one helper (`deactivate` in `internal/auth/admin.go`) does
all three for both. The report path, through chat's
`AccountDeactivator` port, is `auth.EnsureDeactivated`: it may be a
retry, so an account deactivated already keeps the time it was, is put
out of voice again (harmless) and has its credentials revoked again,
which a failed revocation would otherwise leave behind.

**The id is the identity.** `users.id` is what every other table, every
port and every event references. Usernames are therefore freely renameable
without any consequence beyond display — a property most systems have to
retrofit painfully. `username` is `citext`, so handles are
case-insensitive; `display_name` keeps whatever capitalisation was typed.

Two flags qualify a handle. `username_pending` marks a handle derived from
a provider claim that its owner hasn't confirmed, so the client can nudge
them once. `username_frozen` is an admin lock on self-service renames,
for after an offensive handle has been cleaned up; admin renames bypass it.

### The server owner

One account owns the server: `users.is_owner`, set on the first account in
the same transaction that makes it the first admin.

Through the API nobody — the owner included — demotes, deactivates or
deletes the owner, and no admin resets the owner's password; the owner
changes it on their profile page. Renaming the owner or clearing their
profile is refused too, and only the owner renames or clears another
admin (see Profiles). Ownership moves only by
`InstanceService.TransferOwnership`, which only the owner may call and
only to an active person admin, under the admin roster lock. Afterwards
the old owner is an ordinary admin.

The host operator is above all of this: `stoop admin transfer-owner` and
`stoop admin reset-password` work on any account, the owner's included.

The database holds the rule too: a check constraint keeps the owner an
active person admin, and a partial unique index allows one at most, so a
code path that forgets the guard fails rather than orphaning the server.

### Deleting your account

`AuthService.DeleteAccount` is a person deleting their own account, and
it follows the same rule: the row stays. Their messages keep their
author, shown with the name and a mark that the account is deleted
(`MessageAuthor.deleted`, `PublicProfile.deleted`); the username stays
held so nobody can be impersonated by registering it, until an admin
releases it (below); the display name
becomes the username and the avatar, bio, pronouns, do-not-disturb state,
reported time zone, last activity and password go, as do every session, token and provider link. The
account is deactivated for good: an admin cannot bring it back. The bots
the person created are deactivated for good in the same transaction
([A bot's creator](#a-bots-creator)).

Before any of that, the spaces they own are handed on through auth's
`AccountDeparture` port, which chat implements: to the space's longest-serving admin, or with none,
to the longest-serving instance admin, who is joined to the space as its
owner. Then they leave every space, and each private channel they were
in records that they left
([messaging.md](messaging.md#system-messages)). Those rows go out
before the account is marked deleted, so they arrive with the person's
old name; the web client corrects it from the profile when the
departure is announced, the mobile app shows the row's name as it was
sent, and history shows the author as a deleted
account. If leaving one space fails, or a step after leaving them all
does, the spaces already left stay left and hear `member_removed` as
from a leave (voice drops them too). Unless the account had already
been marked deleted, it stays usable, and deleting it again finishes
the rest.
The person's own notes are deleted last in the departure, with the
messages in them, and like the spaces left they are not brought back:
when the account's own write then fails (a lost race for the last
admin, a database error), the account stays usable without its notes; the files those carried are collected by the sweep
([files.md](files.md#the-sweep)), as a deleted channel's are. Other
conversations are left as they are, and a one-to-one conversation with
the deleted account becomes read-only for the person left in it
([messaging.md](messaging.md#direct-messages)). Reports are kept: the
ones the person filed stay on their cases, and a case about them stays
in the admins' queue, its subject marked deleted
([messaging.md](messaging.md#person-reports)).
The hand-over runs first because it is not undone: a failure after it
leaves an account that still works and can be deleted again.

The call needs a recent sign-in (Confirm it's you, below); it comes only
from a session, never a token; the owner and the last active admin are refused,
under the same lock as a demotion. No setting turns it off: everyone
else may always delete their own account.

**Releasing the name.** An admin frees a deleted account's username by
renaming the account (`RenameUser`, which goes down the ranks as for any
account). The display name of a deleted account is its username, so a
rename that sets the username sets the display name to it as well,
whatever display name was sent: the old name is then gone from the
account's messages and free to register, which is how someone who
deleted their account comes back under their old name.

### Profiles

`users.pronouns` (40 characters) and `users.bio` (300), both plain text run
through a whitespace collapse so neither can become a paragraph. They
appear in two places: the profile card, opened by clicking a name, and
the profile page the card leads to (web.md → Routing).

**They deliberately do not ride on `chat.Member` or `chat.MessageAuthor`.**
Those types exist to render lists cheaply, and no list shows these fields.
A roster is dense, and pronouns trailing a name everywhere buys visibility
at the cost of the surface people actually use to find someone. Instead the
card reads one person through `AuthService.GetUserProfile` — which is also
why it works identically in a DM and in a space, and why nothing here is
realtime: the card fetches fresh on open, as it already did to render a
renamed author on an old message. A bot reads only its own profile and
those of the members of its token's space; anyone else answers exactly
as an unknown account does, so a bot can't find out who else is on the
server. The profile names no space, so there is nothing more to trim.

Putting a 300-character mutable string on `MessageAuthor` would
denormalise it onto every message of every history page. Anything that
wants these fields in a list has to add them to a port and a proto, and
argue with this paragraph first.

**Profiles are public to any signed-in user** — the same line drawn for
avatars in [files.md](files.md), and a policy rather than an oversight.
There is no shared-space test, which also keeps the whole feature inside
`internal/auth`: the membership tables belong to chat, so gating on them
would mean a port from auth into chat for a card and a page that show two
short strings and a date.

Moderation is **clearing only** (`instance.ClearUserProfile`, admins). An
admin sometimes needs to take down a slur; nobody needs an admin authoring
someone else's self-description, so there is no admin path that *writes*
either field.

Clearing a profile and renaming an account (`RenameUser`) go **down the
ranks only**: the owner over admins, admins over members. Admins can't do
it to each other, nobody can do it to the owner, and your own is the
profile page's.

### Local time

A profile page says what time it is for the person ("4:12 PM local
time"), so a reader can tell whether it is a reasonable hour to write.
The zone is never typed in: each device reports its IANA name with
`AuthService.ReportTimeZone` when its socket opens, and again when the
page comes back into view in another zone (the web app in
`api/timeZoneReport.ts`; the phone app the same for each server it is
signed in to, in `mobile/src/realtime/timeZoneReport.ts`), and
`users.time_zone` keeps the latest report
from any device; a report of the zone already stored writes nothing. The
name must be a canonical one in the zone database in the binary
(`internal/zone`, which reminders use too): no paths, no other spelling. Others see it only as
`PublicProfile.time_zone`, which `GetUserProfile` fills only while the
person's `show_local_time` switch is on (it starts on), and never for a
bot or a deleted account: the switch is enforced by the server, and the
person's own page follows the same rule. The page writes the time in the
reader's locale and hour cycle and never shows the zone's name. Turning
the switch off sends no event and nothing polls: the server stops sending
the zone at once, but a reader who already has the page open keeps the
zone they were sent, and the clock keeps ticking in it, until their app
next fetches that profile. That is when they come back to the window or
tab, open the page again, or reconnect, once their copy is more than 30
seconds old (the query cache's defaults and the profile query's stale
time).

### Last active

`users.last_active_at` is when the person last used the app while signed
in. It is stamped in the same throttled write that records a session's
use (`TouchCredential`, at most once a minute), so it is accurate to the
minute at best. A personal token's use does not stamp it, since a script
running on a token is not the person engaging, and a bot holds no
session, so a bot's stays null. Deleting an account clears it. 00098
started each person from the session rows they still held: the latest
recorded use, or a session's creation when its use was never recorded;
someone with none stayed null. `GetUserProfile` carries it as
`PublicProfile.last_active_at` and the admin account list as
`InstanceUser.last_active_at`; a client words it roughly ("Active 3 days
ago") and shows presence instead while the person is online.

### Terms of use

The server records which version of the terms of use each account
accepted; the clients decide when to ask. `users.accepted_terms_version`
starts at 0 (none accepted) and reaches the person as
`User.accepted_terms_version` on `GetMe` and `Login`.
`AuthService.AcceptTerms(version)` sets it to the larger of the stored
version and the one sent, so it only moves forward and a repeat is
harmless; a version below 1 is refused. It needs `profile.manage`, like
the other writes to a person's own account, so a session covers it and a
narrower personal token does not; a bot is refused, since a bot never
accepts terms. The server refuses
nothing on account of terms: posting, bots and personal tokens work the
same whatever the version. The web app's gate, and the file that holds
the terms and their version, are in
[web.md](web.md#the-terms-gate). The test seeds (`web/e2e/seed.mjs`, which the
mobile seed uses, and `scripts/dev-reset.mjs`) accept a very large
version for every seeded person.

### Email address

Optional unless the server requires one (below), one per account: `users.email` holds a confirmed address,
`users.pending_email` one waiting for its link. The confirmed address stays
in force until a new one is confirmed.

- **Unique among confirmed addresses only** (a partial unique index on
  `citext`). Nothing says an address is taken: `RequestEmailChange` answers
  the same either way, and only `ConfirmEmail`, reached with a valid token
  from that inbox, can say "already in use".
- **Adding, changing or removing it needs a recent sign-in** (Confirm
  it's you, below), and the old address is told. A stolen session can't quietly
  redirect where reset links go.
- **Only the person and admins see it:** `GetMe` (`MyEmail`) and the admin
  account list. Never `User`, events or member lists.
- **Asking for a link** is refused while email is off or the server has no
  public URL, and is limited to 3 an hour per account (request and resend
  together).
- **Provider sign-up** takes the provider's `email` as confirmed when
  `email_verified` is true and no account holds it. Existing accounts are
  never changed.
- **Deleting an account** frees its address; deactivating keeps it.

**Requiring an address.** `require_email` (off by default, Server admin)
holds every person without a confirmed address until they add one. An
account is held while all of these are true, checked on every request in
`verify` (`internal/auth/sessions.go`, `required_email.go`), so the hold
ends the moment the link is confirmed, with no new sign-in:

1. `require_email` is on;
2. the server can send links: email on and a public URL set, the test
   `RequestEmailChange` makes (turning the setting on from off is refused,
   on the `require_email` field, until both hold; saving it on while it is
   already on is not a change and is never refused; turning email off or
   clearing the public URL later makes it hold nobody);
3. the account is a person and not a server admin (the owner included);
4. `users.email` is empty: a pending address does not count.

`GetCredentialByTokenHash` says whether the holder has an address, so the
settings are read only for a person who is not an admin and has none.
The result is `Identity.Held`:

- **Connect calls.** The interceptor refuses a held caller on every
  procedure that is neither public nor marked `WhileHeld` in
  `internal/app/procedures.go`: `FailedPrecondition`, "Add an email address
  to carry on.", with a `Stoop-Email: required` header, the same shape as
  `Stoop-Confirm`. `WhileHeld` are `GetMe`, `Logout`, `Reauthenticate`,
  `ListIdentities` and `ListSessions` (Confirm it's you reads both),
  `RequestEmailChange`, `ResendEmailConfirmation`, `CancelEmailChange`,
  `AcceptTerms` and `DeleteAccount`; their other rules (a recent sign-in)
  still apply. A procedure added later is refused until marked; a test
  walks the table.
- **`GetMe`** answers `email_required: true`; a client shows its email
  step on that field alone, and asks again to learn the hold is off. The
  web step (`web/src/components/EmailGate`) asks when its tab is come
  back to and, while "Check your email" shows in a visible tab, every
  5 seconds, since the link may be opened on another device. A check
  that fails leaves the step up; only `Unauthenticated` goes to sign in.
- **The socket and file routes** (`VerifyRequest`) refuse a held caller
  with `403` and the same header; a download falls back to what a
  signed-out caller gets (the server and invite icons). An open socket
  whose owner becomes held is closed at its next ping with **4002**
  ([realtime.md](realtime.md#credentials)).
- **Personal tokens** are held with their person: a held person's token
  is refused everything but the WhileHeld calls open to any credential,
  `GetMe`, `Logout`, and `AcceptTerms` when it has the profile grant (the
  rest need `account.security`, which no token carries). Bot tokens are
  never held.
- **`RemoveEmail`** is refused, "This server requires an email address.",
  when removing would leave the caller held.

Accepted:

- someone in a voice room when the switch flips is not put out by the
  server: web and mobile leave the call when the email step appears,
  since it replaces the call's controls, and an app from before the
  email step stays in the room until it leaves;
- push notifications still go to a held account;
- a reminder set before the hold still posts as the held person when it
  comes due (`internal/chat/reminders.go` builds its own identity, with
  no `Held`);
- linking a provider identity over HTTP (`verifySession`) is not refused,
  and does not lift the hold: the provider's address is never copied to
  an existing account;
- the link limit (3 an hour) is unchanged.

**Links.** `email_tokens` stores only the SHA-256 of each token, with its
purpose, address and a 24-hour expiry. The `send_email` job mints the token
when it sends ([email.md](email.md#the-send_email-job)), so the raw token
lives only in the email. `ConfirmEmail` is public: it matches the hash and
the purpose, unused and unexpired, against the account's current pending
address, then marks it used and drops the account's other confirmation links and
its reset links, which went to the old address. Confirming never signs
anyone in: the link only confirms. The credential sweep deletes tokens a
day past expiry or use.

**The page at `/confirm-email`.** Mail systems open links to scan them, so
for most visitors the page confirms on a button press, never on load, and
a scanner confirms nothing. The one exception is a person signed in as the
account the link belongs to: a scanner is never that, so for them the page
confirms on load and goes straight into the app. The server decides who
that is, not the page. On load, once `GetMe` has answered with an account,
the page calls `ConfirmEmail` with `only_if_mine`, and the reply's
`confirmed` says what happened:

| Who calls with `only_if_mine` | What the server does |
|---|---|
| A session of the token's account | Goes on exactly as the plain call does: confirms (`confirmed` true), or refuses a spent or expired link or a taken address as below. |
| Nobody, another account's session, or a credential that is not a session | Nothing. The token is not spent, the pending address stays, and `confirmed` is false. |
| Anyone, with a token the server has never issued | Nothing, and `confirmed` is false: a token nobody holds is nobody's. |

A caller who is not the link's account learns only that, whatever state
the link is in. The procedure is public, so a held account reaches it
like anyone else.

- **Confirmed on load:** the page asks `GetMe` again, then goes to `/` if
  the account was held for an address (the email step has lifted), and
  otherwise to the account page's Security section, where the new
  address shows. There is no end screen.
- **Not confirmed on load, or signed out:** the Confirm button, whose
  press is the plain call. Then "Email address confirmed." with a link:
  Sign in when signed out, Open Stoop when signed in (as another
  account, most likely). The page never goes into the app by itself
  here: that would land the person in a different account from the one
  just confirmed, with nothing to say so.
- Nothing on the page can be pressed until `GetMe` has answered and the
  call on load is over: during that call the button shows disabled as
  "Confirming…" and the links out are hidden, so the link's own account
  never sees a live Confirm flash by and cannot leave mid-call. The call
  on load is made once per page.

**An address another account holds.** `ConfirmEmail` refuses it with
`AlreadyExists`, "This address is already in use by another account.", and
a `Stoop-Email: taken` header. The refusal also drops the account's
pending address and its confirmation links, in a transaction of its own
(the refused one rolled back) and only while that address is still the
one waiting, so `GetMe` then reports nothing pending and every open email
step goes back to its address form the next time it asks. No other refusal
(a spent, expired or unknown link) changes anything, and an `only_if_mine`
call from anyone but the link's account never gets this far. The page reads the
header, never the sentence: Confirm stays disabled, and a signed-in person
is offered Use a different address (`/` while held, which is the email
step; otherwise the account page's Security section, where the address
lives) and Log out; signed out, only Back to sign in.

## Passwords

argon2id, via `alexedwards/argon2id`, with parameters that are
configurable because "sensible defaults" for argon2 memory are hostile to
Pi-class hardware.

`password_hash` is **nullable**: an account created through an identity
provider has no password until its owner sets one, and "has a password" is
a schema fact rather than a sentinel hash that some code path might get
wrong.

### Confirm it's you

**Every change that could keep an account after its session is stolen
needs a recent sign-in**: setting or changing the password, changing or
removing the email address, deleting the account, linking or unlinking a
login provider, and making a personal token. Recent is a session under
30 minutes old (`requireRecentSignIn`, `recentSignIn` in
`internal/auth/reauth.go`); an older one is refused with "sign in again
first". No form asks for the current password: one rule covers accounts
with a password and those without. Only a session counts: a token is
never a sign-in, however new.

**One session counts for longer: the first session of the server's first
account, for ninety minutes** (`firstSessionRecent`). First-run setup
signs the new admin in and then asks for things that take a while to
find, the mail server's details above all; being sent away to confirm
part-way through would lose what they had typed. The first account is
created with `users.first_session_pending` set; the first session made
for it, by a password sign-in or a provider's, takes the mark and gets
`credentials.recent_until` (both in the one `CreateSession` statement, so
two sign-ins at once can't both get it). An account whose first sign-in
comes more than ninety minutes after it was made gives up the mark and
gets nothing: that is not first-run setup. The rule passes while that
time is ahead. Nothing copies it: signing in again, a second browser, and the
session that replaces this one on confirming are all ordinary sessions,
and it ends when the session does. `ListSessions` carries it
(`Session.recent_until`) so the apps' own check agrees
(`web/src/core/recentSignIn.ts`, shared by the web page and the mobile
app).

**Server admin's lasting-access actions need it too**, so a stolen admin
session can't keep a way in: resetting someone's password, changing a
role, handing on ownership, the login providers and the email (SMTP)
set-up (a provider or relay the attacker runs would sign them in as
anyone, or read everyone's reset links), and minting a bot token or a
webhook's signing secret (creating an outgoing hook, pointing one
elsewhere, rotating a secret). Creating a bot is among them:
it is the first step of minting its token, and an old session refused
only at the token would be left with a tokenless bot whose handle is
taken. These are marked `confirmed`
in `internal/app/procedures.go` (`authctx.Rule.Recent`), and the
interceptor refuses an old session before the handler runs. Every such
refusal, from either place, carries a `Stoop-Confirm: required` header;
the web app's client catches it on any call and offers "Confirm it's
you", coming back to the same page (`web/src/api/askToConfirm.ts`).
That is the fallback, for a window that closes part-way through a form.
The web app asks first: a settings tab with any of these on it, in
Profile → Security, in Server admin (Login, Email, Accounts,
Integrations and a bot's page) and in Space settings → Integrations,
opens on a banner while the session is
too old (`web/src/components/ConfirmBanner.tsx`) and greys only the
controls that would start one, so nothing is typed before the refusal.
Resetting your own password from Server admin was already refused: that
is the profile's job.

**Signing in again happens in place, on `/confirm?next=`.** It offers the
password field if the account has one and a button for each provider
linked to it, nothing else: no username to type (the session says whose
account it is; it is shown read-only beside the password, an
`autocomplete="username"` field a password manager reads to know which
password to fill), no explanation of which ways are offered. The password goes to
`Reauthenticate`; a provider round trip starts at
`/auth/oidc/{provider}/start?reauth=1&redirect=…`, and from the desktop
app as a third kind of attempt (Reauth from the desktop app, below).

**Success replaces the session.** A new session is made, which is the
recent sign-in, and the old one is deleted. A thief and the person share
one session (stealing it means copying its token), so marking it
confirmed would confirm the thief's copy too; replacing it ends the copy.
The person's other devices hold sessions of their own and are untouched.
The old session is consumed and the new one made in one transaction,
only if the old one was still there, so two replacements of one session
racing (the person's and a thief's) can't both leave a successor. The
old session's deletion is announced like any revocation once that
commits, and a tab of the same browser whose socket closes for it finds
the new cookie and reconnects
([realtime.md](realtime.md#the-client-side)). Reauth is the only place a
session is replaced: signing out everywhere ends this one too and hands
nothing back.

**What the server enforces:**

- **The same account.** Reauth is bound to the session that started it,
  like a link (`loginState.ReauthUserID` and `SessionID`, re-verified at
  the callback). A provider identity that comes back must already belong
  to that account; anything else is refused, never an account switch and
  never a new account (`finishReauth` is its own branch, not
  `finishSocial`).
- **One refusal for everything.** A wrong password and someone else's
  identity both read "Couldn't confirm it's you. Try again."
  (`errNotConfirmed`, `?error=reauth_failed`): saying which would tell
  someone holding the session what the account's identities are.
- **A fresh login is asked for, not required.** The provider is sent
  `prompt=login` and `max_age=0`, and `auth_time` is not checked. A server
  whose only provider can't force a login, with no email set up, would
  otherwise lock every passwordless account out of its own settings. The
  attacker then needs the person's provider session as well as the Stoop
  one, which a copied token doesn't bring.
- **The password is guarded like the login form's**: `Reauthenticate`
  goes through the same lockout, on the same per-handle budget, and the
  per-address limiter.

### Not leaking which handles exist

Three behaviours cooperate, and all three are needed:

- **Unknown users are verified against a dummy hash.** A login for a handle
  that doesn't exist still pays for an argon2id comparison, so response
  time doesn't distinguish "no such user" from "wrong password". A
  provider-created account with no password takes the same path.
- **The lockout is keyed on the handle as typed**, normalised the way
  registration normalises it, whether or not it names a real account.
  Otherwise the lockout itself would be the oracle the timing defence
  closed.
- **The password-sign-in policy is checked *after* the password.** If
  `password_sign_in` is `admins`, a member's correct password is refused —
  but a wrong password for that same account is refused first, with the
  same message, so the refusal never reveals the account's role.

### Lockout

`loginGuard` is per-process, in an `internal/kv` store: five consecutive
failures lock a handle for 30 seconds, doubling per further failure to a 15-minute
maximum, cleared by a success.

It exists because the per-IP rate limiter cannot see a distributed attack.
A botnet with a thousand addresses gets a thousand IP budgets against one
password; the per-handle guard is what makes that not work. The state is
bounded — idle entries pruned after an hour, at most 50,000 keys — because
an unbounded map keyed on attacker-supplied strings is itself a
vulnerability.

## Sessions

**Opaque 32-byte random tokens.** The database stores only `SHA-256(token)`.
A database dump therefore does not contain live credentials, and revocation
is a `DELETE` — instant, no key rotation, no "the JWT is still valid for
another nine minutes".

No JWTs anywhere in the session path. Statelessness buys nothing here: this
is a single process that already has a database open.

Delivery is both:

- An `HttpOnly`, `SameSite=Lax` cookie (`stoop_session`, lasting as long
  as the session, renewed for an app's) — which is what browsers use, and what the WebSocket upgrade carries.
- The token in the `Login` response body, for bearer clients.
  `TokenFromHeader` prefers `Authorization: Bearer …` and falls back to the
  cookie, so both work everywhere without a second code path.

**The `Secure` flag is decided per request**, not per deployment
(`authctx.SecureTransport`, set by the `secureTransport` middleware). It is
set when the request arrived over TLS — the Tailscale listener does — or
carried `X-Forwarded-Proto: https` from a peer in the trusted-proxy set, or
always when `STOOP_SECURE_COOKIES` is on. This matters because a plain
listener and a TLS listener can coexist in the same process, so "is this
connection secure?" genuinely varies per request.

**A session is one kind of credential.** It is a row in `credentials`, the
table personal tokens and bot tokens share (see
[Personal tokens](#personal-tokens)), and only a person can
hold one: the insert refuses a bot.

**A browser's session lasts a fixed time from sign-in**:
`session_lifetime_days` (1-365), else `STOOP_SESSION_LIFETIME_DAYS`, else
30. It is read when the session is made, through auth's `SessionPolicy`
port, so changing it applies to sign-ins from then on and never extends
or cuts short one that exists. Use doesn't extend it.

**An app's session lasts 90 days from its last use**, so an app in use
never signs out. A sign-in whose User-Agent names the desktop app
(`Stoop-Desktop/`, which the shell appends, [desktop.md](desktop.md#the-user-agent))
or the mobile app (`Stoop-Mobile/`) makes a session marked
`credentials.extends_on_use`, expiring `appSessionLifetime` (90 days, a
constant, not the admin's setting) from then. The mark is chosen at
sign-in and never changes; a session made before it existed keeps its
fixed expiry until the app signs in again. Each recorded use (at most
once a minute, `TouchCredential`) moves a marked session's expiry to 90
days from then, on the same row with the same token: nothing is minted or
rotated. The User-Agent is self-declared and nothing checks it; claiming
an app only keeps your own session longer. Use never makes a session a
recent sign-in: `created_at` and `recent_until` don't move, so Confirm
it's you asks an app's old session like any other. Confirming from an app
makes another app session.

The desktop app holds its session in the cookie, which would still lapse
90 days after sign-in however much it is used. So the interceptor sends
the same token again in `stoop_session` with a fresh 90-day `Max-Age`, at
most once a day per session (`internal/auth/cookie_renewal.go`), on a
Connect call that carried a marked session in the cookie. It is only the
interceptor because every app makes Connect calls, whatever request
happened to record the use: an app left open for months, whose socket
reconnects and then re-reads, records most uses on the socket upgrade,
which can't set a cookie (nor can a file route). A response that
sets the cookie itself (signing in or out, confirming) is left alone. A
bearer client keeps its own token and a browser's session never extends,
so neither is sent one.

**A person manages their own.** `ListSessions` shows each session's
sign-in time, last use (recorded at most once a minute, like a token's),
expiry and the User-Agent it signed in with (`credentials.user_agent`,
kept to 512 bytes). `SignOutEverywhere` ends every session, the calling
one included, and every personal token, in one transaction: a copy of
this session, or a token made from a stolen one, would otherwise outlast
the rest. The person signs in again, which is a real sign-in. A token
being made holds its session against deletion and is written only while
that session exists, so none can be slipped in past it. `Logout` ends
just this one. Both need `account.security`,
so only a session can call them, and each revocation is announced so the
gateway closes that session's sockets.

## Personal tokens

A person can make a token for a script from **Profile → Security**. It
acts as them with only the permissions they tick, in every space they are
in, and expires after 30, 90 or 365 days, or never.

- **It is shown once.** The token is `stp_pat_` and 32 random bytes; Stoop
  stores its SHA-256 and its last four characters (`credentials.hint`),
  never the token.
- **It is a bearer token only.** `Authorization: Bearer` on Connect calls
  and file downloads, never a cookie. It does not open `/ws`: only a
  session does ([realtime.md](realtime.md#credentials)). A download needs
  `messages.read` in the file's space, or `dms.read` for a direct
  message's attachment.
- **No token can make, list or revoke tokens**, change a password or link
  a provider: those need `account.security`, which only a session carries.
  Making one also needs a recent sign-in (Confirm it's you), and signing
  out everywhere revokes them all.
- **It can't join voice.** Who is in a call is reported over `/ws`, which
  a token can't open; a voice client belongs on a bot token.
- **There is no space limit.** "This token can do what you can, wherever
  you are" is the whole story. Only a bot's tokens are bounded, each to
  its one space.
- **Some grants need company.** Reading activity is refused without
  reading messages and direct messages beside it, since every activity
  item is a preview of a message from one or the other.
- **Leaving a space and reading need a session.** A token with
  `preferences.manage` mutes and blocks; leaving is a decision, and the
  app is where it is made. Reading is the app's too: no token moves a
  read marker or marks activity read, and a token's post leaves its
  person's markers where they were, so what it posts is unread for them
  ([messaging.md](messaging.md#reads-and-unreads)). `activity.read` lets
  a token list Activity, not clear it.
- **The server setting `personal_tokens`** (`everyone`, `admins`, `off`)
  is checked every time a token is used, not only when one is made. Turning
  it down stops existing tokens; they stay listed as blocked and work again
  when it goes back up.
- **Changing your password** offers to revoke your tokens too, ticked by
  default. An admin password reset and deactivation revoke them always.
- **Last used** is recorded at most once a minute per token.
- **Expired tokens stay listed** so a broken script has an explanation,
  and the credential sweep deletes them 30 days after expiry (expired
  sessions go at once).
- An instance admin sees and revokes anyone's tokens from **Server admin →
  Accounts**; never the token itself.

## Bots and their credentials

A bot is an account of kind `bot`: a member of the spaces it is put in,
always with the space role `bot`
([permissions.md](permissions.md#the-bot-role)), with no password and
never a session. It acts through the tokens an instance admin mints for
it ([integrations.md](integrations.md#bots)):

- **A bot token** (`stp_bot_`, kind `bot_token`) is a bearer token
  bound to one space, with one row in `credential_bounds` naming it, and
  works there and nowhere else, like a personal token without an expiry.
  It is minted for a space the bot is a member of, and carries only
  actions on a space (`authctx.Action.GrantableTo`): never one on the
  server or on an account, never transferring or deleting the space, and
  never invites (`invites.create`, `invites.manage`): a bot brings nobody
  into a space. It may carry the two actions asked of bots alone,
  `messages.post_announcements` and `messages.report`
  ([permissions.md](permissions.md#actions-asked-of-bots-alone)); a
  personal token carries neither.
  Each one is checked against what the admin minting it holds in that
  space, and one they lack is refused by name. A bot may hold several
  for one space. Adding the bot to another space extends none of them.
  The token's bound names the membership it was minted under (the bot
  and when it joined), as a foreign key onto that `space_members` row,
  `MATCH FULL` so a space bound can't be stored without one, and the
  verifier counts a space bound only when it names the holder's own
  membership.
  When the bot leaves a space (removed from Integrations, kicked or
  banned), the row goes and takes the bound with it in the same
  transaction, so the token authenticates nothing from that moment; a
  mint checked against a membership that has since ended fails its
  insert, even if the bot has been added back. The dead credentials are
  then deleted: right after the removal commits, when the bot is added
  to a space, and by the integrations sweep. Each of those deletes only tokens
  left with no bound, never one bound to a membership the bot holds,
  however late it runs. A bot token not bound to
  exactly one space (a removed bot's, a deleted space's, or one an older
  binary made) authenticates nothing. Revoking a token puts the bot out
  of voice in its space. It is refused on `/ws`.

It is stored as SHA-256 with a four-character hint, shown once, and
verified by the same code as a session. Deactivating the bot revokes
everything and is permanent. Besides `DeactivateBot`, only its creator
being deleted or demoted deactivates a bot
([A bot's creator](#a-bots-creator)): a bot left with no
credential stays active and idle until it is given another. A bot is
never an instance admin: `users_bot_never_admin` refuses the row, and the
promote paths refuse before it. Break-glass sign-in and the last-admin
guard therefore only ever see people.

**A bot is seen as a bot.** Every wire shape that names an account
carries `stoop.access.v1.IdentityKind` (`User`, `PublicProfile`,
`chat.Member`, `chat.MessageAuthor`, `instance.InstanceUser`), so the
roster, the author line, the card and the admin page can mark one, and an
outgoing webhook's receiver can tell a bot wrote the message. Readers treat
`UNSPECIFIED` as a person. What only makes sense for a person is refused
for a bot, with the reason in words: `Login` (a bot with a password hash
takes the unknown-handle path, so the answer and its timing match one),
`ResetUserPassword` and `SetUsernameFrozen`. A bot token never carries
`profile.manage` or `account.security` (`GrantableTo`), so the request
gate refuses it everything of a person's own account (`UpdateProfile`,
`UploadAvatar`, do not disturb, the time zone, the terms, the email
address, deleting the account) before the handler runs. A
bot's name, face and bio are an instance admin's to set, from
Integrations.

### A bot's creator

Every bot records the server admin who created it, in
`users.created_by`, which the schema requires of a bot
(`users_bot_has_creator`). `auth.CreateBot` takes the creator from its
caller (`IntegrationService.CreateBot` passes the caller; nothing else
makes a bot). The
insert finds no row unless the creator is
an active server admin, and runs under the admin roster lock, so a bot
cannot be made by someone a demotion has just passed. A creator is never
lost: deleting an account keeps its row, and the foreign key refuses to
delete a row a bot names.

A bot runs only while its creator is an active server admin:

| What happens to the creator | What happens to their bots |
| --- | --- |
| Deletes their account | Deactivated, for good |
| Loses the server admin role | Deactivated, for good. Making the person an admin again brings nothing back. |
| Deactivated by an admin | Stopped: nothing is revoked, and the bots resume when the creator is reactivated |

**Deactivated for good.** `DeleteAccount` and a demotion
(`SetAccountRole`, behind `InstanceService.SetUserRole` and
`stoop admin demote`) deactivate every bot the person created and delete
those bots' credentials (`retireBotsOf`) inside the transaction that
changes the person, under the roster lock, so there is no moment where
the person is gone and a bot of theirs still works, and a failure of
either write undoes both. After the commit the revoked credentials are
announced and the bots are put out of voice (best-effort, as for a
person). A demotion revokes nothing of the person's own. A deletion
still revokes the person's own credentials after the transaction, as
before: from the commit on their account is deactivated, which
verification refuses whatever rows remain. The command line has no
bus and no voice port, so a demotion there announces nothing and leaves
a bot that is in a call to the call's own end; its credentials are gone
all the same.

**Deactivating a bot is permanent**, whoever does it: an admin from
Integrations (`DeactivateBot`), or the two rows above.
`SetAccountActive` refuses to reactivate a deactivated bot
("a deactivated bot can't be reactivated"), whatever its creator's
standing; people are reactivated as before, and reactivating a bot that
is not deactivated (active, or stopped) succeeds and writes nothing, so
it cannot undo a deactivation that lands while it runs: the write that
reactivates (`ReactivatePerson`) matches people only. A bot that must come back
is created again: the old handle stays taken and its messages stay
under it. The reversible way to pause a bot is to revoke its tokens.

**Stopped.** Deactivating the creator writes nothing to their bots. An
account *runs* when it is not deactivated (deletion deactivates too)
and, for a bot, neither is its creator: the view `running_accounts` is
the one definition, and everything a bot acts through reads it.

- **Credentials.** `GetCredentialByTokenHash`, the lookup behind every
  bearer token, joins the view, so a stopped bot's tokens are refused
  exactly as a deactivated account's are. Every place a credential is
  verified (the Connect interceptor, the file handlers, `/metrics`, the
  WebSocket upgrade, which refuses a bot token anyway) goes through
  this one lookup, so none needs a check of its own.
- **Other modules** read it through `GetUsersByIDs`, which returns
  whether each account runs; auth reports a bot that is not deactivated
  and does not run as *stopped* (`Bot.Stopped`, and
  `AccountSummary.Stopped`, which `stoop admin list` shows as `stopped`).
  The outgoing fan-out skips a mention trigger whose bot does not run,
  a delivery already queued for one is ended unsent, and it cannot be
  redelivered ([integrations.md](integrations.md#outgoing)), and reminder delivery
  drops a reminder whose bot is stopped
  ([messaging.md](messaging.md#reminders)): neither path is a request
  the credential check sees. A bot's reminder, and a bot's event start
  line, are also checked against the bot token recorded on them, as it
  reads when due.
- **Voice.** Deactivating a person puts the bots they created out of
  voice with them (`evictWithBots`). Reactivating puts nobody back.

Reactivating the creator resumes their stopped bots, with every
credential they held. Nothing resumes a deactivated bot.

Handing the server on (`TransferOwnership`) leaves the previous owner an
admin, so their bots are unaffected.

`IntegrationService` returns the creator of a bot (`Bot.creator`), of a
token (`BotToken.creator`, who minted it) and of each webhook
(`OutgoingWebhook.creator`) as a
`chat.v1.MessageAuthor`, and `Bot.stopped` beside `Bot.deactivated_at`
tells active, stopped and deactivated apart.

Migration 00093 gave every existing bot, deactivated ones included, a
creator: the server's owner; with no owner, the longest-standing active
admin; with no active admin, the longest-standing admin of any state,
and those bots were deactivated and their credentials revoked. A server
with bots and no admin at all is refused the upgrade until
`stoop admin promote` names one with the previous version.

## Enforcement

One Connect interceptor, built by `auth.NewInterceptor`, validates the
token and deposits an `authctx.Identity{UserID, SessionID, Role, Kind, Credential, Held}`
into the request context. Every other module reads identity from the
context and therefore never imports auth — `internal/authctx` is a small
package that imports nothing outside the standard library and may be
imported by everything, playing the role a shared proto would play between
separate services.

**Every procedure has an access rule** in `internal/app/procedures.go`:
public, any caller, or the actions a credential must cover to call it. The
interceptor checks the credential against that rule before the handler
runs; whether the *identity* holds the action stays with the module that
owns the data (see [permissions.md](permissions.md)). A test walks every
service Stoop declares and fails on a procedure with no rule. A session
covers every action; a token is refused here when its grants don't cover
the rule. A caller held for want of an email address is refused on every
rule not marked `WhileHeld` ([Email address](#email-address)).

**Public procedures** are `Register`, `Login`, `GetInstanceStatus` (the
setup and login screens need it before anyone has an account) and
`LookupInvite` (an invited stranger has to see what they were invited to).

A public procedure still gets an identity **when a valid session is
present**. That is not a loophole; it is load-bearing. It is how an admin
creates an account under a `closed` registration policy: the same
`Register` procedure, behaving differently because it can see who is
calling.

A public procedure answers with the *public face* of a thing only.
`LookupInvite` returns a space's name, icon, description and size — never
its welcome text, which is for people who joined.

The WebSocket upgrade and the file download handler both authenticate
through the same `VerifyRequest` path rather than through the interceptor,
because neither is a Connect call. There is one implementation of "is this
a valid credential".

## Provider sign-in (OIDC)

Generic OIDC, via `go-oidc` and `golang.org/x/oauth2`. Two browser routes,
not RPCs:

```
GET /auth/oidc/{provider}/start   → 302 to the issuer
GET /auth/callback/{provider}     → verifies, then the usual session cookie
```

The flow is authorization-code with **PKCE and a nonce**. The provider is
consulted at sign-in and never again: **no provider tokens are persisted**,
and they do not outlive the `exchange` call. What persists is the mapping
`(provider, subject) → user` in `user_identities`, plus the email claim for
display.

**Round-trip state rides in one short-lived cookie.** `stoop_login` is an
HMAC-signed, `SameSite=Lax`, 10-minute cookie carrying the state parameter,
the nonce, the PKCE verifier, and the intent: an invite code, a link
target, a post-login redirect. The signing key is per process, so a restart
mid-login means "sign-in expired" rather than a confusing failure.

That cookie is doing two jobs, and the second is the important one: **it is
the browser binding that defeats login-CSRF.** A `state` parameter that
isn't tied to the browser that started the flow proves nothing. Because the
state lives in a cookie only that browser has, an attacker cannot complete
a sign-in into someone else's session.

**Account linking** has the same shape and two extra checks. Starting a
link requires a recent sign-in (Confirm it's you: a linked identity is a
way back in that outlives the session, so a stolen one must not be able
to add it); an older session is sent to `/profile?error=sign_in_again`. The callback re-verifies *the same
session id*, so a `stoop_login` cookie planted on someone else's browser
cannot attach an attacker's provider identity to their account.

**Usernames from providers** are derived from a claim, marked
`username_pending`, and the owner may rename once — after which they are
like everyone else's. Because the durable identity is `users.id` and
identities link by subject, a rename breaks nothing.

**Provider configuration is instance-owned**, not auth-owned: the
`login_providers` setting with `STOOP_OIDC_*` as an environment fallback,
reaching auth through the consumer-owned `auth.ProviderSource` port. The
registration policy and invites apply to a provider sign-up through exactly
the same ports as `Register` does, so there is no second policy path to
keep in sync.

**The redirect URI is always built from the effective public URL, never the
request `Host`.** A redirect URI derived from an attacker-controlled header
is a classic open-redirect into an OAuth flow.

The callback routes share the Login/Register rate-limit bucket.

### Sign-in from the desktop app

Identity providers refuse to sign anyone in inside an embedded view, so in
the desktop shell the provider leg leaves for the system browser and the
outcome comes back through a `stoop://auth` deep link. Password sign-in is
untouched, and so is every browser.

```
POST /auth/desktop/start                      → { "attempt": ID }
GET  /auth/oidc/{provider}/start?attempt=ID   in the system browser
GET  /auth/callback/{provider}                → the hand-off page
POST /auth/desktop/complete                   → the session cookie, and a token
```

1. The page keeps a verifier in `sessionStorage` and posts its challenge;
   the server holds the attempt for five minutes.
2. `window.open` sends the start URL to the system browser, which the
   shell does for any new window. The OIDC round trip and its
   `stoop_login` cookie happen there, unchanged.
3. With an attempt in the state cookie, the callback mints a single-use
   60-second code, sets **no session cookie in the browser**, and redirects
   to `/auth/desktop/return?code=`, a client route that fires
   `stoop://auth?server=<origin>&code=<code>` and offers the same link as a
   button. The scheme is fired from that page, never redirected to: a 302
   to a custom scheme is handled inconsistently and leaves an empty tab
   behind. The page builds the link from its own origin, which is the
   public URL by construction — the provider round trip lands there,
   because the redirect URI is built from it.

   That page is also the way out. **Nobody is left on a tab whose only
   option is to close it:** a failure offers `/login?error=`, where the
   browser flow would have put them, and a success offers to sign in to
   this browser as well — a fresh round trip on the provider that just
   ran, which is why its id rides along on the return URL. The code itself
   cannot be redeemed here: it is bound to the verifier in the app's
   window.
4. The shell loads `/auth/desktop/complete?code=` in the view that started
   the attempt, so the verifier is still in reach. The server checks it
   against the challenge, mints the session and sets the cookie there, and
   answers with **where to land** — the target `finishSocial` chose, which
   is the one the browser flow obeys: the welcome for a registration, the
   space for a redeemed invite, the redirect for a returning identity. The
   app does not decide this for itself, or the two flows would drift: a
   first sign-in through the setup page would send someone back to `/setup`,
   which is finished the moment the account it made exists, and on to the
   login form they had just come through.

**Two PKCE pairs, and they never meet.** `loginState.Verifier` is the
server↔provider exchange. The attempt's verifier is the shell↔server one:
it is what keeps someone else's code from signing this app in.

**The link names the server by its public URL**, and the shell matches
that against the origin the person typed when they added the server,
exactly. A server added by LAN address or tailnet name while `public_url`
is the public hostname hands back to a server the shell has never heard
of, and the app does nothing at all.

**A failure goes back to the app too.** The browser is not where the
person is, and leaving them on a login form there invites them to sign in
in the wrong place. So once an attempt is bound, a refusal — an invite
required, a closed server, a deactivated account, a provider error — goes
to that same return page as `?error=`, which fires
`stoop://open?server=<origin>&path=/login?error=<code>`; the app's own
login card carries the message, and the browser tab says what happened
with no form to sign into by mistake. The attempt is spent on the way out.

One failure cannot travel: one that happens before the state cookie is
read, since that cookie is where the attempt is recorded. It falls back to
`/login?error=` in the browser.

A page served from a plain-HTTP origin has no `crypto.subtle`, and sends
the verifier itself as the challenge (`"attemptMethod": "plain"`); the
server compares whichever way the attempt was started.

#### Sign-in from the phone app

The phone app (`mobile/`) signs in through the same hand-off, with no
server change. It makes the verifier with `expo-crypto`, posts the
challenge to `/auth/desktop/start`, and opens the start URL in the
platform's browser auth session (`expo-web-browser`), which catches the
`stoop://auth` or `stoop://open` link the return page fires and hands it
back to the app rather than to the router. `/auth/desktop/complete`
answers with the token, which the app keeps in the keychain as its bearer
credential. Its `target` is not used yet. The server named in the link
must be the origin the person added, as in the shell.

The app names itself on its API and sign-in requests, everything that
goes through `fetchWithoutCookies` (`mobile/src/api/fetch.ts`), these
routes and `Login` among them, with the User-Agent
`Stoop-Mobile/<version> (ios|android)` (`mobile/src/api/userAgent.ts`),
as the shell sends `Stoop-Desktop/<version>`. Those are where a session
is made. File uploads and downloads, image loads and the realtime socket
do not carry it.

Password sign-in on the phone is `Login`, whose response carries the
token for bearer clients; a new account is `Register` and then `Login`,
since `Register` signs no one in: it returns neither a token nor a
cookie.

Signing in to a server already saved replaces its session, whichever
account it is. Once the new token is kept, the app sends `Logout` with the
old one, which ends that session alone and is refused, unnoticed, if it
has already ended. There is no check first that the account differs: a
second sign-in as the same account has no use for the old session either.

The app makes every request without cookies (`mobile/src/api/fetch.ts`).
These routes and `Login` also set the browser session cookie, and React
Native keeps cookies by default: kept, it would be a second copy of the
session in the app's cookie store, outside the keychain and carried to
another phone by a backup, and still live after a sign-out that couldn't
reach the server.

#### Linking from the desktop app

An attempt is a **sign-in**, a **link** or a **reauth** (below), never
more than one, and the start URL has to agree with it: a sign-in attempt
with `link=1`, or a link attempt without it, is refused. The two differ in where the account comes from and where the
work happens.

```
POST /auth/desktop/start   {"link": true}          → { "attempt": ID }
GET  /auth/oidc/{p}/start?link=1&attempt=ID        in the system browser
GET  /auth/callback/{p}                            → the hand-off page
POST /auth/desktop/complete                        → { "linked": "PROVIDER" }
```

1. **The start request is the authenticated one.** The app's `fetch` is
   same-origin from a signed-in view, so it carries the session cookie: the
   server verifies it and records the user id and session id on the
   attempt. The system browser never has a session of its own, which is
   exactly why the intent cannot be read from the browser leg.
2. **The callback links nothing.** `linkIdentity` re-verifies the session
   that started the link, and the request reaching the callback came from
   the system browser. So the callback mints a code carrying the provider's
   claims, mints no session, and hands back as a sign-in does.
3. **`/auth/desktop/complete` does the linking**, in the app's view, where
   that session is on the request. It checks the session against the one
   the attempt recorded, checks the code against the attempt's verifier,
   and asks the person before it attaches anything (below). It answers
   `{"linked": …}` and no token: a link keeps the session it already has.

A link's failures belong on `/profile?error=`, not `/login?error=`, so the
hand-back carries `link=1` and the return page builds
`stoop://open?path=/profile?error=<code>`. The return page has its own
wording for a link, and offers no "carry on in this browser": a link
belongs to the app's session, which that browser does not have.

#### Reauth from the desktop app

Confirming it's you with a provider is a link's shape with a different
ending. `/auth/desktop/start {"reauth": true}` records the session that
opened it; the start URL carries `reauth=1`; the callback mints a code
carrying the provider's claims and confirms nothing, since the system
browser has no session; and `/auth/desktop/complete`, in the app's view,
checks the session against the attempt's, checks that the identity is
this account's, replaces the session (a new cookie, and the token in
`{"token": …, "reauthed": "PROVIDER"}`) and spends the code. Failures
carry `reauth=1` back, and land on `/confirm?error=`.

The phone app has no Confirm it's you screen. Two changes it offers
need a recent sign-in, and both offer Sign in again instead
(`mobile/README.md` → Screens and routes): the new sign-in replaces the
session. Adding an address at its email step offers it when the server
refuses for want of one. Delete account asks first, reading the
current session from `ListSessions` with web's rule
(`core/recentSignIn.ts`, `mobile/src/hooks/useRecentSignIn.ts`), and
offers it in the Delete button's place while the sign-in is too old;
the server's refusal after a press says the same, and the new sign-in
comes back to Delete account.

#### What a stolen attempt id can do

**The attempt's verifier does not prove whose identity came back.** It
proves only that this is the window that started the attempt. The attempt
id, meanwhile, travels to the system browser in a URL, so it lands in that
browser's address bar and history — an extension or a shared machine can
read it.

That gap is a real chain, and it is worth naming rather than implying the
verifier closes it:

1. Read the attempt id out of the system browser.
2. Run the round trip on it with *your own* provider account. The code the
   callback mints is bound to the victim's challenge, because it is the
   victim's attempt.
3. Get that `stoop://auth?…&code=…` opened on the victim's machine within
   the code's 60 seconds.
4. Their app redeems it with their verifier and their session — and
   attaches your identity to their account.

For a link that is a silent account takeover; for a sign-in the same
residual only produces a login-CSRF, which is obvious the moment the wrong
account appears. Two things narrow it, and neither is optional:

**One start per attempt.** `oidcStart` *claims* the attempt rather than
checking it is live, so a second start on the same id is refused. The id is
only ever visible *because* the victim's own browser carried it, which is
after the claim — so reading it afterwards finds it spent, and only a live
race is left. This covers sign-in and linking alike. The cost is small and
real: a browser that reloads or re-navigates the start URL has to begin
again from the app.

**A link is confirmed by a person.** `/auth/desktop/complete` for a link
code is two calls, both needing the verifier and the session — so neither
is a bearer-readable endpoint. The first names the provider and the email
and attaches nothing, leaving the code live inside its TTL; the app asks
"Connect ada@example.com to your account?"; the second consumes the code
and links. An injected identity now has to get past someone reading an
address they do not recognise. Sign-in gets no such prompt: a wrong account
there is visible immediately, and the friction is not worth it.

### Turning passwords off

`password_sign_in` is an instance setting with three values: `everyone`,
`admins`, `off`. It reaches auth through the `auth.PasswordPolicy` port.

- Checked **after** the password, as described above.
- **Instance admins are always honoured** — this is the break-glass. If the
  identity provider is down, the operator can still get in.
- `Register` follows it, except for bootstrap and admin-created accounts.
- It cannot drop below `everyone` when no provider is configured, which
  would lock everyone out of a working server.
- `stoop admin password-login <everyone|admins|off>` writes it from the
  command line, without the guard, for when the admin page is what you
  can't reach.

## Abuse controls on the anonymous surface

`internal/ratelimit` is token buckets in a per-process `internal/kv`
store. That is a deliberate ceiling: a limiter that required a second
service would never be turned on by the audience this project serves, and an unprotected server is worse
than an imperfectly protected one. A Cloudflare WAF rule in front is a
welcome second layer and never a substitute.

| Surface | Knob | Response |
| ------- | ---- | -------- |
| `Login`, `Register`, `LookupInvite`, `RequestPasswordReset` | `STOOP_AUTH_RATE_LIMIT` (per IP per minute) | `ResourceExhausted` + `Retry-After` |
| `/auth/…` OIDC routes | Same bucket | Redirect to an error |
| `/livekit` signaling | `STOOP_SIGNALING_RATE_LIMIT` | `429` |

The signaling proxy needs its own limit because it is the one plain handler
with no session check — LiveKit validates the room token, so the proxy
can't — which without a limit would make it an open relay.

Each limiter's store is bounded (100,000 keys); when full, the bucket
nearest to refilling makes way for the new key. A bucket expires once it
would have refilled completely.

**Client IP** is the TCP peer, *or* the first `X-Forwarded-For` hop when
the peer is a trusted proxy. Never otherwise: anyone who can reach the port
directly could pick their own key, and a fresh bucket per made-up address
is no limit at all.

**Trusted proxies** (`internal/trustedproxy`) are named addresses or CIDR
ranges, saved like any other reachability setting but deliberately
independent of the way in — an internal proxy can sit in front of a tunnel,
a tailnet, or nothing. Three places ask "may this peer's forwarded headers
be believed?": the rate-limit interceptor, the signaling middleware, and
`secureTransport`. All three call `instance.Service.TrustsPeer`, which
reads an `atomic.Pointer` cache refreshed at startup and on every save — so
a change applies to the next request, with no restart and no database read
on the hot path. When no addresses are saved, the fallback is
`STOOP_TRUSTED_PROXIES`.

Independently, every Connect handler caps request bodies at 4 MiB
(`WithReadMaxBytes`); the largest legitimate Connect payload is a 2 MB
avatar.

## CSRF posture

- Connect calls are **POST-only** with a required content type, so they are
  not simple form submissions.
- Session cookies are `SameSite=Lax`.
- The OIDC state cookie is the browser binding for the login flow.
- WebSocket origins are checked against the request host,
  `STOOP_PUBLIC_URL`'s host, and `STOOP_ALLOWED_WS_ORIGINS`.
- The CSP sets `form-action 'self'` and `frame-ancestors 'none'`; see
  [runtime.md](runtime.md).

## Recovery

**By email.** `RequestPasswordReset` takes an address and, for any
well-formed one, queues one `password_reset` job carrying it (trimmed,
lowercased) and returns. It is refused only while email is off or there is
no public URL, which says nothing about accounts. The reply and the work
are the same whatever the address; the job decides. It sends only when the
address is the confirmed one of an active person (not a bot), within 3
reset emails an hour for that account, and `password_sign_in` lets the
account use a password: `everyone`, or `admins` for an instance admin;
`off` gives nobody a link, admins included. Otherwise it ends without
sending.

- The link (`/reset-password?token=…`) is an `email_tokens` row with
  purpose `reset_password`, minted when the job sends, expiring in an
  hour. Sending it retires the account's older reset links, never its
  confirmation links.
- It is live while unused, unexpired, the account active, its address
  still the account's confirmed one, and `password_sign_in` still lets the
  account's current role use a password. `GetPasswordReset` returns the
  username without using it; every dead link gets the same message.
- `CompletePasswordReset` locks the account, then the link, re-checks all
  of that, sets the hash (a provider-only account gets its first
  password), uses the link and drops the account's other reset links,
  signs out every session (personal tokens only when asked), clears the
  handle's lockout, and queues a `password_changed` notice. It doesn't
  sign in.
- A password change, an admin's reset, a newly confirmed address and a
  removed address each delete the account's reset links.

**By an admin.**

- An instance admin can reset any account's password from the admin page,
  except the owner's; the temporary password is shown once.
- `stoop admin` talks to `STOOP_DATABASE_URL` directly, with the server
  still running: `list`, `promote`, `demote`, `reset-password`,
  `transfer-owner`, `password-login`. This is the path back in when the admin page itself is
  what you have locked yourself out of.

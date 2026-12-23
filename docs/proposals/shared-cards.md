# Let people invent tools and games in Stoop

The [working web prototype](../self-hosting/creations.md) now has a shared
desktop with its own layout, home screen and activities. It also supports
the original channel posts. Both use QuickJS in WebAssembly. The design
below explores further possibilities, including additional controls,
players and review options.

Draft for discussion. The card is where a creation appears in chat.
A small program defines what it can do. The test for this design is
whether a group can invent something we have never seen, play it and
change it without a Stoop release.

## What someone makes

Maya opens **+ → Make something** in a channel. She asks for a game.

> Give us a little night sky. We take turns placing stars. When three
> different people make a straight line, the person in the middle gets
> to name the constellation.

Stoop opens a private working copy. Maya can play as three sample
people, switch perspectives, try an illegal move and change anything
that feels off. The preview shows assumptions such as board size and
whether diagonals count. She publishes the game with a short caption.
The test players and moves disappear.

Two stars in, Leo uses **Change this**. “Diagonals should count too.”
His preview shows the same two stars and the result of one hypothetical
move. Everyone keeps playing the original while he edits. If the change
is compatible, he can apply it to the current board. If someone moved
in the meantime, Stoop checks the new version against the latest board
before offering to publish again.

Another group asks for rides to a picnic. “Give each family the first
available car they fit in. Never split a household.” The same authoring
flow produces a sign-up form, a seating algorithm and an assignment table.
Stoop's server and clients have no concept of a constellation or a car.

## The boundary worth building once

| Stoop provides | Each generated program supplies |
| --- | --- |
| An authenticated actor, channel access and an isolated store | Its own data structure, starting state and action names |
| An ordered stream of actions and durable versions | Legal moves, calculations, transitions and outcomes |
| A renderer for layout, text, inputs, tables, grids and drawing | What each person sees, where things go and how input maps to actions |
| A private preview, publish, history, disable, report and copy | Example scenarios, instructions and a proposed upgrade when needed |

Use a stable interface. The authoring model writes the implementation.

```text
init()                       → initial JSON state
act(state, actor, action)    → next JSON state or a refusal
view(state, viewer)          → a tree of controls and drawing instructions
migrate(oldVersion, state)   → compatible new state, only when needed
```

A button can emit a program-defined action like `place` with a cell
index. Stoop supplies the actor and calls the program. The caller cannot
choose who they are or send a replacement board. A game can invent its
own coordinate system, scoring formula, rules for sharing a turn or
winning condition. A tool can compute an allocation nobody at Stoop
anticipated.

The renderer is the creative limit for appearance. Include a bounded
2D drawing surface with paths, shapes, labels and hit regions early so
creations can look like a sky, a family tree or a hand-drawn map.
Ordinary controls keep forms usable with a keyboard and screen reader.
Require an accessible interaction for each drawing action. Keep raw
HTML, scripts, remote assets and Stoop's app controls outside this tree.
A later client runtime could support local animation and fast input.
Fast physics games need a different synchronization design.

## How a description becomes a working creation

1. The [composer](../../web/src/core/commands.ts) opens a private draft.
   Send an operator-configured model the request, a versioned description
   of the interface, examples and, when editing, the current source.
   Show the provider and exactly what will be sent. Keep member details,
   play data and chat history out. Let the author explicitly include
   selected context where permitted.
2. Ask for a program, its description, requested permissions and playable
   examples. Compile and run in isolation. Check output types, limits,
   legal and illegal actions, multiple viewers and replay. Add independent
   checks beyond the model's own tests. Feed sanitized failures back for
   a limited number of repairs. Keep a failed draft private.
3. Render with the same engine used in chat. Let the member try it as
   different players and refine it by talking. When a feature is
   unavailable, explain the missing capability. A request to text drivers
   needs a messaging integration. Assigning seats already works with
   the basic program interface.
4. Publish an immutable version only on a human action. Run the saved
   program on every move. No model call, API bill or provider availability
   is required to keep playing. Creation can use a hosted or local model.
   An installation without either can still run and copy creations.

## Where this fits in today's Stoop

[Poll votes](../../internal/chat/poll_votes.go) and
[event responses](../../internal/chat/scheduled_event_responses.go)
already change a shared object without generating a new unread message.
Both are [system messages](../../internal/chat/system_messages.go),
which refuse ordinary replies, reactions and threads. Attach a small
reference to an ordinary top-level post so the conversation can continue
around it. Keep the caption under the author's control.

| Area | Proposed change |
| --- | --- |
| Protocol | Add one optional `CardRef` to [Message](../../proto/stoop/chat/v1/message.proto). Carry an ID and version, never executable source or private state. Add generic create, read view, act, preview revision and publish calls alongside [ChatService](../../proto/stoop/chat/v1/chat.proto). |
| Persistence | Postgres stores immutable program versions, one live instance per attachment, a state revision and bounded action receipts. Store program version separately from state revision. A reaction changes neither. |
| Clients | [MessageRow](../../web/src/routes/Channel/MessageRow.tsx) shows the caption and a compact view. Expand in the [side panel](../../web/src/components/SidePanel/registry.ts). Older clients retain the caption. Reuse the view format on [mobile](../../mobile/README.md). |
| Realtime | Use the existing socket to tell authorized viewers that a card revision changed. Fetch the viewer's current view on open, reconnect and missed revisions. Keep high-frequency play off the message log. Reserve [message stamps](../../internal/chat/seq.go) and [ListChanges](../../internal/chat/changes.go) for actual changes to the parent such as a newly published version. |

In the first experiment, restrict creations to ordinary space text
channels and signed-in people with posting rights. Check membership on
each read and write, including private channels. Readers can inspect a
view. Only posters can act or propose changes. Keep the option for
channel managers to require approval or freeze a creation.

On each action, load an authorized snapshot, then compute a candidate
state outside database locks. In a short transaction, check access,
the live parent, the program version, the starting state revision and
the action ID. Follow the existing channel-first lock order when both
are needed. Commit once and publish after commit. A stale move gets a
fresh view. A duplicate gets its receipt. Never hold the chat channel
lock while generating or executing a program.

## Isolation and privacy

Try Starlark for the first experiment. The [Go implementation](https://github.com/google/starlark-go#bounding-time-memory-and-other-resources)
offers computation step limits and explicitly warns that they cannot
bound memory. Run untrusted programs in a separate, OS-restricted worker
with hard time, memory, concurrency and output limits. A worker mode
of the same binary is worth testing on small hosts. Disable execution
if isolation cannot be provided. A crash should leave chat working and
the last good state intact.

Give the worker only the program, that instance's data and opaque
participant IDs. No credentials, file access, network, import loader,
direct database calls or ambient channel access. Validate all returned
views before rendering them. Preserve the [web security policy](../../internal/app/secure.go).
Keep program data out of [outgoing webhooks](../../internal/integrations/subscriber.go),
push previews and logs. Never run programs merely to hydrate a page of
chat history.

Start with **public-to-the-channel game data**. A different view for
each person is useful for turns. It does not keep a secret from a
program that can read it. A new edit could simply display every hidden
answer. Before supporting secret ballots or hidden hands, give Stoop
itself control of private inputs and enforce release rules outside
the generated program. Likewise, add timers, selected files, voice
presence and channel posting as distinct permissions only as needed.
No creation can grant itself one of these powers.

## Editing, ownership and sharing

- **Change this** creates a private branch from a named version. Show
  changed behavior, permissions and data effects. Start with compatible
  revisions. For incompatible changes, offer a new instance. Later,
  validate migrations on a copy and keep the last working version and
  state together. Restoring compatible rules preserves play. Restoring
  an older data snapshot requires a separate warning about lost moves.
- **Keep handy** saves a personal shortcut on the current device.
  [Pinning](../../internal/chat/pins.go) for everyone stays a manager
  action with its current retention effect. Revoke shortcuts on access
  loss. Delete state, versions and receipts on [tombstone](../../internal/db/queries/chat/messages.sql)
  or hard deletion, even if replies leave a placeholder.
- **Copy link** uses the existing [message link](../../web/src/core/shareLinks.ts)
  and membership checks. **Remix** creates a new instance from a
  reviewed program and fresh initial state. Never copy live data,
  prompts, identities or grants. Source can contain personal literals,
  so show what travels and require review before crossing channels.

## Acceptance test

A standalone Go experiment ran the sky and carpool examples through the
same three functions. It also changed the sky rules after two placements
and counted a diagonal on the next move. These were hand-authored
programs and simulated actors. The experiment covers program behavior
and view data only.

The web prototype has since run the full path with locally generated
programs. One test started with a night sky, then a second member added a
shooting star rule while keeping the existing tiles. Another produced a
shared pizza topping picker from a single request.

For a wider trial, freeze the runtime first. Let people outside the
team invent a tool and a game. No one on the team may edit their source,
add an app-specific component or deploy a new server. Can a second
member then change the rules, a third use them, and the group return on
another day? Record which requests actually needed a new platform
capability and which were generation errors. Those have different fixes.

# Multiplayer app channels

**Draft checkpoint for a trusted group.** Can two friends invent a tool or
game, share it in their space, and change its rules while people are using
it? The prototype tests that question in the web client. Start with **App
channels → +**. The [operator guide](../self-hosting/creations.md) covers
setup, editing and recovery.

Imagine a channel where two people aim at each other on a floating ice
floe. The first version let the first player knock the other off before
they could move. A better rule lets both aim in secret, then reveals and
animates both moves together. The interesting test is whether a member
can ask for that rule change in the channel and keep the scores and chat.
The game supplies the rule. Stoop supplies identity, shared state, time
and a safe place to try the change.

## How we got here

- **Chat cards** made simple interactions easy to share. They scrolled
  away, and each new kind of control required work in Stoop. The
  [original proposal](shared-cards.md) captures that first design.
- **The shared desktop** let people arrange several activities together.
  A shared window layout also meant one person could rearrange someone
  else's workspace. Some starter activities have handwritten rules.
- **App channels** give each experience a permanent address in the
  sidebar. Each person chooses what to open and whether to show chat.
  A custom app supplies its own interface and rules. The earlier paths
  are still in this branch so their storage and editing behavior can be
  compared. Names like `studioDesk` and `studioWindow` survive in the
  channel implementation because it reuses the same records.

## Five ways into the code

### 1. App runtime

Follow a click from the [frame bootstrap](../../internal/app/studio_frame.html)
through [AppFrame](../../web/src/routes/Studio/AppFrame.tsx) to
the `play` case in [Studio](../../internal/chat/studio.go). The client
dispatches an action. Stoop checks membership and revision, supplies the
actor from the session and runs [the app's rules](../../internal/chat/studio_app.go)
in bounded QuickJS via WebAssembly. A successful save triggers a realtime
update. The model is out of the loop during play.

A shared app has up to 32 KiB of JSON state. Use discrete moves and animate
locally. For simultaneous play, keep choices in `__stoopServer`, publish
readiness and advance `__stoopRound` after resolution. See
[TestStudioSimultaneousChoices](../../internal/chat/studio_app_test.go).
A future edit can reveal values, so never store secrets here.

**Open question**

How should a busy drawing board persist more data?
Today the [save transaction](../../internal/chat/studio_versions.go) writes
one revisioned document for the space. Measure conflicts between apps
before increasing limits.

### 2. Generation and private previews

The [model instructions](../../internal/chat/studio_app_prompt.txt) define
a program with a title, capabilities, server rules, example moves and
HTML, CSS and JavaScript. [Provider selection](../../internal/chat/creation_generate.go)
supports a configured chat-completions endpoint and optional OpenAI access.
The server holds credentials. Hosted generation and edits can incur charges.

[Server checks](../../internal/chat/studio_checks.go) replay example moves
and check previous actions on edits. [Browser checks](../../web/src/routes/Studio/AppChecks.tsx)
exercise sample interactions in two frames. Try both roles yourself. A
passing example can still miss an unfair rule, an unreadable label or a
wrong result.

**Open question**

Which members should be able to spend from a shared
provider account, and what limit should apply per space?

### 3. Channels, chat and history

[AppChannels](../../web/src/routes/Studio/AppChannels.tsx) owns the sidebar,
private editor and publish flow. [AppChat](../../web/src/routes/Studio/AppChat.tsx)
opens the linked conversation. [Migration 110](../../internal/db/migrations/00110_app_chat.sql)
binds a conversation to each live app. An update keeps the conversation and
uses the latest shared data. Two competing code edits require a new preview.

**Changes** lists public edits and notes. **Version history** keeps up to
ten prior program and state snapshots. Try restoring code with current data
first. Restoring a saved snapshot also rewinds play. Neither restores chat.

**Open question**

Should publishing or rewinding require a separate
permission? Today every space member can change an app. A channel link
only works for someone who already has access.

### 4. Multiplayer presence

[The web hook](../../web/src/hooks/useSharedChannel.ts) reports a visible
public text or app channel. [The gateway](../../internal/realtime/views.go)
tracks the active connection. [AppPointers](../../web/src/routes/Studio/AppPointers.tsx)
draws cursors relative to the matching surface. These updates are transient.
Use `data-stoop-private` on secret aiming or answer areas. Members can
choose **Hide my channel and cursor** in the space menu.

**Open question**

Try a phone and a desktop with different canvas zoom
levels. The host understands element bounds but cannot infer a generated
app's camera transform.

### 5. Reusable capabilities

The [capability catalog](../../internal/chat/studio_capabilities.go) is
shared by the model and the editor. A watch room and music quiz both use
`timeline` and `media`. The [host player](../../web/src/routes/Studio/MediaSurface.tsx)
handles actual playback and optional YouTube embeds. Each viewer connects
to YouTube individually. A 3D game can request `three`. An issue room can
request `github` for [read-only public issues](../../internal/chat/studio_github.go).
Votes and assignments stay in Stoop.

**Open question**

Can a second, unrelated app use the same integration?
Keep access to external services in Stoop. Define what the app can read,
what requires consent and how a preview works without contacting a provider.

## Try the core loop without a model request

On a disposable instance, set the two environment variables from
[server setup](../self-hosting/creations.md#server-setup) before starting
Stoop. The loopback URL in that example enables the editor. Import and play
work even if there is no model listening there. You can skip the API key.

Open **App channels → + → Open saved app source**. Paste the entire example
below and choose **Open private preview**.

```text
=== TITLE ===
Pass the spark
=== CAPABILITIES ===
[]
=== RULES ===
function init() { return { count: 0, last: "" }; }
function act(state, who, type) {
  if (type === "pass" && who !== state.last) {
    state.count += 1;
    state.last = who;
  }
  return state;
}
=== EXAMPLES ===
[{"actor":0,"type":"pass","data":{},"ui":[{"op":"click","selector":"button"}]},
 {"actor":1,"type":"pass","data":{},"ui":[{"op":"click","selector":"button"}]}]
=== HTML ===
<output></output><button type="button">Pass the spark</button>
=== CSS ===
body { display: grid; place-content: center; gap: 16px; background: #171727; color: white; font: 20px system-ui; }
button { font: inherit; padding: 12px; border: 0; border-radius: 8px; background: #ffc878; color: #281a10; }
button:disabled { opacity: 0.65; }
=== JS ===
const button = document.querySelector("button");
function render() {
  const { count, last } = stoop.state;
  document.querySelector("output").textContent = "Passes so far · " + count;
  button.disabled = last === stoop.me;
  button.textContent = button.disabled ? "Waiting for a friend" : "Pass the spark";
}
button.addEventListener("click", () => stoop.dispatch("pass", {}));
stoop.onChange(render);
render();
```

1. Pass once. The button should disable. Choose **Try as a friend** and
   pass again. You should see two passes.
2. Create the channel. The shared count starts at zero. Open the link in
   a second member's browser, alternate passes and open chat on one side.
3. With a model connected, ask it to celebrate every fifth pass and keep
   the count. Let the second member play while the preview is open. Publish
   with a change note and check the latest count, chat and **Changes**.
4. Restore the previous program with current data. The celebration should
   disappear while the count and chat remain.

Before considering a release, review the [sandbox](../../internal/app/studio_frame.go),
resource limits and permissions with an untrusted app in mind. Exercise
reconnects, conflicting edits and restores in two browsers. Decide which
earlier experiences to keep and plan a migration for any existing data.

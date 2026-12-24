# Multiplayer app channels

See the [prototype handoff](../proposals/app-channels.md) for the design,
code map and a small two-player example you can import without a model call.

Enable the creation model as described below, then use **+** next to
**App channels** in the web sidebar. Each published app gets a stable URL
under `/s/{spaceId}/apps/{appId}`. Existing activities use their original
IDs, code and data. The **Copy channel link** button copies that address.
The link grants no access. App channels are shared by the whole space,
including members outside any private text channels. Everyone in the space
can play and propose or publish changes. Use this with a trusted group.

## Chat and changes

**Chat** opens the app’s conversation alongside the running app. Press
it again to hide it. On phones, use Back to return to the app. **Expand
chat** opens the full conversation with search and pinned messages.
**Open app** returns to the live app. Each published app has a dedicated
space-wide conversation, including apps that existed before migration 110.
The usual message permissions and retention settings apply. A closed chat
keeps its unread messages. App updates and restores preserve the chat.
App code and model prompts have no access to chat messages.

In chat, choose **Changes** to see this app’s history of public changes.
Switch to **Whole space** or use **Space changes** in the space menu
to include public channel changes, layout edits and space settings.
When publishing, use the optional **Public change note** to explain what
changed. Everyone in the space can read it. The log keeps the latest 200
entries across the space, starting with migration 110. It excludes
private channels, drafts, prompts, messages and gameplay. Version history
is separate and still provides the restore controls.

## Create and test an app

1. Describe what members see and do together, choose a model and click
   **Build private preview**. A new space can start with just this app.
   Switch to chat or another app while it builds, then return to the
   draft in the sidebar. Keep the same tab open. Reloading clears the
   editor and drafts expire after 30 minutes of inactivity or a restart.
2. Stoop compiles the client script and runs example actions on the server
   with two synthetic players. For an edit it also tests a copy of shared
   data and compares the previous examples against the new rules. If an
   accepted action becomes a no-op, or vice versa, the check fails.
   The model gets one automatic chance to repair a failed rule check.
3. The channel editor replays example states in two disposable browser
   frames at wide and narrow sizes. New custom apps must include browser
   steps for at least the first example. The frames simulate clicks,
   typing or drags and check that each tested interaction sends exactly
   one action of the expected type. They also check that the client reads
   updated state. Older apps without gestures only get state replay.
   These checks use invented identities. **Repair preview**
   asks the original provider for a revision using the candidate source
   and a fixed diagnostic. Hosted repair incurs another API charge.
4. Inspect the running preview, choose **Try as a friend**, and test the
   result yourself. **View source** opens the generated program.
   Browser tests cannot judge appearance, verify every action payload or
   catch every logic error. The private preview uses you and Guest.
5. Type a follow-up under **Edit this preview** and choose **Update preview**.
   Each edit uses the version on screen and its original model. Hosted edits
   send the request and that program's code to OpenAI and incur API charges.
   A failed generation leaves the last preview available. **Undo last edit**
   retrieves a previous private version without a model call. It can step
   back through up to five edits while those drafts are still available.
6. Choose **Create channel** or **Publish update**. The new app starts
   fresh. An update keeps the latest live data, including moves made while
   you worked. Conflicting edits to the same code require a fresh preview.
   Opening a channel starts its published app in a sandbox. If someone
   publishes an update while the channel is open, the new version loads
   automatically. **Reload app** appears if the app stops.
   The channel header shows members currently sharing their presence here.

To save an unpublished custom app beyond the draft lifetime, copy the full
program from **View source** into a text file. In a new channel, select the
model for future edits and paste the program under **Open saved app source**.
Only open code you trust. **Open private preview** reruns the checks locally
on Stoop with fresh test data. It makes no model request. This opens a new
draft without importing any messages, previous versions or test moves.

## Synchronized media

Ask for playback in a new app or an edit. The editor lists the available
capabilities and sample library. Both local and hosted models receive the
same catalog. Previously published apps keep their existing behavior
until someone edits them.

- **Shared time** gives apps a clock corrected against Stoop's server.
  A shared cue identifies the source, position in seconds, start time in
  milliseconds (null when paused) and optional end position. Each viewer
  calculates the current position when they arrive. Stoop corrects drift
  locally and stops at the clip boundary. It sends no playback ticks.
- **Audio and video** supports one player per app. The library includes a
  45-second NASA video and five 20-second audio clips. See
  [the credits](../../web/public/studio-media/credits.txt). Select **Sound
  on** for local sound. App controls change the timeline for everyone.
- **YouTube** accepts a video ID. Each viewer chooses **Connect to YouTube**
  for each newly cued video. That viewer's browser contacts YouTube and
  sends the Stoop origin. A video can be unavailable or require a click to
  start. Use the shared app controls to play, pause and seek together.
  Provider buffering, restrictions and ads can interrupt synchronization.

The optional `CAPABILITIES` section lists `timeline`, `media` and `youtube`
as needed. Server rules update `state.media` through normal app actions.
Stoop validates the source and timing on each action. A rejected concurrent
action can be retried once while the app version and cue are unchanged.
Clients can read `stoop.now()` and `stoop.position()`. The generated client
reserves a `data-stoop-media` element and reports its rectangle. Stoop
bounds that rectangle to the app and mounts its own player outside the
sandbox. App code receives no provider credentials or network access.
The two preview screens check placement and playback examples without
contacting the provider. Try real playback in the interactive preview.
The client can read all public state. Rules can hold pending choices in
`__stoopServer` until everyone has played. This is for casual games,
since a member can publish new rules that reveal those choices.

## Restore an earlier version

**Edit app** opens the editor while the current app stays live. The clock
button opens **Version history**. Stoop saves the previous program and its
data together on each update or restore, keeping ten checkpoints per app.
Ordinary moves do not create checkpoints. History begins with migration 109.

- **Preview with current data** tests the old interface and rules on the
  current data. Try this first.
- **Preview saved snapshot** also restores the data from that checkpoint
  when you choose **Restore app and data**. If anyone plays after the
  preview starts, Stoop requires a fresh preview before replacing the data.
  The version you leave is saved as another checkpoint.

## Classic desktop

Existing desktop links still work. Choose **Open classic desktop** from
the space menu to use the older window layout. On space entry a configured
home app opens in its own channel. Otherwise the space uses its usual
text landing channel. The classic desktop and the channel view share data.
Older spaces may have the three starter activities described below.

## Try the desktop with two people

1. Open the same space as two different members on the same server.
   On a single machine, use a second browser profile or a private window.
   On a large screen you can both point at the board, drag windows by their
   title bars and resize them from their bottom right corners. With a title
   bar focused, use arrow keys to move or Shift and arrows to resize.
   The shared layout updates when you release a window. Small screens stack
   the activities.
2. Pick a tile on the minefield. The first dig is safe. **Digging** switches
   to **Flagging** just for you. Tap a flag to remove it. Everyone sees the
   same board. **New field** resets the round for everyone.
3. Nominate an album under **Record shop** and vote with the hearts.
   **Pick top record** takes the highest vote count, breaking ties in queue
   order. This is a listening queue. It doesn't stream audio. Click the
   yellow note to rewrite it. **Chat** opens the landing channel alongside
   the activities. **Channels** takes you back to normal Stoop.
4. Choose **Edit space**. Try “Turn this into a midnight arcade. Open
   straight into Minesweeper.” Review the private preview and choose
   **Apply for everyone**. The home screen applies on entry. People who
   already have the space open can keep their own focus.
5. Use **Add** to describe another activity. Try “Give us a weekend idea
   jar. Anyone can add a plan and pick one at random.” Test a move before
   sharing. The pencil in a window edits that activity's rules. When an
   edit has been published the pencil also offers **Restore previous rules**.

Minimize and expand affect your view. The controls under **Edit space**
set the shared wallpaper, heading, starting view and visible activities.
Hiding an activity keeps its data. A desktop can hold up to 12 activities.
The model can choose among four wallpapers, swap positions, change which
activities are visible, choose an entrance and generate or revise one
activity at a time. The built-in minefield, records and notes start with
handwritten programs and custom visuals. Choose **Add** and **Custom app**
for a model-designed interface, or **Standard** for the Stoop controls.
Check generated behavior before sharing.

The desktop is stored separately from messages. Closing a channel or
deleting a post does not remove the desktop. Changes check the activity
revision and shared layout independently, so a move while someone is
editing can survive their update. Two simultaneous moves on the same
activity can require one person to retry. Live desktop pointer coordinates
are shared with other members while the desktop is open and fade after
a few seconds. They are not written to the desktop record.

## Custom apps in the classic desktop

1. Choose **Add** and **Custom app**. Describe the scene, the actions
   people can take and what should change for everyone. For example, ask
   for a shared drawing surface where people can stamp shapes, choose ink
   colors and undo only their own marks.
2. Pick a model and select **Preview change**. The model writes the HTML,
   styles, client JavaScript, server rules and sample actions. A full app
   can take several minutes. Local models need enough context and output
   capacity for a complete program.
3. The private preview runs the generated client. Try a move, switch to
   **Try as a friend** and check that the other player sees it. You can
   inspect the program with **View generated source**. The server
   checks client syntax and runs the sample actions as two test members.
   Only testing in the browser can show whether the interface works.
4. Select **Apply for everyone**. Selecting an app on the classic desktop
   starts it in its window. The pencil lets members propose changes to
   the interface and rules. Restoring the previous program keeps current
   shared data. An incompatible change can break an older version.

The client runs in a sandboxed frame and can draw with HTML, SVG and
Canvas. Stoop gives the app the signed-in username, up to 64 member
usernames, their online status and the app's shared JSON data. A preview
uses you and Guest. Editing an existing app includes a copy of its shared
data in the preview. Treat all of that data as visible to the group and to
the generated code. Never put secrets in a custom app.

Stoop authenticates each action and runs the model's rules in a bounded
QuickJS WebAssembly instance. Actions are discrete JSON events up to 2 KiB
and the shared state can use up to 32 KiB. Members receive updates through
Stoop's realtime connection. Animations run independently on each device.
There is no continuous server simulation. The model writes the rules for
ownership, scoring and valid moves, so test those carefully.

Use custom apps only with trusted groups. The frame restricts scripts,
network requests and browser permissions. Generated code can still mislead
players, interfere with gameplay or consume browser resources. See
[security headers](accounts-and-security.md#security-headers).

## Make something inside a channel

This experimental feature is available in the web app on servers with a
creation model configured. Start with a small group you trust. Anyone who
can post in an ordinary space text channel can change a shared creation in
that channel. Direct messages, voice chats, threads and announcements do
not offer the editor. Other clients can still read the message caption.

### Try a channel post with a friend

1. Open a regular text channel and choose **✦ Make** or **+ → Make a game
   or tool**. You can also type a request directly into the composer.

   > /make Give us a 4 by 4 night sky. Tap an empty square to place a random
   > star, moon or planet. Show how many dark squares are left.

2. Choose **Make preview**. Play a few moves, then **Try as a friend** to see
   the same draft from a second player's perspective. **Reset** returns to
   the starting position. Describe any corrections and choose **Update
   preview**. Check the behavior before sharing. Generated rules can be wrong.
3. Choose **Share in channel**. The post starts fresh. Friends with channel
   access can use it immediately. **Copy link** on the message gives you a
   link back to it. Use a normal space invitation for new members, and grant
   them access to the channel if it's private. A message link alone grants
   no access.
4. Have a friend click **Change this** and request a new rule.

   > Add a Shooting star button that places a comet on a random empty square.
   > Keep the existing tiles and the counter.

5. Keep playing while your friend tries the change. **Apply changes** saves
   a new version for everyone using the latest shared data. A conflicting
   rule edit is rejected. Reopen the editor to work from the newer version.
   To undo a rule change, choose **Change this → Preview rules from version …**
   and then **Apply changes**. This restores the previous rules with the
   current data. It does not undo moves or recover deleted values.

A second browser profile or private window signed in as a different
member works for testing on one machine. Friends on other devices need
access to the same Stoop server. A loopback address only works on the
machine hosting it. Use an existing private deployment with individual
accounts for a remote group. Keep the model service private to the server.

## Server setup

Run a model that can write JavaScript and accepts chat completions with a
`messages` array. Configure the Stoop process with the full endpoint and
the model name understood by that service. For example, if the model
server listens on the same host and accepts `default_model`, set

```sh
export STOOP_CREATIONS_URL=http://127.0.0.1:18129/v1/chat/completions
export STOOP_CREATIONS_MODEL=default_model
```

Build this checkout with `make build` and start Stoop with the usual
database and storage settings. On startup the server applies migrations
107 through 110. Reload the web app. If the editor is missing, check the channel
type and the configuration. The endpoint must use HTTPS or loopback HTTP.
Use `STOOP_CREATIONS_KEY` for an optional server-side bearer key.
The configured hostname and model label can appear in the instance status.
See [configuration](configuration.md).

For another model, including a locally served Qwen4 model, change the
endpoint and model name to match its chat completions service. Restart
Stoop. A weights file by itself cannot answer HTTP requests. Generation
needs the endpoint, while reading and playing published creations still
work if that endpoint goes offline. Unsetting `STOOP_CREATIONS_URL` hides
the feature on restart and leaves the underlying posts and data in place.

## Compare local and OpenAI previews

Keep the local endpoint configured as above. To offer OpenAI as a second
option, set `STOOP_CREATIONS_OPENAI_KEY_FILE` to a private file outside
the web root containing only the API key. Restrict the file to the service
account. Alternatively, set `STOOP_CREATIONS_OPENAI_KEY` through the server's
secret manager. Restart Stoop after changing environment settings. Rotating
or removing the file takes effect on the next request. **Check connection**
only checks for a configured key. Generating a preview tests API access.

This lets every member with creation access spend from one API account.
Use a dedicated project and monitor its usage. A preview can make up to
three requests including layout planning and one repair attempt. The default
model remains available. Only selecting OpenAI and requesting a preview or repair
sends data to OpenAI. There is no automatic provider fallback. Stoop uses
GPT-6.2 Sol with `store` disabled. Normal moves, preview moves, switching
between drafts and publishing use no model calls.

1. In the classic desktop’s **Add**, choose **Standard** and describe an original game. For example, try “Moon Relay.
   Take turns placing moons on a 4×4 sky. Win together at eight moons.
   No one can move twice in a row. Show the last player and a restart button.”
2. Choose **Local** and **Preview change**. Try to move twice in a row,
   then choose **Try as a friend**. Check whether both players see the
   same board and whether play stops at the target.
3. Choose **Try with OpenAI** to send the same prompt again. Switch between
   the two previews to compare visuals, rule enforcement and elapsed time.
   Timings include generation, validation, any repair and network time.
   Each draft has its own private trial moves. Going back to edit the
   prompt starts a new comparison.
4. Apply the chosen draft to share it with everyone. For a new game, play
   starts fresh. An edit to an existing game uses its current shared state.

## What the prototype does

- For channel creations and standard desktop activities, the model
  writes three JavaScript functions for initialization, actions
  and the view. Stoop runs them in a fresh QuickJS WebAssembly instance per
  request. The browser receives plain text, statistics, buttons, input
  fields, checkboxes, themed banners, progress bars, illustrated choices and colored
  grids up to twelve columns and 144 cells. A program can declare a
  `goal` that ends a round when a score reaches a target. Stoop rejects
  later moves until a `restart` returns the game to its initial state.
  An ordinary `meter` only displays progress. New ideas can combine
  these controls with custom rules. There are no external integrations,
  background timers, arbitrary page layouts or graphics APIs.
- Generation sends the prompt and, for edits, the previous program to the
  chosen model. Describing a whole space also sends activity IDs and titles.
  For standard activities the server checks the view and tries the first available action as each
  of two players on a copy. When the first action adds a checkbox, Stoop
  tests checking it and reversing that change if it stays visible. These
  checks cannot verify every rule. Stoop can send a failed program back
  for one repair with a short diagnostic that excludes runtime output.
  It does not supply channel history, member lists or live state. Prompts
  can appear in generated code or text, so leave out private information.
- Unpublished drafts live in memory and expire after 30 minutes of inactivity
  or on restart. Published state and rule versions live in PostgreSQL.
  Moves use the signed-in username. Treat all entered values as shared. A
  later rule change could show any of them. Keep secrets out of creations.
- Each action checks the current revision. Simultaneous moves can require
  a retry. Edits must work against the existing state structure. Compatibility
  checks cannot guarantee the meaning of old values will be preserved.
  Deleting a post also deletes its creation and rule history.
- This is an opt-in prototype for trusted groups. Evaluate the generated
  code isolation, resource limits, moderation and recovery behavior before
  considering an untrusted public deployment.

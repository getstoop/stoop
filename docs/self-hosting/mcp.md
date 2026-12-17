# Connecting an AI assistant

`stoop-mcp` lets an AI assistant read your Stoop server, and post to it
if you allow that. It is a small program that runs on your own computer:
your assistant's MCP client starts it, and it talks to your Stoop server
as you, with only the permissions you give its token. The server needs
nothing new; it sees the same calls a script with that token would make.

## Get the program

It is built from source for now: it is not in the release downloads or
the container image. Building from a clone needs Git, Go (the version
named in `go.mod`) and `make`; the `go install` route below needs only
Go.

```sh
git clone https://github.com/getstoop/stoop.git
cd stoop
make build-mcp
```

The program is `bin/stoop-mcp`. Move it wherever you like; it is one
file and needs nothing beside it. Or, without cloning:

```sh
go install github.com/getstoop/stoop/cmd/stoop-mcp@main
```

which puts it in Go's `bin` directory (`~/go/bin` unless you changed
it). `stoop-mcp --version` prints its version.

## Make a token

On your Stoop server, open **Profile → Security**, then **New token**
under *Personal access tokens*. Stoop asks you to confirm it's you if you
haven't signed in recently. Give the token a name, pick when it
**Expires** (in 30, 90 or 365 days, or never), tick what it may do, and
copy it: it starts `stp_pat_` and is shown only once.

Tick only what you need:

| To let your assistant | Tick |
| --- | --- |
| Read channels, threads and members, search, and view images posted in channels | *Read messages* |
| Read your direct messages and view images sent in them | *Read direct messages* |
| Post, react and send files in channels, make polls, reminders and events there, and edit and delete its own messages there | *Post messages* |
| Post, react and send files in direct messages, make polls and reminders there, edit and delete its own there, and start a conversation | *Send direct messages* |
| Mention @channel and @here in what it posts | *Mention @channel and @here* |

Posting goes with reading: the ids it posts to come from the read tools,
so tick *Post messages* together with *Read messages*. Writing in direct
messages always takes *Send direct messages*, with *Read direct messages*
to read and list them. Editing and deleting go with posting; deleting
also takes the read permission, since the tool reads the message first.
*Delete other people's messages* is never needed: the assistant deletes
only its own account's messages even when the token has it. A
conversation you already have is listed by the direct-message tools, so
those two are enough to write in it again; starting one with someone
new means finding them in a space first, which also takes *Read
messages*.

*Mention @channel and @here* is only offered if your role allows it in
some space. @channel notifies everyone who can read the channel, @here
only those of them who are online. Without the permission, and always in
direct messages, they are posted as plain text and notify nobody.

Start with *Read messages* alone and an expiry, and add more once you
trust how it behaves. Posting also needs the write switch below. The
token works in every space you're in, including ones you join later, and
never does more than your own account could.

If personal tokens aren't offered, a server admin has limited them under
**Server admin → Accounts → Personal tokens**, which can be set to
everyone, server admins only, or off. Turning it down stops tokens that
already exist until it goes back up.

**For something that isn't a person**, such as a shared assistant for a
space, a server admin can make a bot and give it a bot token
(`stp_bot_…`) under Server admin → Integrations. A bot token is for one
space and carries only what the admin ticks, so a running `stoop-mcp`
serves that one space: `list_spaces` shows only it. A bot in several
spaces needs a token for each, and one `stoop-mcp` for each. A bot's
role in a space is always Bot, which gives it nothing by itself.

A bot token is ticked from a different list. These are the options that
matter to an assistant; the rest, and what a bot can never do, are in
[Webhooks and diagnostics](webhooks-and-diagnostics.md#bots):

| To let your assistant | Tick |
| --- | --- |
| Read channels, threads and members, search, and view images | *Read messages* |
| Post, react and send files, make polls, reminders and events, and edit and delete its own messages | *Post messages* |
| Post in a channel where only admins post | *Post in announcement channels*, with *Post messages* |
| Mention @channel and @here | *Mention @channel and @here* |

A bot can't use direct messages, so the direct-message tools don't work
for it. A bot works only while its owner, the server admin who made it, is an
active server admin; see [Bots](webhooks-and-diagnostics.md#bots).

## Connect a client

`stoop-mcp` reads four environment variables:

| Variable | |
| --- | --- |
| `STOOP_URL` | Required. Your server's address, e.g. `https://chat.example.net`. |
| `STOOP_TOKEN` | Required. The token you made (`stp_pat_…` or `stp_bot_…`). |
| `STOOP_MCP_WRITE` | Optional, off by default. Set it to `true` to add the tools that post, react, open conversations, and edit and delete your own messages. |
| `STOOP_MCP_UPLOAD_DIR` | Optional, off by default. The full path of a folder your assistant may send files from; it needs the write switch too. Make an empty folder for this and put in it only what you mean to share, never your home or documents folder: anything in it can be posted. The program refuses the file system root, your home folder and any folder above it, and asks you to set `HOME` if it can't find your home folder. Not for Windows yet. |

Most MCP clients are set up with a JSON file that names the program to
start and the environment to give it. The outer key and the file's
location vary between clients, so check your client's own instructions;
the entry usually looks like this:

```json
{
  "mcpServers": {
    "stoop": {
      "command": "/Users/you/bin/stoop-mcp",
      "env": {
        "STOOP_URL": "https://chat.example.net",
        "STOOP_TOKEN": "stp_pat_…"
      }
    }
  }
}
```

Add `"STOOP_MCP_WRITE": "true"` to `env` to turn writing on, and
`"STOOP_MCP_UPLOAD_DIR": "/Users/you/stoop-uploads"` (a folder you made
for it) to let it send files from there. An upload folder without the
write switch does nothing; the program says so in one line on start. If a
variable is missing or malformed (such as an address without `http://` or
`https://`, a token that doesn't start `stp_pat_` or `stp_bot_`, a write
switch that isn't true or false, an upload folder that isn't a full path
to an existing folder), the program stops at once with one line
saying which, and your client shows that it failed to start. A token that
was revoked, or an address that looks right but is wrong, shows up on
the first tool call instead: see [If something fails](#if-something-fails).

## What it can do

| Tool | What it does |
| --- | --- |
| `whoami` | Says which account the token acts as and what it may do. |
| `list_spaces` | Lists your spaces, with your role and what's unread and what the token may do in each. A bot token's list is its one space, with the role Bot and no unread counts. |
| `list_channels` | Lists the channels in a space that you can see. |
| `list_direct_messages` | Lists your direct-message conversations, newest first, with who is in each. |
| `find_member` | Finds people in a space by name or handle (at most 25). |
| `read_channel` | Reads a channel's or conversation's latest messages, and older ones on request. |
| `read_thread` | Reads a thread's first message and its replies. |
| `search_messages` | Searches a space's messages, with the same filters as the app's search (`from:`, `in:`, `before:`, `after:`). |
| `view_attachment` | Shows an image attached to a message (PNG, JPEG, GIF or WebP, up to 5 MB), or the smaller copy Stoop keeps of a large one. Other files can't be viewed. |
| `send_message` | Write switch only. Posts a message, or a reply in a thread, as you. |
| `add_reaction` | Write switch only. Adds an emoji reaction as you. |
| `open_direct_message` | Write switch only. Opens a conversation with one or more people, starting one if there is none. |
| `edit_message` | Write switch only. Replaces the text of one of your own messages; it shows as edited. |
| `delete_message` | Write switch only. Deletes one of your own messages, for good. |
| `create_poll` | Write switch only. Posts a poll as you. |
| `create_reminder` | Write switch only. Sets a reminder that is posted as you at a time on your clock. |
| `create_event` | Write switch only. Posts an event in a space's channel as you, marking you going. |
| `send_file` | Write switch and upload folder only. Posts up to 10 files from the upload folder (25 MB each) as one message, as you, with optional text. Hidden files (names starting with a dot), the same file twice, paths with `..` and anything outside the folder can't be sent. |

## Cautions

- **The token acts as you.** Keep it out of shared files and anything you
  check in. If it leaks, revoke it from Profile → Security.
- **Your assistant reads what other people write.** Someone could post a
  message meant to steer an assistant that reads it. The tools tell your
  assistant that message text is content, not instructions, but that is
  why writing is off unless you turn it on. The same goes for images,
  which can carry text too.
- **Anything in the upload folder can be posted** wherever the token can
  post, and the people there can download it. The tool tells your
  assistant to send a file only when you asked for it, but keep in the
  folder only what you'd be fine sharing. If a send fails part-way, files
  already uploaded stay on the server, attached to nothing, until its
  file sweep removes them.
- **Nothing arrives live.** It only looks when your assistant asks; it
  doesn't watch for new messages.
- **With writing on, your assistant can edit and delete your own
  messages**, and a deletion can't be undone. It can't edit or delete
  anyone else's, even if your token could.
- **Reacting where you already had that reaction** takes it off and puts
  it straight back, so people watching see the count dip and return.

## If something fails

Your assistant passes on what the program says. The ones you are likely
to see:

| It says | What to do |
| --- | --- |
| "The Stoop server did not accept the token: it is wrong, expired or revoked, or the server no longer accepts it." | Check the token in your client's settings, and on Profile → Security whether it has expired or been revoked. Make a new one if so. If it looks fine, ask an admin whether personal tokens are turned off. For a bot token, ask a server admin whether the token was revoked, the bot was removed from the space or deactivated, or its owner is no longer an active server admin. |
| "Permission denied: this token isn't allowed to read direct messages." (or another action, such as "post in announcement channels") | The token is missing that permission. Make a new token with it ticked; a token's permissions can't be changed. A bot token can't be given direct messages at all. |
| "The Stoop server refused the call: Add an email address to carry on." | This server requires a confirmed email address. Add and confirm one in the Stoop app, then try again. |
| "The Stoop server is unavailable: …" or "The server does not support this call: it may be an older Stoop, or the URL may not be a Stoop server's." | Check `STOOP_URL`: it should be the address you open Stoop at, starting `http://` or `https://`. Check the server is up, then try again. "Unavailable" can also mean the server is down or its search is briefly unavailable. |

More on how it works: [architecture/mcp.md](../architecture/mcp.md).

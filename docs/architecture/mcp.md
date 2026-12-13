# The MCP program

**`stoop-mcp` is a client of the API, nothing more.** It is a separate
program that speaks the Model Context Protocol over stdio to an MCP client
on someone's computer, and answers each tool call by calling a Stoop
server's Connect API with a personal or bot token. The server does not
know it exists: every call it makes is one a script with the same token
could make, checked by the same interceptor
([identity.md](identity.md#enforcement)) and the same permission rules.
There is no new RPC, table or setting behind it.

## The package split

| Path | Holds |
| --- | --- |
| `cmd/stoop-mcp` | `main.go`: reads the environment, builds the clients and the MCP server, registers the tools, runs on stdio. `config.go`: the environment, checked. |
| `internal/mcptools` | The tools, one file per group, and the helpers they share. |

`internal/mcptools` takes a `Clients` value (the generated Connect clients,
all sending one token) and an `*mcp.Server`, and does nothing else. It
reads no environment, keeps no package-level state and knows nothing of
stdio. That is so the Stoop server can later import it and serve MCP over
HTTP itself, building a `Clients` per request for the caller's own
credential; the tools would not change.

`NewClients(baseURL, httpClient, token)` builds the clients with an
interceptor that sets `Authorization: Bearer <token>` on every call.

**The boundary is mechanical.** The `mcp-tools` rule in `.golangci.yml`
lets both paths import the standard library, Connect, protobuf, the MCP
SDK (`github.com/modelcontextprotocol/go-sdk`), the generated code under
`gen/`, `internal/mcptools` itself, and two small server-side helpers
that touch no database or module: `internal/buildinfo` (the version,
standard library only) and `internal/accesswire` (permission names as the
app writes them; it imports `gen/` and `internal/authctx`, the action
vocabulary, which is standard library only). Anything else, every server
module included, fails `make lint`. A new import is a decision made in that
rule.

## Configuration

| Variable | |
| --- | --- |
| `STOOP_URL` | Required. The server's address, `http` or `https`, e.g. `https://chat.example.net`. A trailing slash is dropped. |
| `STOOP_TOKEN` | Required. A personal token (`stp_pat_…`) or a bot token (`stp_bot_…`). Any other prefix is refused before the first call; a hook token is never a bearer token. Never logged or repeated in an error. |
| `STOOP_MCP_WRITE` | Optional, off by default. `true` or `1` registers the tools that change something. |

A missing or malformed value is one line on stderr and exit status 1.
stdout carries MCP and nothing else; `stoop-mcp --version` is the one
exception, and it serves nothing. `make build-mcp` writes
`bin/stoop-mcp`. It is not part of a release yet.

What a token can reach is the server's business, not this program's:
[identity.md](identity.md#personal-tokens) lists what a personal token
can't do (it never opens `/ws`, makes tokens or joins voice), and a bot
token reaches only the spaces its bot is in.

## The tools

| Tool | Calls | Answers with |
| --- | --- | --- |
| `whoami` | `AuthService.GetMe` | The account's name, handle, id, kind (person or bot), server role, when it joined, and `GetMeResponse.permissions`: what the token may do outside spaces, already narrowed to the token. When `email_required` is set, a line saying the account is held until it has a confirmed email address, and that other tools are refused until then ([identity.md](identity.md#email-address)). |
| `list_spaces` | `ChatService.ListSpaces` | Each space the account is in: name, id, role, unread, mentions and replies (`alert_count`), muted, description, and `my_permissions`, what the token may do there. |
| `list_channels` | `ChatService.ListChannels` | Each channel the account can see in one space: name, id, kind (text, announcement, voice), private, unread count, mentions and replies, muted, topic. An announcement channel is a text channel whose post policy is admins. |

Inputs are ids exactly as the list tools print them; nothing is looked up
by name. Every read tool carries the SDK's `readOnlyHint` (and
`openWorldHint: false`) through `readOnly(title)` in `register.go`.

### The write switch

`Register(server, clients, Options{Write: …})` calls `registerWrite` only
when `Write` is on, and `write.go` is the one place a tool that changes
something is registered. There are none yet. A test checks that every
tool registered with the switch off is marked read-only, so a write tool
put in a read file fails it.

## Output

Every answer is compact plain text for a model to read, never a JSON
dump of a protobuf message. The helpers in `text.go` hold the style:

- **A list** opens with its count (`countLine`: `No spaces.`, `1 space.`,
  `3 spaces.`), then one line per item (`item`):
  `- name · id: X · fact · fact`. A fact is `key: value` (`field`,
  `countField`) or a bare word (`flag`); an empty one is left out.
- **Free text** belonging to an item (a description, a topic) goes on the
  next line, indented two spaces and folded onto one line (`detail`).
- **One record** (whoami) is `Label: value` lines (`field`).
- **Ids are always shown**, since they are what the next tool takes.
- **Text other people write stays where it was put.** `item`, `field` and
  `detail` fold every value onto one line (all line breaks and control
  characters become spaces), and `item` also turns a separator-like dot
  inside a name or fact into `-`, so a name such as `Eve · id: x` or one
  with a line break can't pose as another field or item.
- **Times** are RFC 3339 in UTC (`formatTime`); **permissions** are the
  app's action names, `messages.read` (`permissionList`).

```
2 spaces.
- The Stoop · id: 01J… · role: owner · unread · mentions and replies: 2
  Where the neighbours talk.
  may: messages.read, messages.post
- Basement Arcade · id: 01J… · role: member · muted
```

## Errors

A failed call is a tool result with `isError` set and one sentence the
model can act on, never a protocol error. `apiError` in `errors.go`
turns a Connect error into it by code, keeping the server's own message
where it says something useful:

| Code | Says |
| --- | --- |
| `Unauthenticated` | The server did not accept the token: it is wrong, expired or revoked, or the server no longer accepts it (personal tokens turned off, the account deactivated). |
| `PermissionDenied` | `Permission denied:` and the server's reason (e.g. "this token isn't allowed to read messages"). |
| `NotFound` | `Not found:`, the reason, and that ids come from the list tools. |
| `InvalidArgument`, `FailedPrecondition`, `AlreadyExists`, `OutOfRange` | The server refused the call, and its reason. |
| `ResourceExhausted` | The server is limiting calls; try later. |
| `Unavailable` | The server is unavailable, and why (an unreachable address lands here). |
| `Unimplemented` | The server doesn't support the call: an older Stoop, or a URL that isn't a Stoop server. |
| any other code | The call failed, with the code in brackets and the server's message: `failed (unknown): 405 Method Not Allowed`. |

A call cancelled by the MCP client, or one that ran past the HTTP
client's timeout, says it was cancelled or timed out. An error that is
not a Connect error at all is passed on after "The call to the Stoop
server failed:".

Input a tool checks itself (an empty id) answers through `toolError`
with what to pass instead.

## Tests

`internal/mcptools/harness_test.go` holds the one helper every test uses.
`startHarness(t, fakes{Auth: …, Chat: …}, Options{})`:

1. serves the fakes on an `httptest` server through the generated
   `New…ServiceHandler`s, recording the `Authorization` header of each
   request;
2. builds `Clients` against it with a fixed token;
3. registers the tools on an MCP server and connects an MCP client over
   the SDK's in-memory transport.

A fake is a small type in the test file that embeds the generated
`Unimplemented…ServiceHandler` and overrides only the methods its test
calls; a service left nil answers everything with `Unimplemented`.
`tools.call(t, name, args)` returns the tool's text and its error flag,
`wantText` compares the whole text, `tools.list(t)` lists the tools and
`tools.lastAuthorization()` is the header the API saw. No database, no
Stoop server.

## Adding a tool

1. Put it in its group's file (`messages.go`, `search.go`,
   `directmessages.go`, `members.go`; `write.go` for anything that
   changes something), inside that file's register function. A new
   group is a new file and one line in `Register`.
2. An input struct with `json` names in snake_case and a `jsonschema`
   description per field saying where the value comes from. A description
   for the tool that says what it returns, in a sentence or two, for a
   model reading it cold. `Annotations: readOnly("Title")` for a read.
3. In the handler: check what the schema can't (an empty id) with
   `toolError`, call the client, return `apiError(err)` on failure and
   `textResult(...)` built from the helpers in `text.go` on success.
   Return the error as a result, never as the handler's `error`.
4. A test file beside it with its own fake and `startHarness`, comparing
   the whole text with `wantText`, and one refusal.
5. A row in the tools table above. A client the tools didn't have yet
   is a field on `Clients` and a line in `NewClients`, and a slot in
   `fakes` that `startHarness` mounts.

// Seeding the instance over RPC (STOOP-234). Plain JavaScript because it
// was shared with the puppeteer suite; web/e2e/seed.d.mts types it for
// the Playwright specs, which are all that is left.

export const BASE = process.env.STOOP_E2E_BASE_URL ?? "http://localhost:8091";
export const SESSION_COOKIE = "stoop_session";

// Build the instance through the API instead of the browser (STOOP-234).
// Driving the setup wizard and a signup form costs a spec about nine
// seconds before its first assertion; the same state over RPC costs a
// round trip each. Only specs whose subject *is* signing up — setup,
// registration, invites, login-providers — should still use the UI.
async function rpc(proc, body, token) {
  const res = await fetch(`${BASE}/stoop.${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  // The auth rate limit (20/min) is real, and a suite seeding a cast per
  // spec clears it in well under a minute. Servers meant for a suite turn
  // it off; back off and retry for the ones that don't.
  if (res.status === 429) {
    await new Promise((r) => setTimeout(r, 5000));
    return rpc(proc, body, token);
  }
  const out = await res.json();
  if (!res.ok) throw new Error(`${proc}: ${res.status} ${JSON.stringify(out)}`);
  return out;
}

// Seeded people accept the terms (STOOP-628) at a version above any the
// apps bundle, so a client's terms gate never stops a spec.
async function acceptTerms(token) {
  await rpc("auth.v1.AuthService/AcceptTerms", { version: 1000000 }, token);
}

// Registers the cast (the first account becomes the server admin), makes
// one space owned by the first, renames its default channel and adds the
// rest. Returns the tokens and ids the spec needs, plus the suffix that
// keeps usernames unique across runs.
export async function seed({
  users = ["ada", "bea"],
  space = "Stoop HQ",
  channels = ["general", "random"],
  password = "correct horse battery",
  // Who joins the space. Default is everyone; naming a subset leaves the
  // rest registered but outside it, for a spec that asserts on the member
  // list growing as people arrive.
  members = null,
  // Mint a shareable invite too, for a spec whose subject is arriving
  // through one.
  invite = false,
} = {}) {
  const suffix = String(Date.now() % 1000000);
  const named = users.map((u) => `${u}${suffix}`);
  const tokens = {};
  const ids = {};
  for (const [i, username] of named.entries()) {
    await rpc(
      "auth.v1.AuthService/Register",
      { username, password },
      i === 0 ? undefined : tokens[users[0]],
    );
    const login = await rpc("auth.v1.AuthService/Login", {
      username,
      password,
    });
    tokens[users[i]] = login.token;
    ids[users[i]] = login.user.id;
    await acceptTerms(login.token);
  }
  const owner = tokens[users[0]];
  const { space: made, defaultChannel } = await rpc(
    "chat.v1.ChatService/CreateSpace",
    { name: space },
    owner,
  );
  const [first, ...rest] = channels;
  const made_channels = { [first]: defaultChannel.id };
  await rpc(
    "chat.v1.ChatService/UpdateChannel",
    { channelId: defaultChannel.id, name: first },
    owner,
  );
  for (const name of rest) {
    const { channel } = await rpc(
      "chat.v1.ChatService/CreateChannel",
      { spaceId: made.id, name, kind: "CHANNEL_KIND_TEXT" },
      owner,
    );
    made_channels[name] = channel.id;
  }
  const joining = (members ?? users).filter((u) => u !== users[0]);
  for (const u of joining) {
    await rpc(
      "chat.v1.ChatService/AddMember",
      { spaceId: made.id, userId: ids[u] },
      owner,
    );
  }
  let link = null;
  if (invite) {
    const { invite: minted } = await rpc(
      "chat.v1.ChatService/CreateInvite",
      { spaceId: made.id },
      owner,
    );
    const url = new URL(`/join/${minted.code}`, BASE);
    url.searchParams.set("space", space);
    link = { code: minted.code, url: url.toString() };
  }
  return {
    suffix,
    tokens,
    ids,
    space: made,
    channels: made_channels,
    password,
    invite: link,
  };
}

// Redeems an invite for an already-registered account. The gateway builds
// a connection's presence snapshot from the spaces its user is in at
// connect time, so a spec that needs someone to *see* who is already
// online has to join before it opens the page, not after.
export async function joinSpace(token, code) {
  return rpc("chat.v1.ChatService/JoinSpace", { code }, token);
}

// Posts a message as the token's account, the way the composer would: a
// mention is a token in the content (`<@u:ID:handle>`, core/mentions.ts).
// For a spec whose subject is how many arrive, not the typing of them.
export async function sendMessage(token, channelId, content) {
  return rpc("chat.v1.ChatService/SendMessage", { channelId, content }, token);
}

// Bots and their tokens, as a server admin makes them, for a
// spec whose subject is how they show rather than how they are made.
// Usernames take the seed's suffix so runs never collide.
export async function createBot(token, username, displayName, bio = "") {
  const { bot } = await rpc(
    "integrations.v1.IntegrationService/CreateBot",
    { username, displayName, bio },
    token,
  );
  return bot.id;
}

export async function addBotToSpace(token, botUserId, spaceId) {
  await rpc(
    "integrations.v1.IntegrationService/AddBotToSpace",
    { botUserId, spaceId },
    token,
  );
}

// permissions are the wire's names: "PERMISSION_MESSAGES_POST".
export async function createBotToken(
  token,
  botUserId,
  spaceId,
  permissions,
  name = "script",
) {
  const res = await rpc(
    "integrations.v1.IntegrationService/CreateBotToken",
    { botUserId, spaceId, permissions, name },
    token,
  );
  return { id: res.token.id, secret: res.secret };
}

// An outgoing webhook on a space, as Space settings → Integrations makes
// one, sending new messages to an address that is public but never
// answers. The session must be a fresh sign-in, which a seeded one is.
export async function createOutgoing(token, spaceId, name) {
  const res = await rpc(
    "integrations.v1.IntegrationService/CreateOutgoing",
    {
      spaceId,
      name,
      url: "https://203.0.113.10/hook",
      eventTypes: ["message.created"],
    },
    token,
  );
  return res.webhook.id;
}

// A personal token for the session's own account, as Profile → Tokens
// makes one; permissions are the wire's names, as for a bot token. The
// session must be a fresh sign-in, which a seeded one is.
export async function createPersonalToken(token, permissions, name = "script") {
  const res = await rpc(
    "auth.v1.AuthService/CreatePersonalToken",
    { name, permissions },
    token,
  );
  return { id: res.token.id, secret: res.secret };
}

// Makes someone a server admin or takes it away.
export async function setServerAdmin(token, userId, admin) {
  await rpc(
    "instance.v1.InstanceService/SetUserRole",
    { userId, role: admin ? "INSTANCE_ROLE_ADMIN" : "INSTANCE_ROLE_MEMBER" },
    token,
  );
}

// A member's role in a space: "SPACE_ROLE_ADMIN" or "SPACE_ROLE_MEMBER".
export async function setSpaceRole(token, spaceId, userId, role) {
  await rpc(
    "chat.v1.ChatService/SetMemberRole",
    { spaceId, userId, role },
    token,
  );
}

// Adds a custom emoji from image bytes (a PNG or GIF Buffer); returns it.
export async function addCustomEmoji(token, name, image) {
  const { emoji } = await rpc(
    "chat.v1.ChatService/AddCustomEmoji",
    { name, image: Buffer.from(image).toString("base64") },
    token,
  );
  return emoji;
}

export async function removeCustomEmoji(token, id) {
  await rpc("chat.v1.ChatService/RemoveCustomEmoji", { id }, token);
}

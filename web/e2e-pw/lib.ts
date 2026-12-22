import {
  type APIRequestContext,
  test as base,
  expect,
  type Locator,
  type Page,
  type WebSocketRoute,
} from "@playwright/test";
import pg from "pg";
// Seeding lives in .mjs with a .d.mts beside it: it was shared with the
// puppeteer suite, and there is no reason to churn it now that suite is
// gone.
import {
  BASE,
  joinSpace,
  SESSION_COOKIE,
  seed,
  sendMessage,
} from "../e2e/seed.mjs";

export { expect, joinSpace, seed, sendMessage };

const DB =
  process.env.STOOP_E2E_DATABASE_URL ??
  "postgres://stoop:stoop@localhost:5440/stoop?sslmode=disable";

// Registration only
// bootstraps an admin on an instance with no users, so a spec that seeds
// has to start from an empty one.
async function resetDb() {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    await client.query("TRUNCATE users CASCADE");
    await client.query("DELETE FROM instance_settings");
  } finally {
    await client.end();
  }
}

// Makes every session older than counts as a recent sign-in (30
// minutes, internal/auth/reauth.go), as if the person signed in a while
// ago and came back to their settings. The first account's first session
// counts for longer (recent_until, for first-run setup), and loses that
// too.
export async function ageSessions() {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    await client.query(
      "UPDATE credentials SET created_at = created_at - interval '31 minutes', recent_until = NULL WHERE kind = 'session'",
    );
  } finally {
    await client.end();
  }
}

// Require an email address (STOOP-652), set up as an admin would have on
// Server admin's Email and Hosting tabs. The suite's server has no mail
// server and no public URL, so the rule holds nobody until both are
// saved: email on, with a host nothing listens on (a link is queued and
// never delivered), and this server's own address as the public URL.
// `requireEmail` saves the rule too, as the Accounts tab's switch would;
// left out, the switch is there to be turned on. The server reads all
// three on each request.
export async function serverSendsLinks({ requireEmail = false } = {}) {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO instance_settings (key, value) VALUES
         ('smtp', $1::jsonb), ('public_url', to_jsonb($2::text)),
         ('require_email', to_jsonb($3::boolean))
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [
        JSON.stringify({
          enabled: true,
          host: "127.0.0.1",
          port: 2525,
          security: "none",
          from_address: "stoop@example.com",
          hourly_limit: 100,
        }),
        new URL(BASE).origin,
        requireEmail,
      ],
    );
  } finally {
    await client.end();
  }
}

// What opening the confirmation link does to the account, as
// ConfirmEmail would: the address waiting becomes the account's own. The
// link's page itself is walked in require-email.spec.ts.
export async function emailLinkOpened(username: string) {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    await client.query(
      `UPDATE users SET email = pending_email, email_confirmed_at = now(),
         pending_email = NULL, pending_email_at = NULL
       WHERE username = $1`,
      [username],
    );
  } finally {
    await client.end();
  }
}

// Makes every waiting reminder due, as if its time had come, and brings
// the delivery sweep's next run forward to now, as if its 30 seconds had
// passed, so the dispatcher's next poll (STOOP_JOBS_POLL, 2 seconds)
// delivers them through the server's own path. Only the clock is moved:
// nothing is posted from here.
export async function reminderTimeComes() {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    await client.query(
      "UPDATE reminders SET remind_at = date_trunc('minute', now()) - interval '1 minute'",
    );
    await client.query(
      "UPDATE job_schedules SET next_due = now() WHERE kind = 'deliver_reminders'",
    );
  } finally {
    await client.end();
  }
}

// Makes every event that has not started due, as if its start had come
// a minute ago (so it is still happening), and brings the start sweep's
// next run forward to now, so the dispatcher's next poll posts each
// start line through the server's own path. An end moves with its
// start, so the event keeps its length. Only the clock is moved: nothing
// is posted from here. It is global, as reminderTimeComes is: every
// unstarted event in the e2e database becomes due. A spec's event must
// last at least a few minutes: the start lands one to two minutes back,
// so a one-minute event would already be over and get no line.
export async function eventStartComes() {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    await client.query(
      `UPDATE scheduled_events
       SET ends_at = ends_at - (starts_at - (date_trunc('minute', now()) - interval '1 minute')),
           starts_at = date_trunc('minute', now()) - interval '1 minute'
       WHERE started_at IS NULL AND cancelled_at IS NULL`,
    );
    await client.query(
      "UPDATE job_schedules SET next_due = now() WHERE kind = 'deliver_event_starts'",
    );
  } finally {
    await client.end();
  }
}

// When each waiting reminder is stored for, soonest first.
export async function waitingReminderTimes(): Promise<Date[]> {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    const { rows } = await client.query(
      "SELECT remind_at FROM reminders ORDER BY remind_at",
    );
    return rows.map((row) => new Date(row.remind_at));
  } finally {
    await client.end();
  }
}

// How many reminders are waiting, across the instance.
export async function waitingReminders(): Promise<number> {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    const { rows } = await client.query(
      "SELECT count(*)::int AS waiting FROM reminders",
    );
    return rows[0].waiting;
  } finally {
    await client.end();
  }
}

// Every test gets a fresh instance without saying so, and leaves no pages
// behind.
//
// The closing matters more than it looks. Specs make their own contexts
// off the `browser` fixture, which Playwright keeps until the browser
// itself closes, so without this every page a spec opened stays open for
// the rest of the run. Browsers throttle background pages: requestAnimationFrame
// stalls, which stops the speaking ring in voice from ever being drawn,
// and only one page can be frontmost, which read-marking gates on. Both
// showed up as specs that passed alone and failed in the suite.
export const test = base.extend<{ fresh: undefined }>({
  fresh: [
    async ({ browser }, use) => {
      await resetDb();
      await use(undefined);
      await Promise.all(browser.contexts().map((c) => c.close()));
    },
    { auto: true },
  ],
});

// Waits for the page to be somewhere settled: the shell with its socket
// live, the login page, the terms gate (pastTerms takes it from there),
// or the desktop gate (pastGate takes it from there). The rail's status
// icon follows the socket, and a page whose socket is not subscribed yet
// hears nothing another page does until a refetch, so a spec never talks
// to a page before this. Attached, not visible: below 768px the rail is a
// drawer.
export async function live(page: Page) {
  await page
    .locator(
      ".status-icon.connected, .login-card, .front-door, .terms-gate, .open-in-app button",
    )
    .first()
    .waitFor({ state: "attached" });
}

// Puts a page straight into the app, live. The session token doubles as
// the cookie value, so there is no login form to drive.
export async function signIn(page: Page, token: string, path = "/") {
  await page
    .context()
    .addCookies([{ name: SESSION_COOKIE, value: token, url: BASE }]);
  await page.goto(path);
  await live(page);
}

// Whether this server has voice, asked of the server itself: the
// signalling proxy is the one voice route without a session on it, and it
// answers 503 while voice is off or LiveKit is unconfigured.
export async function hasVoice(request: APIRequestContext) {
  return (await request.get("/livekit/")).status() !== 503;
}

// Entering on a shared link — an invite, a space, a channel, a message —
// stops on the gate that offers the desktop app. Take the way past.
// Safe on a page that has no gate: it costs one locator check.
export async function pastGate(page: Page) {
  // Wait for the first paint before deciding: asking for the gate button
  // straight after a goto races the React mount and walks past a gate
  // that had not rendered yet.
  await page
    .locator(
      ".open-in-app button, .app-shell, .login-card, .front-door, .centered",
    )
    .first()
    .waitFor({ state: "visible", timeout: 10_000 })
    .catch(() => {});
  const stay = page.locator(".open-in-app button");
  if (await stay.count()) {
    await stay.click();
    await live(page);
  }
}

// An account made through the UI stops on the terms gate the first time
// it enters the app (components/TermsGate.tsx); seeded people never do,
// since seed() accepts for them. Accepts, and waits for the app behind
// it. Unlike pastGate this expects the gate: a new account always meets
// it, and waiting for it is what keeps the step from racing the sign-in.
export async function pastTerms(page: Page) {
  await page.locator(".terms-gate button.primary").click();
  await expect(page.locator(".terms-gate")).toHaveCount(0);
  await page.locator(".status-icon.connected").waitFor({ state: "attached" });
}

// Read-marking gates on hasAttention() — visible *and* focused — so any
// assertion about a badge clearing depends on which page is frontmost.
// bringToFront() only *asks*: each page here is its own browser context,
// which is its own window, and document.hasFocus() can lag the request or
// never follow it. Waiting on the thing the app actually reads turns an
// invisible precondition into one that either holds or names itself.
export async function focus(page: Page) {
  await page.bringToFront();
  await expect
    .poll(() => page.evaluate(() => document.hasFocus()), {
      message: "the page has focus, which read-marking gates on",
    })
    .toBe(true);
  // And tell the app focus came back. useMarkChannelRead and
  // useMarkThreadRead re-check on the window's focus event, which a real
  // window manager fires when you click a window — but bringToFront()
  // between two headless contexts does not always deliver one, so the
  // page can hold focus while nothing has re-run. Dispatching it is
  // emulating the window manager, not faking the assertion: hasFocus()
  // above is already true, so the handler makes the same decision it
  // would have made.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

// A row's top on screen, read from a frame that has the row. The message
// list is virtualised, and the frame between a landing's scrollTop write
// and the virtualiser's read-back render has no rows in it at all, so a
// single sample taken there is −1 whatever the list did; a spec that
// measures where a row sat before a page landed polls for a position
// instead. Specs pass the element id ("msg-<id>").
export async function anchoredTop(page: Page, elementId: string) {
  let top = -1;
  await expect
    .poll(
      async () => {
        top = await page.evaluate(
          (id) =>
            document.getElementById(id)?.getBoundingClientRect().top ?? -1,
          elementId,
        );
        return top;
      },
      { message: `#${elementId} has a position on screen` },
    )
    .toBeGreaterThanOrEqual(0);
  return top;
}

// reload() on a channel URL meets the gate, so always come back through
// it, and wait for the new socket so what follows is a push, not the load.
export async function reload(page: Page) {
  await page.reload();
  await pastGate(page);
  await live(page);
}

// Go to a shared link (invite, space, channel, message) and take the way
// past the desktop-app gate — the Playwright twin of gotoShared in
// web/e2e/lib.mjs.
export async function gotoShared(page: Page, url: string) {
  await page.goto(url);
  await pastGate(page);
}

// On /profile, open the reader's own profile page for editing: the
// fields exist only behind Edit profile.
export async function editProfile(page: Page) {
  await page.locator(".user-profile .edit-profile-button").click();
  await page.locator(".profile-form").waitFor();
}

// The space's kebab menu (About, Integrations, Leave). menuItems reads its
// labels and closes it again, which is how specs assert what a role is
// offered.
export async function menuItems(page: Page) {
  await page.locator(".sidebar-header .dots-menu-button").click();
  const items = page.getByRole("menuitem");
  await items.first().waitFor();
  const labels = (await items.allTextContents()).map((t) => t.trim());
  await page.keyboard.press("Escape");
  await expect(page.locator(".dots-menu")).toHaveCount(0);
  return labels;
}

// The space header's buttons outside the menu: the gear (Space settings)
// beside the ⋮, and the row under the description (Invite people, Copy
// link, Mute space, Reports). spaceButton finds one by its name;
// spaceButtons reads every name, which is how specs assert what a role is
// offered. Reports' name carries the count ("Reports, 2 to review").
export const spaceButton = (page: Page, name: string | RegExp) =>
  page
    .locator(".sidebar-header")
    .getByRole("button", { name, exact: typeof name === "string" });

export async function spaceButtons(page: Page) {
  await page.locator(".sidebar-header .space-actions").waitFor();
  return page
    .locator(".sidebar-header :is(.space-settings-button, .space-action)")
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("aria-label") ?? ""),
    );
}

export const channelLink = (page: Page, name: string) =>
  page.locator(".channel-link", { hasText: name });

// A voice room's row in the sidebar: the only one, or the one by this
// name.
export const voiceRoom = (page: Page, name?: string) =>
  name === undefined
    ? page.locator(".voice-channel")
    : page.locator(".voice-channel").filter({
        has: page.locator(".channel-name", {
          hasText: new RegExp(`^${name}$`),
        }),
      });

// Joins a voice room the way a person does: its row opens the room's
// page, whose stage has Join voice. Returns once the join has started;
// the caller waits for whatever it needs (connected, or a failure).
export async function joinVoiceRoom(page: Page, name?: string) {
  const row = voiceRoom(page, name);
  const id = await row.getAttribute("data-channel-id");
  await row.locator(".channel-link.voice").click();
  await page
    .locator(`.voice-stage[data-channel-id="${id}"] .stage-join`)
    .click();
}

// The message box: a rich-text editor, not a textarea.
export const COMPOSER = ".composer .rich-editor-content";

// The plus inside the channel composer's field, which opens the menu of
// what can be added (a poll, a time poll, a reminder). A thread's
// composer has none.
export const moreActions = (page: Page) =>
  page.getByRole("button", { name: "More actions", exact: true });

// Picks an entry of that menu by its words ("Create a poll").
export async function moreAction(page: Page, name: string) {
  await moreActions(page).click();
  await page.getByRole("menuitem", { name }).click();
}

// Pastes text into an editor as a person would. The editor reads pasted
// text as Markdown, so this is how a spec writes formatting; fill() puts
// the characters in literally.
export async function paste(editor: Locator, text: string) {
  await editor.click();
  await editor.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, text);
}

export const say = async (page: Page, text: string) => {
  await paste(page.locator(COMPOSER), text);
  await page.keyboard.press("Enter");
};

const DIALOG = ".modal[data-dialog]";

// A message row by its text, wherever the view holds it. The list is
// virtualised, so `.message` nth(n) indexes the rendered rows, not the
// channel; matching on `.message-content` keeps a quote of the text in a
// later row from matching too. It matches every rendered row whose content
// contains the text, so a spec that posts the same words twice must
// disambiguate.
export const rowByText = (page: Page, text: string) =>
  page.locator(".message", {
    has: page.locator(".message-content", { hasText: text }),
  });

// The app's own modal, not a native dialog.
export async function acceptDialog(page: Page, answer?: string) {
  await expect(page.locator(DIALOG)).toBeVisible();
  if (answer !== undefined) {
    await page.locator(`${DIALOG} :where(input, textarea)`).fill(answer);
  }
  await page.locator(`${DIALOG} .modal-actions .primary`).click();
}

// The step setup is on, as its step list announces it (wide screens).
export const currentStep = (page: Page) =>
  page.locator('.setup-steps li[aria-current="step"]');

// Setup's settings steps (remote access, address, voice when the server
// has it, email) all left for Server admin: from the space step to the
// invite step.
export async function skipReachability(page: Page) {
  const current = currentStep(page);
  await expect(current).toHaveText(/Remote access/);
  await page.getByRole("button", { name: "Set up later" }).click();
  await expect(current).toHaveText(/Address/);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(current).toHaveText(/Voice and video|Email/);
  if ((await current.innerText()).includes("Voice")) {
    await page.getByRole("button", { name: "Set up later" }).click();
  }
  await expect(current).toHaveText(/Email/);
  await page.getByRole("button", { name: "Set up later" }).click();
  await expect(current).toHaveText(/Invite people/);
}

// A call as the token's account, for what seed() does not make.
export async function rpc<T = Record<string, unknown>>(
  proc: string,
  body: unknown,
  token: string,
): Promise<T> {
  const res = await fetch(`${BASE}/stoop.${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const out = await res.json();
  if (!res.ok) throw new Error(`${proc}: ${res.status} ${JSON.stringify(out)}`);
  return out as T;
}

// Posts as the token's account, in a channel's timeline or, with
// `threadRootId`, in that root's thread (`toChannel` sends the reply to
// the timeline as well). For a spec whose subject is what an arrival
// does, not the typing of it.
export async function post(
  token: string,
  channelId: string,
  content: string,
  { threadRootId = "", toChannel = false } = {},
): Promise<string> {
  const { message } = await rpc<{ message: { id: string } }>(
    "chat.v1.ChatService/SendMessage",
    {
      channelId,
      content,
      threadRootId,
      alsoSendToChannel: toChannel,
    },
    token,
  );
  return message.id;
}

// A mention as the composer stores it: a token, not the typed text.
export const mention = (id: string, handle: string) => `<@u:${id}:${handle}>`;

// The conversation between the token's account and these people, opened
// (or found) as Message on a card would; its channel's id.
export async function conversation(token: string, userIds: string[]) {
  const { directMessage } = await rpc<{
    directMessage: { channel: { id: string } };
  }>("chat.v1.ChatService/OpenDirectMessage", { userIds }, token);
  return directMessage.channel.id;
}

// A second sign-in of the same account, as another device would have:
// its own session, so what it reads is a read from elsewhere.
export async function secondSession(username: string, password: string) {
  const { token } = await rpc<{ token: string }>(
    "auth.v1.AuthService/Login",
    { username, password },
    "",
  );
  return token;
}

type ReadSent = {
  proc: "MarkChannelRead" | "MarkThreadRead";
  // The channel, or the thread's root.
  place: string;
  // The message, or the reply, the read names.
  id: string;
  // Whether that row was in the DOM as the request left.
  drawn: boolean;
};

// Every read the page sends, MarkChannelRead and MarkThreadRead, with
// whether the row it names was drawn at that moment. Noted inside the
// page as fetch is called, not from Playwright's request event, which
// arrives after the DOM has moved on: a read sent ahead of its row would
// find the row there by then. Call before the page's first navigation
// (an init script). The api client calls the global fetch on each
// request (api/clients.ts), so wrapping it sees every read.
export async function watchReads(page: Page) {
  await page.addInitScript(() => {
    const sent: unknown[] = [];
    (window as unknown as { __readsSent: unknown[] }).__readsSent = sent;
    const real = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const proc = /ChatService\/(MarkChannelRead|MarkThreadRead)$/.exec(
        url,
      )?.[1];
      if (proc) {
        const raw = init?.body;
        const text =
          typeof raw === "string"
            ? raw
            : raw instanceof Uint8Array
              ? new TextDecoder().decode(raw)
              : "";
        const body = text ? JSON.parse(text) : {};
        const thread = proc === "MarkThreadRead";
        const id: string = (thread ? body.replyId : body.messageId) ?? "";
        sent.push({
          proc,
          place: thread ? body.messageId : body.channelId,
          id,
          drawn:
            id !== "" &&
            !!document.getElementById(`${thread ? "thread-msg" : "msg"}-${id}`),
        });
      }
      return real(input, init);
    };
  });
  const all = () =>
    page.evaluate(
      () =>
        (window as unknown as { __readsSent: ReadSent[] }).__readsSent ?? [],
    ) as Promise<ReadSent[]>;
  return {
    all,
    // The ids each MarkChannelRead of this channel named, in order.
    channel: async (channelId: string) =>
      (await all())
        .filter((r) => r.proc === "MarkChannelRead" && r.place === channelId)
        .map((r) => r.id),
    // The reply ids each MarkThreadRead of this thread named, in order.
    thread: async (rootId: string) =>
      (await all())
        .filter((r) => r.proc === "MarkThreadRead" && r.place === rootId)
        .map((r) => r.id),
  };
}

// A page's socket, routed through Playwright so a spec can drop it and
// keep the next from connecting for as long as it needs: the page is
// offline as far as realtime goes, as a laptop asleep or off the network
// is. (context.setOffline does not close a socket already open.) Call
// before the page's first navigation. `drop` waits for the rail's status
// to say the socket is down; `restore` lets the next one through and
// waits for it to be live, after which the gateway's Ready starts the
// catch-up (docs/architecture/realtime.md → The client side).
export async function droppableSocket(page: Page) {
  let live: WebSocketRoute | null = null;
  let held: Promise<void> | null = null;
  let release = () => {};
  await page.routeWebSocket(/\/ws(\?|$)/, async (ws) => {
    if (held) await held;
    ws.connectToServer();
    live = ws;
  });
  return {
    async drop() {
      held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const now = live as WebSocketRoute | null;
      if (!now) throw new Error("the page's socket was never routed");
      // Closing the page's side closes the server's with it.
      await now.close({ reason: "dropped by the spec" });
      await expect(
        page.locator(".status-icon.reconnecting"),
        "the page's status shows the socket is down",
      ).toBeAttached();
    },
    async restore() {
      held = null;
      release();
      await expect(page.locator(".status-icon.connected")).toBeAttached();
    },
  };
}

// Hides the page, or shows it again, as far as the app can tell: a
// minimised window or a tab in the background. The attention check
// (api/notifications.ts hasAttention) reads document.visibilityState and
// document.hasFocus(), and the read hooks re-check on visibilitychange
// and the window's focus, so those two are overridden and those events
// dispatched. A headless page cannot really be hidden, and bringToFront
// on another context does not reliably blur this one.
export async function setHidden(page: Page, hidden: boolean) {
  await page.evaluate((hidden) => {
    const w = window as unknown as { __hidden?: boolean };
    if (w.__hidden === undefined) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => (w.__hidden ? "hidden" : "visible"),
      });
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => !!w.__hidden,
      });
      const hasFocus = document.hasFocus.bind(document);
      document.hasFocus = () => !w.__hidden && hasFocus();
    }
    w.__hidden = hidden;
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event(hidden ? "blur" : "focus"));
  }, hidden);
}

// A message list's distance from its end is within the list's own
// reading of its bottom (NEAR_BOTTOM, 120px, MessageList/bottom.ts).
export const atListBottom = (list: Locator) =>
  list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 120);

// Scrolls a message list to its end the way a person does, with the
// wheel, until it is there: rows measured on the way can grow it.
export async function wheelToBottom(page: Page, list: Locator) {
  await list.hover();
  await expect(async () => {
    await page.mouse.wheel(0, 20_000);
    expect(await atListBottom(list)).toBe(true);
  }, "the list is scrolled to its end").toPass();
}

// Notes every class #name's row in the channel list ever has from here
// on, so a flash of unread between two events is caught.
export async function recordRowClasses(page: Page, name: string) {
  await page.evaluate((name) => {
    const seen: string[] = [];
    (window as unknown as { __rowClasses: string[] }).__rowClasses = seen;
    const link = [...document.querySelectorAll(".channel-link")].find((row) =>
      row.textContent?.includes(name),
    );
    if (!link) throw new Error(`no #${name} row`);
    seen.push(link.className);
    new MutationObserver(() => seen.push(link.className)).observe(link, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }, name);
}

// What recordRowClasses has seen.
export const rowClasses = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __rowClasses: string[] }).__rowClasses,
  );

// For the specs of where a list stands as it reads: what the page sent
// (every ChatService call, with where the list stood as a read left),
// what the server holds, and what the page shows.

export type Call = {
  proc: string;
  // performance.now() in the page as fetch was called.
  at: number;
  // For MarkChannelRead / MarkThreadRead:
  place?: string;
  id?: string;
  drawn?: boolean;
  // The named row overlaps its list's box.
  inView?: boolean;
  // The row's bottom edge is inside the list's box (its end is seen).
  endInView?: boolean;
  // The list's distance from its end as the read left.
  gap?: number;
};

type Watched = {
  __calls: Call[];
  __drawn: Record<string, number>;
};

// Notes every ChatService call the page makes, and when each message row
// first entered the DOM. Call before the first navigation.
export async function watch(page: Page) {
  await page.addInitScript(() => {
    const globals = window as unknown as Watched;
    globals.__calls = [];
    globals.__drawn = {};
    const real = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const proc = /ChatService\/(\w+)$/.exec(url)?.[1];
      if (proc) {
        const entry: Call = { proc, at: performance.now() };
        if (proc === "MarkChannelRead" || proc === "MarkThreadRead") {
          const raw = init?.body;
          const text =
            typeof raw === "string"
              ? raw
              : raw instanceof Uint8Array
                ? new TextDecoder().decode(raw)
                : "";
          const body = text ? JSON.parse(text) : {};
          const thread = proc === "MarkThreadRead";
          entry.id = (thread ? body.replyId : body.messageId) ?? "";
          entry.place = thread ? body.messageId : body.channelId;
          const row = entry.id
            ? document.getElementById(
                `${thread ? "thread-msg" : "msg"}-${entry.id}`,
              )
            : null;
          entry.drawn = !!row;
          const list = row?.closest(".message-list");
          if (row && list) {
            const box = row.getBoundingClientRect();
            const view = list.getBoundingClientRect();
            entry.inView = box.bottom > view.top && box.top < view.bottom;
            entry.endInView =
              box.bottom <= view.bottom + 1 && box.bottom > view.top;
            entry.gap = list.scrollHeight - list.scrollTop - list.clientHeight;
          }
        }
        globals.__calls.push(entry);
      }
      return real(input, init);
    };
    new MutationObserver(() => {
      for (const row of document.querySelectorAll(
        '[id^="msg-"], [id^="thread-msg-"]',
      )) {
        if (!(row.id in globals.__drawn))
          globals.__drawn[row.id] = performance.now();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const calls = () =>
    page.evaluate(
      () => (window as unknown as Watched).__calls ?? [],
    ) as Promise<Call[]>;
  return {
    calls,
    reads: async (place?: string) =>
      (await calls()).filter(
        (call) =>
          (call.proc === "MarkChannelRead" || call.proc === "MarkThreadRead") &&
          (place === undefined || call.place === place),
      ),
    count: async (proc: string) =>
      (await calls()).filter((call) => call.proc === proc).length,
    drawnAt: (elementId: string) =>
      page.evaluate(
        (id) => (window as unknown as Watched).__drawn[id] ?? -1,
        elementId,
      ),
    now: () => page.evaluate(() => performance.now()),
  };
}

export const gapOf = (list: Locator) =>
  list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);

export const pillText = async (pill: Locator) =>
  (await pill.count()) ? ((await pill.first().textContent()) ?? "") : "(none)";

// Whether an element overlaps the list it sits in.
export const inList = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((row) => {
      const box = row.getBoundingClientRect();
      const view = row.closest(".message-list")?.getBoundingClientRect();
      return !!view && box.bottom > view.top && box.top < view.bottom;
    })
    .catch(() => false);

// The row's top relative to its list's top, or null when not drawn.
export const topInList = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((row) => {
      const view = row.closest(".message-list")?.getBoundingClientRect();
      return view
        ? Math.round(row.getBoundingClientRect().top - view.top)
        : null;
    })
    .catch(() => null);

type ChannelRecord = {
  id: string;
  lastMessageId?: string;
  lastReadMessageId?: string;
  unreadCount?: number;
  alertCount?: number;
  muted?: boolean;
};

// What the server holds for the token's account in a space channel.
export async function serverChannel(
  token: string,
  spaceId: string,
  channelId: string,
) {
  const { channels } = await rpc<{ channels: ChannelRecord[] }>(
    "chat.v1.ChatService/ListChannels",
    { spaceId },
    token,
  );
  const found = channels.find((channel) => channel.id === channelId);
  if (!found) throw new Error("no such channel on the server");
  return {
    lastRead: found.lastReadMessageId ?? "",
    last: found.lastMessageId ?? "",
    unread: found.unreadCount ?? 0,
    alerts: found.alertCount ?? 0,
    isRead: (found.lastReadMessageId ?? "") >= (found.lastMessageId ?? ""),
  };
}

// Waits for the server to hold the channel read up to its newest
// message for the token's account.
export const untilServerRead = (
  token: string,
  spaceId: string,
  channelId: string,
  timeout?: number,
) =>
  expect
    .poll(async () => (await serverChannel(token, spaceId, channelId)).isRead, {
      message: "the server has the channel read",
      timeout,
    })
    .toBe(true);

// Samples a channel row's class and badge on every animation frame and
// on every class mutation, from here on.
export async function sampleRow(page: Page, name: string) {
  await page.evaluate((name) => {
    const globals = window as unknown as {
      __rowLog: { at: number; cls: string; badge: string; via: string }[];
      __rowFrames: number;
    };
    globals.__rowLog = [];
    globals.__rowFrames = 0;
    const find = () =>
      [...document.querySelectorAll(".channel-link")].find((row) =>
        row.querySelector(".channel-name")
          ? row.querySelector(".channel-name")?.textContent === name
          : row.textContent?.includes(name),
      );
    let last = "";
    const note = (via: string) => {
      const link = find();
      const cls = link?.className ?? "(gone)";
      const badge = link?.querySelector(".channel-badge")?.textContent ?? "";
      const key = `${cls}|${badge}`;
      if (key !== last) {
        last = key;
        globals.__rowLog.push({ at: performance.now(), cls, badge, via });
      }
    };
    note("start");
    const tick = () => {
      globals.__rowFrames++;
      note("frame");
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    new MutationObserver(() => note("mutation")).observe(
      document.querySelector(".sidebar, .channel-list, nav") ?? document.body,
      { attributes: true, subtree: true, childList: true, characterData: true },
    );
  }, name);
  return async () =>
    page.evaluate(() => {
      const globals = window as unknown as {
        __rowLog: { at: number; cls: string; badge: string; via: string }[];
        __rowFrames: number;
      };
      return { frames: globals.__rowFrames, log: globals.__rowLog };
    });
}

// Posts `count` messages one after another; the ids, oldest first.
export async function postMany(
  token: string,
  channelId: string,
  count: number,
  words: (ordinal: number) => string = (ordinal) => `line ${ordinal}`,
  options: { threadRootId?: string } = {},
) {
  const ids: string[] = [];
  for (let ordinal = 1; ordinal <= count; ordinal++) {
    ids.push(await post(token, channelId, words(ordinal), options));
  }
  return ids;
}

// Posts `count` messages all at once; the ids sorted (ids are
// time-ordered), and how long the burst took.
export async function burst(
  token: string,
  channelId: string,
  count: number,
  words: (ordinal: number) => string = (ordinal) => `burst ${ordinal}`,
  options: { threadRootId?: string } = {},
) {
  const started = Date.now();
  const ids = await Promise.all(
    Array.from({ length: count }, (_item, ordinal) =>
      post(token, channelId, words(ordinal + 1), options),
    ),
  );
  return { ids: ids.sort(), ms: Date.now() - started };
}

export const lines = (count: number, name: string) =>
  Array.from(
    { length: count },
    (_item, ordinal) => `${name} line ${ordinal + 1}`,
  ).join("\n");

// Three lines each, so a few dozen make a list several screens tall.
export const tall3 = (ordinal: number) =>
  `line ${ordinal}\nand more of ${ordinal}\nand the end of ${ordinal}`;

// Notes one finding on the running test, for its report: what the page
// and the server showed, beside what the assertions say of it.
export const sayFound = (label: string, found: unknown) => {
  test.info().annotations.push({
    type: label,
    description: JSON.stringify(found),
  });
};

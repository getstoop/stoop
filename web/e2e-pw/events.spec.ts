import type { Locator, Page } from "@playwright/test";
import pg from "pg";
import {
  COMPOSER,
  channelLink,
  eventStartComes,
  expect,
  gotoShared,
  hasVoice,
  moreAction,
  reload,
  rowByText,
  seed,
  sendMessage,
  signIn,
  test,
} from "./lib";

// Events (STOOP-646): made from /event and from the composer's plus menu,
// each kind of place (a voice room only where the server has voice), a
// link refused on its field until it is a web address; the card reaches
// a second member, who answers Going, then Can't go, then takes it back;
// a card whose start has come is Happening now with its way in. /event
// is offered only in a space's text channel: not in a conversation or a
// thread. At an event's start its line is a row at a reminder's size, with
// Join for a voice room while it is happening and none for a link, and a
// cancel takes Join away and posts its own line (STOOP-650). The form's
// rules are core/eventForm.test.ts, the card's wording
// core/scheduledEvents.test.ts, the lines' core/eventLines.test.ts.

const DB =
  process.env.STOOP_E2E_DATABASE_URL ??
  "postgres://stoop:stoop@localhost:5440/stoop?sslmode=disable";
const BASE = process.env.STOOP_E2E_BASE_URL ?? "http://localhost:8091";

// A call as the token's account, for what seed() does not make.
async function rpc(proc: string, body: unknown, token: string) {
  const res = await fetch(`${BASE}/stoop.${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const out = await res.json();
  if (!res.ok) throw new Error(`${proc}: ${res.status} ${JSON.stringify(out)}`);
  return out;
}

// Moves the start of the event titled title to a minute ago, as if its
// time had come: the card works out Happening now from the times alone.
async function eventStarted(title: string) {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    await client.query(
      `UPDATE scheduled_events SET starts_at = date_trunc('minute', now()) - interval '1 minute'
        WHERE message_id IN (SELECT id FROM messages WHERE content = $1)`,
      [title],
    );
  } finally {
    await client.end();
  }
}

// Tomorrow in the page's own zone: the grid's month and the day's
// button name.
const tomorrow = (page: Page) =>
  page.evaluate(() => {
    const now = new Date();
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const pad = (value: number) => String(value).padStart(2, "0");
    return {
      month: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`,
      name: d.toLocaleDateString([], {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    };
  });

// Picks tomorrow at time in a DateTimeField: the panel turned to the
// month, the day clicked in the grid, the time typed, and Done.
async function pickTomorrow(page: Page, field: Locator, time: string) {
  const day = await tomorrow(page);
  const panel = page.getByRole("dialog", { name: "Pick a date and time" });
  const grid = panel.locator(".date-time-grid");
  await field.click();
  await expect(panel).toBeVisible();
  if ((await grid.getAttribute("data-month")) !== day.month)
    await panel.getByRole("button", { name: "Next month" }).click();
  await expect(grid).toHaveAttribute("data-month", day.month);
  await grid.getByRole("button", { name: day.name, exact: true }).click();
  await panel.getByRole("textbox", { name: "Time" }).fill(time);
  await panel.getByRole("button", { name: "Done" }).click();
  await expect(panel).toHaveCount(0);
}

test("events: made three ways, answered, and live", async ({
  browser,
  request,
}) => {
  const { tokens, space, suffix } = await seed({ channels: ["general"] });
  // A voice room to hold an event in, where the server has voice.
  const voice = await hasVoice(request);
  if (voice) {
    await rpc(
      "chat.v1.ChatService/CreateChannel",
      { spaceId: space.id, name: "lounge", kind: "CHANNEL_KIND_VOICE" },
      tokens.ada,
    );
  }
  const A = await (await browser.newContext()).newPage();
  const B = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await signIn(B, tokens.bea);
  await channelLink(A, "general").click();
  await channelLink(B, "general").click();
  const composer = A.locator(COMPOSER);
  await expect(composer).toBeVisible();

  const form = A.getByRole("dialog", { name: "New event" });
  const title = form.getByRole("textbox", { name: "Title" });
  const starts = form.getByRole("button", { name: "Starts" });
  const create = form.getByRole("button", { name: "Create event" });
  const card = (page: Page, name: string) =>
    page.locator(".event-row", { hasText: name });

  // ---- /event with words: the form opens with them as the title, and
  // says who will see the event.
  await composer.click();
  await composer.pressSequentially("/event Street clean-up");
  await A.keyboard.press("Enter");
  await expect(form).toBeVisible();
  await expect(title).toHaveValue("Street clean-up");
  await expect(
    form.locator(".field-error"),
    "a fresh form says nothing is wrong yet",
  ).toHaveCount(0);
  await expect(
    form.getByText("15/80"),
    "counted as the server does",
  ).toBeVisible();
  await expect(
    form.getByText(/^Everyone in .* can see this event, because #general/),
  ).toBeVisible();

  // Nothing picked yet: Create says what is missing, on its field.
  await form.getByRole("button", { name: "In person" }).click();
  await create.click();
  await expect(form.getByText("Pick when it starts.")).toBeVisible();
  await expect(form.getByText("Say where it is.")).toBeVisible();
  await pickTomorrow(A, starts, "10:00 AM");
  await form
    .getByRole("textbox", { name: "Place" })
    .fill("Corner of Maple and 3rd");
  await form
    .getByRole("textbox", { name: "Details" })
    .fill("Gloves and bags provided.");
  await create.click();
  await expect(form, "the form closes once the event is made").toHaveCount(0);
  await expect(composer, "the command's words are gone").toHaveText("");

  const cleanUp = card(A, "Street clean-up");
  await expect(cleanUp).toBeVisible();
  await expect(cleanUp.locator(".event-badge")).toHaveText("Event");
  await expect(cleanUp).toContainText("Corner of Maple and 3rd");
  await expect(cleanUp).toContainText("Gloves and bags provided.");
  await expect(cleanUp, "its maker is going").toContainText("You are going");
  await expect(cleanUp.getByRole("button", { name: "Going" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // ---- The plus menu, with a link: refused on its field until it is
  // a web address.
  await moreAction(A, "Create an event");
  await expect(form).toBeVisible();
  await expect(title).toHaveValue("");
  await title.fill("Council budget call");
  await pickTomorrow(A, starts, "6:30 PM");
  await form.getByRole("button", { name: "Link", exact: true }).click();
  const link = form.getByRole("textbox", { name: "Link" });
  await link.fill("meet.example.org/maple-street");
  await create.click();
  await expect(
    form.getByText("Enter a web address starting with http:// or https://."),
  ).toBeVisible();
  await expect(link).toHaveAttribute("aria-invalid", "true");
  await expect(form, "nothing was sent").toBeVisible();
  await link.fill("https://meet.example.org/maple-street");
  await create.click();
  await expect(form).toHaveCount(0);
  const call = card(A, "Council budget call");
  await expect(call).toBeVisible();
  const shown = call.getByRole("link", {
    name: "meet.example.org/maple-street",
  });
  await expect(shown, "the link without its scheme").toHaveAttribute(
    "href",
    "https://meet.example.org/maple-street",
  );
  await expect(shown, "opened as a link in a message is").toHaveAttribute(
    "target",
    "_blank",
  );

  // ---- A voice room, where there is one.
  if (voice) {
    await moreAction(A, "Create an event");
    await title.fill("Movie night");
    await pickTomorrow(A, starts, "8:00 PM");
    await form.getByRole("button", { name: "Voice room" }).click();
    await expect(
      form.getByRole("combobox", { name: "Voice room" }),
    ).toHaveValue(/.+/);
    await form.getByRole("button", { name: "Add an end time" }).click();
    await expect(
      form.locator(".field-error"),
      "an end just added says nothing yet",
    ).toHaveCount(0);
    await pickTomorrow(
      A,
      form.getByRole("button", { name: "Ends" }),
      "10:30 PM",
    );
    await create.click();
    await expect(form).toHaveCount(0);
    await expect(card(A, "Movie night")).toContainText("lounge");
    await expect(card(B, "Movie night")).toContainText("voice room");
  }

  // ---- Bea sees the card live and answers: Going, Can't go, then her
  // answer taken back by a second press.
  const theirs = card(B, "Street clean-up");
  await expect(theirs).toBeVisible();
  await expect(theirs).toContainText(`ada${suffix} is going`);
  const going = theirs.getByRole("button", { name: "Going" });
  const cannot = theirs.getByRole("button", { name: "Can’t go" });
  await going.click();
  await expect(going).toHaveAttribute("aria-pressed", "true");
  await expect(theirs).toContainText(`You and ada${suffix} are going`);
  await expect(cleanUp, "Ada sees it live").toContainText(
    `You and bea${suffix} are going`,
  );
  await cannot.click();
  await expect(cannot).toHaveAttribute("aria-pressed", "true");
  await expect(going).toHaveAttribute("aria-pressed", "false");
  await expect(cleanUp).toContainText("You are going · 1 can’t");
  await cannot.click();
  await expect(cannot, "a second press takes it back").toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(cleanUp).toContainText("You are going");
  await expect(cleanUp).not.toContainText("can’t");

  // ---- Its time comes: the card is Happening now, with Open link.
  await eventStarted("Council budget call");
  await reload(B);
  const live = card(B, "Council budget call");
  await expect(live.locator(".event-badge")).toHaveText("Happening now");
  await expect(live.getByRole("link", { name: "Open link" })).toHaveAttribute(
    "href",
    "https://meet.example.org/maple-street",
  );
});

test("events: the start line, with Join while it is happening", async ({
  browser,
  request,
}) => {
  const { tokens, space, channels, suffix } = await seed({
    channels: ["general"],
  });
  const voice = await hasVoice(request);
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.bea);
  // Tomorrow, two hours: the start, once moved to now, keeps the length,
  // so it is still happening while the spec looks.
  const startsAt = new Date(Date.now() + 24 * 3600_000);
  const endsAt = new Date(startsAt.getTime() + 2 * 3600_000);
  const plan = (title: string, place: Record<string, string>) =>
    rpc(
      "chat.v1.ChatService/CreateEvent",
      {
        channelId: channels.general,
        title,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        place,
      },
      tokens.ada,
    );
  await plan("Council call", { link: "https://meet.example.org/council" });
  let movie: string | undefined;
  if (voice) {
    const { channel } = await rpc(
      "chat.v1.ChatService/CreateChannel",
      { spaceId: space.id, name: "lounge", kind: "CHANNEL_KIND_VOICE" },
      tokens.ada,
    );
    movie = (await plan("Movie night", { voiceChannelId: channel.id })).message
      .id;
  }
  await channelLink(A, "general").click();
  await expect(A.locator(".event-row")).toHaveCount(voice ? 2 : 1);

  await eventStartComes();
  const started = (title: string) =>
    A.locator('.event-line-row[data-line="started"]', { hasText: title });

  // ---- A link: the line names it as the card does, with no button.
  const call = started("Council call");
  await expect(call).toBeVisible({ timeout: 30_000 });
  await expect(call.locator(".event-line-head")).toContainText(
    "Event starting",
  );
  await expect(
    call.getByRole("link", { name: "meet.example.org/council" }),
  ).toHaveAttribute("href", "https://meet.example.org/council");
  await expect(call.getByRole("button", { name: /^Join/ })).toHaveCount(0);
  // A reminder's size, not a one-line system row's.
  const box = await call.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  // View event goes to the card.
  await call.getByRole("button", { name: "View event" }).click();
  await expect(
    A.locator(".event-row", { hasText: "Council call" }),
  ).toBeInViewport();

  if (!voice || !movie) return;

  // ---- A voice room: named, with Join while it is happening. The start
  // was moved in the database behind the page's back, so the card the
  // page holds still says tomorrow, and the card decides: a reload
  // brings it as it now is.
  const night = started("Movie night");
  await expect(night).toBeVisible({ timeout: 30_000 });
  await reload(A);
  await expect(night.locator(".event-line-body")).toContainText(
    "Movie night in lounge",
  );
  await expect(
    night.getByRole("button", { name: "Join lounge" }),
  ).toBeVisible();

  // ---- Cancelled: its own line by who did it, and Join gone.
  await rpc(
    "chat.v1.ChatService/CancelEvent",
    { messageId: movie },
    tokens.ada,
  );
  const cancelled = A.locator('.event-line-row[data-line="cancelled"]');
  await expect(cancelled).toContainText(`Event cancelled by ada${suffix}`);
  await expect(cancelled.locator(".event-line-body")).toContainText(
    "Movie night",
  );
  await expect(night.getByRole("button", { name: "Join lounge" })).toHaveCount(
    0,
  );
});

test("/event only in a space's text channel", async ({ browser }) => {
  const { tokens, ids, channels, suffix } = await seed({
    channels: ["general"],
  });
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await channelLink(A, "general").click();
  const options = A.locator(".command-list .command-option");

  // A thread: its composer offers no command at all.
  await sendMessage(tokens.ada, channels.general, "thread root");
  const root = rowByText(A, "thread root");
  await root.hover();
  await root.locator('.message-action[aria-label="Reply in thread"]').click();
  const panel = A.locator(".side-panel");
  const threadComposer = panel.locator(COMPOSER);
  await expect(threadComposer).toBeVisible();
  await threadComposer.click();
  await threadComposer.pressSequentially("/ev");
  await expect(
    panel.locator(".command-list"),
    "no command list in a thread",
  ).toHaveCount(0);

  // A conversation: the other commands, but no event.
  const { directMessage } = await rpc(
    "chat.v1.ChatService/OpenDirectMessage",
    { userIds: [ids.bea] },
    tokens.ada,
  );
  await gotoShared(A, `/dm/${directMessage.channel.id}`);
  const view = A.locator(".channel-view");
  const dmComposer = view.locator(COMPOSER);
  await expect(dmComposer).toHaveAttribute(
    "aria-placeholder",
    `Message @bea${suffix}`,
  );
  await dmComposer.click();
  await dmComposer.pressSequentially("/");
  await expect(options).toHaveCount(3);
  await expect(options.filter({ hasText: "/event" })).toHaveCount(0);
  await A.keyboard.press("Escape");
  await view.getByRole("button", { name: "More actions", exact: true }).click();
  await expect(A.getByRole("menuitem")).toHaveText([
    /Create a poll/,
    /Find a time/,
    /Set a reminder here/,
  ]);
});

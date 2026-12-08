import type { Page } from "@playwright/test";
import pg from "pg";
import { expect, gotoShared, live, reload, seed, signIn, test } from "./lib";

// The Events page (STOOP-648): an event made in a public channel reaches
// another member's open page live; a private channel's event is listed
// for its members and not for anyone else; a row opens the card in its
// channel; an answer on the card shows on the page; a cancelled event
// leaves an open page; an event whose end has passed is not listed. Its
// creator edits an event from its row, and nobody else can; the Events
// button is badged while the reader is going to an event happening now.
// The grouping, the row's time and the badge's rule are
// core/eventList.test.ts.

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

// An in-person event in channelId, starting in startsInHours.
async function createEvent(
  token: string,
  channelId: string,
  title: string,
  startsInHours: number,
) {
  const startsAt = new Date(Date.now() + startsInHours * 60 * 60 * 1000);
  const { message } = await rpc(
    "chat.v1.ChatService/CreateEvent",
    {
      channelId,
      title,
      startsAt: startsAt.toISOString(),
      place: { address: "Corner of Maple and 3rd" },
    },
    token,
  );
  return message.id as string;
}

// Moves the event titled title into the past, ended an hour ago: the
// server no longer lists it.
async function eventEnded(title: string) {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    await client.query(
      `UPDATE scheduled_events
          SET starts_at = date_trunc('minute', now()) - interval '3 hours',
              ends_at = date_trunc('minute', now()) - interval '1 hour'
        WHERE message_id IN (SELECT id FROM messages WHERE content = $1)`,
      [title],
    );
  } finally {
    await client.end();
  }
}

// Moves the start of the event titled title to a minute ago: it is
// happening now, for its default hour.
async function eventStarted(title: string) {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    await client.query(
      `UPDATE scheduled_events
          SET starts_at = date_trunc('minute', now()) - interval '1 minute'
        WHERE message_id IN (SELECT id FROM messages WHERE content = $1)`,
      [title],
    );
  } finally {
    await client.end();
  }
}

const row = (page: Page, title: string) =>
  page.locator(".events-page-row", { hasText: title });
const eventsButton = (page: Page) =>
  page.locator(".sidebar-header .space-action[href$='/events']");

test("the Events page: who sees what, a row to its card, answers", async ({
  browser,
}) => {
  const { tokens, ids, space, channels, suffix } = await seed({
    users: ["ada", "bea", "cy"],
    channels: ["general"],
  });
  // A private channel with Ada and Bea in it, and not Cy.
  const { channel: plans } = await rpc(
    "chat.v1.ChatService/CreateChannel",
    { spaceId: space.id, name: "plans", private: true },
    tokens.ada,
  );
  await rpc(
    "chat.v1.ChatService/AddChannelMembers",
    { channelId: plans.id, userIds: [ids.bea] },
    tokens.ada,
  );
  const picnic = `Picnic ${suffix}`;
  const secret = `Surprise party ${suffix}`;
  const gone = `Yard sale ${suffix}`;
  const secretId = await createEvent(tokens.ada, plans.id, secret, 24 * 10);
  await createEvent(tokens.ada, channels.general, gone, 30);

  const B = await (await browser.newContext()).newPage();
  const C = await (await browser.newContext()).newPage();
  for (const [page, token] of [
    [B, tokens.bea],
    [C, tokens.cy],
  ] as const) {
    await signIn(page, token);
    await gotoShared(page, `/s/${space.id}/events`);
    await live(page);
  }
  const header = B.locator(".events-page-header");
  await expect(header).toContainText("Events");
  await expect(header).toContainText(`What’s coming up in ${space.name}`);
  await expect(
    eventsButton(B),
    "the sidebar's button is marked while its page is open",
  ).toHaveClass(/\bactive\b/);
  await expect(B.locator(".events-page-note")).toHaveText(
    "You see events from public channels and from private channels you belong to. To add one, type /event in a channel.",
  );

  // ---- A public channel's event reaches an open page.
  await createEvent(tokens.ada, channels.general, picnic, 26);
  await expect(row(B, picnic), "Bea's open page gains it").toBeVisible();
  await expect(row(C, picnic), "and Cy's").toBeVisible();
  await expect(row(B, picnic)).toContainText("Corner of Maple and 3rd");
  await expect(row(B, picnic)).toContainText("#general");
  await expect(row(B, picnic)).toContainText("1 going");
  const thisWeek = B.getByRole("region", { name: "This week" });
  await expect(thisWeek.locator(".events-page-row")).toHaveText([
    new RegExp(picnic),
    new RegExp(gone),
  ]);

  // ---- The private channel's event: Bea is in it, Cy is not.
  const later = B.getByRole("region", { name: "Later" });
  await expect(
    later.locator(".events-page-row", { hasText: secret }),
  ).toBeVisible();
  await expect(row(B, secret), "named as a private channel").toContainText(
    "Private channel plans",
  );
  await expect(row(C, picnic)).toBeVisible();
  await expect(row(C, secret), "Cy is not in #plans").toHaveCount(0);
  await expect(eventsButton(C)).toHaveAttribute(
    "aria-label",
    "Events, 2 coming up",
  );
  await expect(eventsButton(B)).toHaveAttribute(
    "aria-label",
    "Events, 3 coming up",
  );

  // ---- A row opens its channel at the card; an answer there shows on
  // the page.
  await row(B, picnic).getByRole("link").click();
  await expect(B).toHaveURL(new RegExp(`/c/${channels.general}`));
  const card = B.locator(".event-row", { hasText: picnic });
  await expect(card).toBeVisible();
  await expect(card).toBeInViewport();
  await card.getByRole("button", { name: "Going" }).click();
  await expect(card.getByRole("button", { name: "Going" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(eventsButton(B)).not.toHaveClass(/\bactive\b/);
  await eventsButton(B).click();
  await expect(B).toHaveURL(new RegExp(`/s/${space.id}/events$`));
  await expect(row(B, picnic)).toContainText("2 going");
  await expect(row(B, picnic).locator(".events-page-answer")).toHaveText(
    "Going",
  );
  await expect(row(C, picnic), "Cy's page follows the answer").toContainText(
    "2 going",
  );

  // ---- A cancelled event leaves the open page.
  await rpc(
    "chat.v1.ChatService/CancelEvent",
    { messageId: secretId },
    tokens.ada,
  );
  await expect(row(B, secret), "cancelled, off Bea's page").toHaveCount(0);
  await expect(eventsButton(B)).toHaveAttribute(
    "aria-label",
    "Events, 2 coming up",
  );

  // ---- An event whose end has passed is not listed.
  await eventEnded(gone);
  await reload(B);
  await expect(row(B, picnic)).toBeVisible();
  await expect(row(B, gone)).toHaveCount(0);
});

test("the Events page with nothing coming up", async ({ browser }) => {
  const { tokens, space } = await seed({ channels: ["general"] });
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await gotoShared(A, `/s/${space.id}/events`);
  const empty = A.locator(".events-page .empty-state");
  await expect(empty).toContainText("There are no upcoming events.");
  await expect(empty).toContainText("To add one, type /event in a channel.");
  await expect(A.locator(".events-page-row")).toHaveCount(0);
  await expect(
    A.locator(".sidebar-header .space-action[href$='/events']"),
  ).toHaveAttribute("aria-label", "Events");
});

test("the Events page: its creator edits from the row; the live badge", async ({
  browser,
}) => {
  const { tokens, space, channels, suffix } = await seed({
    users: ["ada", "bea", "cy"],
    channels: ["general"],
  });
  const swap = `Book swap ${suffix}`;
  const quiz = `Quiz night ${suffix}`;
  await createEvent(tokens.ada, channels.general, swap, 26);
  const quizId = await createEvent(tokens.ada, channels.general, quiz, 30);
  const onEventsPage = async (token: string) => {
    const page = await (await browser.newContext()).newPage();
    await signIn(page, token);
    await gotoShared(page, `/s/${space.id}/events`);
    await live(page);
    return page;
  };
  const A = await onEventsPage(tokens.ada);
  const B = await onEventsPage(tokens.bea);
  const C = await onEventsPage(tokens.cy);

  // ---- Only the creator has Edit on a row.
  const edit = (page: Page, title: string) =>
    row(page, title).getByRole("button", { name: `Edit event: ${title}` });
  await expect(edit(A, swap)).toBeVisible();
  await expect(row(B, swap)).toBeVisible();
  await expect(edit(B, swap), "not Bea's event").toHaveCount(0);

  // ---- Editing the title from the page: the row and the card follow.
  await edit(A, swap).click();
  const form = A.getByRole("dialog", { name: "Edit event" });
  await expect(form).toBeVisible();
  const renamed = `Book and record swap ${suffix}`;
  await form.getByRole("textbox", { name: "Title" }).fill(renamed);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(row(A, renamed), "the row shows the new title").toBeVisible();
  await expect(row(B, renamed), "and on Bea's open page").toBeVisible();
  await row(A, renamed).getByRole("link").click();
  await expect(A.locator(".event-row", { hasText: renamed })).toBeVisible();

  // ---- The badge: Bea is going to the quiz, Cy is not. Once it starts,
  // Bea's Events button is badged and Cy's is not.
  await rpc(
    "chat.v1.ChatService/SetEventResponse",
    { messageId: quizId, response: "EVENT_RESPONSE_GOING" },
    tokens.bea,
  );
  await expect(row(B, quiz).locator(".events-page-answer")).toHaveText("Going");
  await expect(
    eventsButton(B).locator(".space-action-badge"),
    "not before it starts",
  ).toHaveCount(0);
  await eventStarted(quiz);
  await reload(B);
  await reload(C);
  await expect(
    B.getByRole("region", { name: "Happening now" }).locator(
      ".events-page-row",
    ),
  ).toHaveText([new RegExp(quiz)]);
  await expect(eventsButton(B).locator(".space-action-badge")).toHaveText("1");
  await expect(eventsButton(B)).toHaveAttribute(
    "aria-label",
    "Events, 2 coming up, 1 happening now that you're going to",
  );
  await eventsButton(B).hover();
  await expect(B.getByRole("tooltip")).toContainText(`Happening now: ${quiz}`);
  await expect(row(C, quiz)).toBeVisible();
  await expect(
    eventsButton(C).locator(".space-action-badge"),
    "Cy is not going",
  ).toHaveCount(0);

  // ---- Bea takes her answer back: the badge goes with no reload.
  await rpc(
    "chat.v1.ChatService/SetEventResponse",
    { messageId: quizId, response: "EVENT_RESPONSE_UNSPECIFIED" },
    tokens.bea,
  );
  await expect(eventsButton(B).locator(".space-action-badge")).toHaveCount(0);
  await expect(eventsButton(B)).toHaveAttribute(
    "aria-label",
    "Events, 2 coming up",
  );
});

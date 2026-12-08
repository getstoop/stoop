import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import pg from "pg";
import {
  acceptDialog,
  channelLink,
  expect,
  reload,
  seed,
  signIn,
  test,
} from "./lib";

// Editing, cancelling and deleting an event, and Add to calendar
// (STOOP-647). Bea plans the events and is a plain member; Ada owns the
// space, so she moderates. Bea edits the title (the card changes for Ada
// with no line) and the time (a change line), may cancel but not delete
// her upcoming event, and once it is cancelled Ada sees it struck
// through. Ada deletes an upcoming event of Bea's. Add to calendar offers
// three ways, and the file it downloads holds the title and the card's
// own id. Who may do what is core/eventEdit.test.ts; the links and the
// file's text, core/eventCalendar.test.ts.

const BASE = process.env.STOOP_E2E_BASE_URL ?? "http://localhost:8091";
const DB =
  process.env.STOOP_E2E_DATABASE_URL ??
  "postgres://stoop:stoop@localhost:5440/stoop?sslmode=disable";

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

// Tomorrow at hour in the page's own zone, as an instant.
const tomorrowAt = (page: Page, hour: number) =>
  page.evaluate((at) => {
    const now = new Date();
    return new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
      at,
    ).toISOString();
  }, hour);

// Bea's event in the channel, in person, tomorrow at six in the evening.
async function plan(
  page: Page,
  token: string,
  channelId: string,
  title: string,
): Promise<string> {
  const { message } = await rpc(
    "chat.v1.ChatService/CreateEvent",
    {
      channelId,
      title,
      details: "Bring a book.",
      startsAt: await tomorrowAt(page, 18),
      place: { address: "The library" },
    },
    token,
  );
  return message.id;
}

// Tomorrow's day button and month, as the date picker names them.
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

const card = (page: Page, title: string) =>
  page.locator(".event-row", { hasText: title });

// The labels of a card's ⋮ menu, which is then closed again.
async function menuOf(page: Page, row: Locator): Promise<string[]> {
  await row.hover();
  await row.getByRole("button", { name: "More event actions" }).click();
  const items = page.locator(".dots-menu").getByRole("menuitem");
  await items.first().waitFor();
  const labels = (await items.allTextContents()).map((text) => text.trim());
  await page.keyboard.press("Escape");
  await expect(page.locator(".dots-menu")).toHaveCount(0);
  return labels;
}

async function pick(page: Page, row: Locator, item: string) {
  await row.hover();
  await row.getByRole("button", { name: "More event actions" }).click();
  await page
    .locator(".dots-menu")
    .getByRole("menuitem", { name: item, exact: true })
    .click();
}

test("events: edited, cancelled, deleted and added to a calendar", async ({
  browser,
}) => {
  const { tokens, channels, suffix } = await seed({ channels: ["general"] });
  const A = await (await browser.newContext()).newPage();
  const B = await (
    await browser.newContext({ acceptDownloads: true })
  ).newPage();
  await signIn(A, tokens.ada);
  await signIn(B, tokens.bea);
  const bookId = await plan(B, tokens.bea, channels.general, "Book club");
  await plan(B, tokens.bea, channels.general, "Board games");
  await channelLink(A, "general").click();
  await channelLink(B, "general").click();
  const changeLines = A.locator('.event-line-row[data-line="changed"]');

  // ---- What each may do: Bea edits and cancels, but does not delete
  // her upcoming event; Ada, who moderates, cancels and deletes it.
  const mine = card(B, "Book club");
  await expect(mine).toBeVisible();
  expect(await menuOf(B, mine)).toEqual([
    "Edit event",
    "Copy link",
    "Cancel event",
  ]);
  const theirs = card(A, "Book club");
  expect(await menuOf(A, theirs)).toEqual([
    "Copy link",
    "Report message",
    "Cancel event",
    "Delete event",
  ]);

  // ---- A new title: the card changes for Ada, and no line is posted.
  await mine.hover();
  await mine.getByRole("button", { name: "Edit event" }).click();
  const form = B.getByRole("dialog", { name: "Edit event" });
  const title = form.getByRole("textbox", { name: "Title" });
  await expect(title).toHaveValue("Book club");
  await expect(form.getByRole("textbox", { name: "Place" })).toHaveValue(
    "The library",
  );
  await title.fill("Reading club");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  const reading = card(A, "Reading club");
  await expect(reading).toBeVisible();

  // ---- A new time: a line in the channel says so.
  const edited = card(B, "Reading club");
  await edited.hover();
  await edited.getByRole("button", { name: "Edit event" }).click();
  await expect(form).toBeVisible();
  await pickTomorrow(
    B,
    form.getByRole("button", { name: "Starts" }),
    "8:00 PM",
  );
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect(changeLines).toHaveCount(1);
  await expect(changeLines.locator(".event-line-head")).toContainText(
    `Event changed by bea${suffix}`,
  );
  await expect(changeLines.locator(".event-line-body")).toContainText(
    /Reading club is now .*8:00/,
  );
  await expect(reading).toContainText("8:00");

  // ---- A save that changes nothing just closes.
  await edited.hover();
  await edited.getByRole("button", { name: "Edit event" }).click();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);

  // ---- Add to calendar: three ways, and a file with the title and the
  // card's own id.
  await reading.getByRole("button", { name: "Add to calendar" }).click();
  const menu = A.getByRole("menu", { name: "Add to calendar" });
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Google Calendar",
    "Outlook",
    "Download file",
  ]);
  const google = menu.getByRole("menuitem", { name: "Google Calendar" });
  await expect(google).toHaveAttribute(
    "href",
    /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&text=Reading%20club&/,
  );
  await expect(google).toHaveAttribute("target", "_blank");
  await expect(menu.getByRole("menuitem", { name: "Outlook" })).toHaveAttribute(
    "href",
    /^https:\/\/outlook\.live\.com\/calendar\//,
  );
  const downloading = A.waitForEvent("download");
  await menu.getByRole("menuitem", { name: "Download file" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("reading-club.ics");
  const path = await download.path();
  const text = await readFile(path, "utf8");
  expect(text).toContain("SUMMARY:Reading club\r\n");
  expect(text).toContain(`UID:event-${bookId}@stoop\r\n`);
  expect(text).toContain("SEQUENCE:2\r\n");
  expect(text).toContain("LOCATION:The library\r\n");
  // Closed from inside, by a choice or by Escape, the menu gives focus
  // back to its button.
  const calendar = reading.getByRole("button", { name: "Add to calendar" });
  await expect(calendar).toBeFocused();
  await calendar.click();
  await google.focus();
  await A.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(calendar).toBeFocused();

  // ---- Bea cancels it: Ada sees it struck through, with no answers.
  await pick(B, edited, "Cancel event");
  await expect(B.locator(".modal[data-dialog]")).toContainText(
    "everyone going is told",
  );
  await acceptDialog(B);
  await expect(reading.locator(".event-badge")).toHaveText("Cancelled");
  await expect(reading).toContainText(`Cancelled by bea${suffix}`);
  await expect(reading.getByRole("button", { name: "Going" })).toHaveCount(0);
  await expect(
    reading.getByRole("button", { name: "Add to calendar" }),
  ).toHaveCount(0);
  const cancelLine = A.locator('.event-line-row[data-line="cancelled"]');
  await expect(cancelLine.locator(".event-line-head")).toContainText(
    `Event cancelled by bea${suffix}`,
  );
  await expect(cancelLine.locator(".event-line-body")).toContainText(
    "Reading club",
  );
  // Cancelled, it deletes like any message for her.
  expect(await menuOf(B, edited)).toEqual(["Copy link", "Delete event"]);

  // ---- Ada deletes Bea's upcoming event: gone for both, with nobody
  // told.
  const games = card(A, "Board games");
  await pick(A, games, "Delete event");
  await expect(A.locator(".modal[data-dialog]")).toContainText(
    "Nobody is told",
  );
  await acceptDialog(A);
  await expect(games).toHaveCount(0);
  await expect(card(B, "Board games")).toHaveCount(0);
});

test("events: taking the end away from a live event says why it can't", async ({
  browser,
}) => {
  const { tokens, channels } = await seed({ channels: ["general"] });
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.bea);
  await plan(B, tokens.bea, channels.general, "Long lunch");
  // Started 90 minutes ago, ending in two hours: without its end it
  // would have ended half an hour ago.
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    await client.query(
      `UPDATE scheduled_events
          SET starts_at = date_trunc('minute', now()) - interval '90 minutes',
              ends_at = date_trunc('minute', now()) + interval '2 hours'
        WHERE message_id IN (SELECT id FROM messages WHERE content = 'Long lunch')`,
    );
  } finally {
    await client.end();
  }
  await channelLink(B, "general").click();
  await reload(B);
  const lunch = card(B, "Long lunch");
  await expect(lunch.locator(".event-badge")).toHaveText("Happening now");
  await lunch.hover();
  await lunch.getByRole("button", { name: "Edit event" }).click();
  const form = B.getByRole("dialog", { name: "Edit event" });
  await form.getByRole("button", { name: "Remove end time" }).click();
  const addEnd = form.getByRole("button", { name: "Add an end time" });
  await form.getByRole("button", { name: "Save" }).click();
  await expect(
    form.getByText(
      "Without an end time this event would already be over. Add a later end.",
    ),
  ).toBeVisible();
  await expect(addEnd, "focus goes where the problem is").toBeFocused();
  await expect(form, "nothing was sent").toBeVisible();
});

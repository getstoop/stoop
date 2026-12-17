import type { Page } from "@playwright/test";
import { createPersonalToken } from "../e2e/seed.mjs";
import {
  channelLink,
  expect,
  focus,
  say,
  seed,
  sendMessage,
  signIn,
  test,
} from "./lib";

// Only the app reads (docs/architecture/messaging.md → Reads and unreads):
// a post through a person's own token reads nothing for them, and their
// own post from the app is read by the marker the server moved and told
// every tab about before the post itself.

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

const badge = (p: Page, name: string) =>
  channelLink(p, name).locator(".channel-badge");

test("a post through the person's own token reads nothing", async ({
  browser,
}) => {
  const { tokens, ids, suffix, channels } = await seed();
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await channelLink(A, "random").click();
  await expect(channelLink(A, "random")).toHaveClass(/active/);
  const script = await createPersonalToken(tokens.ada, [
    "PERMISSION_MESSAGES_READ",
    "PERMISSION_MESSAGES_POST",
  ]);

  // The token's post alone makes #general unread for A, and opening it
  // clears that.
  await sendMessage(script.secret, channels.general, "posted by a script");
  await expect(
    channelLink(A, "general"),
    "the token's post is unread for its own person",
  ).toHaveClass(/unread/);
  await focus(A);
  await channelLink(A, "general").click();
  await expect(channelLink(A, "general")).not.toHaveClass(/unread/);
  await channelLink(A, "random").click();
  await expect(channelLink(A, "random")).toHaveClass(/active/);

  // A mention waiting for A stays red and bold after A's token posts.
  await sendMessage(
    tokens.bea,
    channels.general,
    `<@u:${ids.ada}:ada${suffix}> the gate`,
  );
  await expect(badge(A, "general"), "the mention counts").toHaveText("1");
  await sendMessage(script.secret, channels.general, "another script post");
  await expect(channelLink(A, "general")).toHaveClass(/unread/);
  await expect(
    badge(A, "general"),
    "the token read nothing: still red",
  ).toHaveText("1");
  await expect(
    A.locator(".space-rail-list .pill-badge"),
    "and the space pill",
  ).toHaveText("1");

  // Opening the channel in the app reads both.
  await focus(A);
  await channelLink(A, "general").click();
  await expect(badge(A, "general"), "opening clears the red").toHaveCount(0);
  await expect(channelLink(A, "general")).not.toHaveClass(/unread/);
  await expect(A.locator(".space-rail-list .pill-badge")).toHaveCount(0);
});

test("a post from the app is never unread in another tab", async ({
  browser,
}) => {
  const { tokens, ids } = await seed();
  const context = await browser.newContext();
  const A = await context.newPage();
  await signIn(A, tokens.ada);
  await channelLink(A, "general").click();
  await expect(channelLink(A, "general")).toHaveClass(/active/);
  // A second tab of A's, in another channel, records every class #general's
  // row ever has, so a flash of unread between two events is caught.
  const other = await context.newPage();
  await signIn(other, tokens.ada);
  await channelLink(other, "random").click();
  await expect(channelLink(other, "random")).toHaveClass(/active/);
  await other.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __generalClasses: string[] }).__generalClasses =
      seen;
    const link = [...document.querySelectorAll(".channel-link")].find((row) =>
      row.textContent?.includes("general"),
    );
    if (!link) throw new Error("no #general row");
    new MutationObserver(() => seen.push(link.className)).observe(link, {
      attributes: true,
      attributeFilter: ["class"],
    });
  });

  // A third tab, away from the space, holds no channel list: whether its
  // space pill dots is the server's has_unread. It records each time the
  // dot comes or goes.
  const away = await context.newPage();
  await signIn(away, tokens.ada, "/profile");
  await away.locator(".space-rail-list a.space-pill").first().waitFor();
  await away.evaluate(() => {
    const changes: string[] = [];
    (window as unknown as { __dotChanges: string[] }).__dotChanges = changes;
    const rail = document.querySelector(".space-rail-list");
    if (!rail) throw new Error("no space rail");
    let dotted = !!rail.querySelector(".pill-dot");
    new MutationObserver(() => {
      const now = !!rail.querySelector(".pill-dot");
      if (now !== dotted) changes.push(now ? "dot" : "clear");
      dotted = now;
    }).observe(rail, { childList: true, subtree: true });
  });

  await focus(A);
  await say(A, "from the app");
  await expect(
    A.locator(".message-content", { hasText: "from the app" }),
  ).toBeVisible();
  // A direct message from Bea after A's post: one socket delivers in
  // order, so once its badge shows in a tab, the post's events have all
  // landed there too.
  const { directMessage } = await rpc(
    "chat.v1.ChatService/OpenDirectMessage",
    { userIds: [ids.ada] },
    tokens.bea,
  );
  await sendMessage(tokens.bea, directMessage.channel.id, "psst");
  for (const page of [other, away]) {
    await expect(page.locator(".space-pill.dms .pill-badge")).toHaveText("1");
  }
  const flashed = await other.evaluate(() =>
    (window as unknown as { __generalClasses: string[] }).__generalClasses.some(
      (name) => name.includes("unread"),
    ),
  );
  expect(flashed, "#general never went bold in the other tab").toBe(false);
  await expect(channelLink(other, "general")).not.toHaveClass(/unread/);
  expect(
    await away.evaluate(
      () => (window as unknown as { __dotChanges: string[] }).__dotChanges,
    ),
    "the space dot never came for A's own post",
  ).toEqual([]);
});

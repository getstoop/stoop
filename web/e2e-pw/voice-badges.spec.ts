import type { Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  expect,
  focus,
  hasVoice,
  joinVoiceRoom,
  seed,
  sendMessage,
  signIn,
  test,
} from "./lib";

// The room's unread mark on the stage's chat button.
const chatMark = (p: Page, mark: string) =>
  p.locator(`.stage-bar button[aria-label^="Show chat"] ${mark}`);
// The chat button, by the start of its name.
const chatButton = (p: Page) =>
  p.locator('.stage-bar button[aria-label^="Show chat"]');

// A call as the token's account, for what seed() does not do.
async function rpc(proc: string, body: unknown, token: string) {
  const res = await fetch(`${BASE}/stoop.${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${proc}: ${res.status} ${await res.text()}`);
  return res.json();
}

// A voice room's chat badges like a text channel (STOOP-712): a mention
// there bolds the room's row and counts on it and on the space pill, live;
// on the room's stage with its chat hidden the chat is not being read, so
// what arrives still counts, and the stage's chat button wears the room's
// mark (the count, else a dot, nothing while muted); showing the chat
// reads it and clears them all. Voice rooms need a running LiveKit, so the spec skips itself without one.
test("a voice room's chat badges and reads like a channel", async ({
  browser,
  request,
}) => {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );
  test.setTimeout(120_000);
  const { suffix, tokens, ids } = await seed({ channels: ["general"] });
  const mentionBea = `<@u:${ids.bea}:bea${suffix}>`;

  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await A.locator(".channel-add.voice").click();
  await A.getByLabel("Voice channel name").fill("lounge");
  await A.getByRole("button", { name: "Create", exact: true }).click();
  const loungeId =
    await A.locator(".voice-channel").getAttribute("data-channel-id");
  if (!loungeId) throw new Error("the voice room has no id");

  // B keeps the room's chat hidden (the stage bar's choice, kept per
  // browser), set before the app reads it.
  const contextB = await browser.newContext({
    permissions: ["camera", "microphone"],
  });
  await contextB.addInitScript(() =>
    localStorage.setItem("stoop.voiceChatHidden", "1"),
  );
  const B = await contextB.newPage();
  await signIn(B, tokens.bea);
  await B.locator(".composer .rich-editor-content").waitFor();
  const row = (p: Page) => p.locator(".voice-channel .channel-link.voice");
  const rowBadge = (p: Page) => row(p).locator(".channel-badge");
  const spaceBadge = (p: Page) => p.locator(".space-rail-list .pill-badge");

  await sendMessage(tokens.ada, loungeId, `${mentionBea} in the lounge`);
  await expect(row(B), "the room's row goes bold").toHaveClass(/\bunread\b/);
  await expect(rowBadge(B), "the room's row counts the mention").toHaveText(
    "1",
  );
  await expect(spaceBadge(B), "and so does the space pill").toHaveText("1");

  // On the stage with the chat hidden: the room's page is open (its row
  // opens it, not joined) and has attention, but its timeline is not on
  // screen.
  await row(B).click();
  await expect(B.locator(".voice-stage.not-joined")).toBeVisible();
  await expect(B.locator(".side-panel"), "the chat stays hidden").toHaveCount(
    0,
  );
  await B.mouse.move(640, 360);
  await focus(B);
  await sendMessage(tokens.ada, loungeId, `${mentionBea} still there?`);
  await expect(
    rowBadge(B),
    "a mention arriving while the chat is hidden counts",
  ).toHaveText("2");
  // Nothing should read it now; an assertion that nothing happens has to
  // wait rather than poll.
  await B.waitForTimeout(1_500);
  await expect(rowBadge(B), "the hidden chat is not read").toHaveText("2");
  await expect(spaceBadge(B)).toHaveText("2");
  await expect(row(B)).toHaveClass(/\bunread\b/);
  await expect(
    chatMark(B, ".pill-badge"),
    "the chat button counts what the hidden chat holds",
  ).toHaveText("2");
  await expect(chatButton(B), "and its name says so").toHaveAttribute(
    "aria-label",
    "Show chat, 2 unread mentions",
  );

  // Showing the chat puts its timeline on screen, which reads it.
  await B.getByRole("button", { name: "Show chat" }).click();
  await expect(B.locator(".side-panel")).toBeVisible();
  await focus(B);
  await expect(rowBadge(B), "reading the chat clears the row").toHaveCount(0);
  await expect(spaceBadge(B), "and the space pill").toHaveCount(0);
  await expect(row(B)).not.toHaveClass(/\bunread\b/);
  await expect(
    B.locator(".stage-bar .pill-badge, .stage-bar .pill-dot"),
  ).toHaveCount(0);

  // Hidden again, a plain message is a dot on the button, not a count.
  await B.getByRole("button", { name: "Hide chat" }).click();
  await expect(B.locator(".side-panel")).toHaveCount(0);
  await sendMessage(tokens.ada, loungeId, "just chatting");
  await expect(row(B)).toHaveClass(/\bunread\b/);
  await expect(chatMark(B, ".pill-dot"), "unread: a dot").toHaveCount(1);
  await expect(chatMark(B, ".pill-badge")).toHaveCount(0);
  await expect(chatButton(B)).toHaveAttribute(
    "aria-label",
    "Show chat, unread messages",
  );

  // Muted, the room marks nothing, on its row or the button.
  await rpc(
    "chat.v1.ChatService/SetChannelMuted",
    { channelId: loungeId, muted: true },
    tokens.bea,
  );
  await expect(row(B)).not.toHaveClass(/\bunread\b/);
  await expect(
    B.locator(".stage-bar .pill-badge, .stage-bar .pill-dot"),
    "muted: no mark",
  ).toHaveCount(0);
  await expect(chatButton(B)).toHaveAttribute("aria-label", "Show chat");
});

// Moving from one room to another with the chat hidden: in the lounge,
// open the den and press Join voice. The den's page has its stage from
// the first render, so its chat is never the pane for a moment, and a
// mention waiting there stays until the chat is shown.
test("moving to another room leaves its chat unread while hidden", async ({
  browser,
  request,
}) => {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );
  test.setTimeout(120_000);
  const { suffix, tokens, ids } = await seed({ channels: ["general"] });
  const mentionBea = `<@u:${ids.bea}:bea${suffix}>`;

  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  const roomIds: Record<string, string> = {};
  for (const name of ["lounge", "den"]) {
    await A.locator(".channel-add.voice").click();
    await A.getByLabel("Voice channel name").fill(name);
    await A.getByRole("button", { name: "Create", exact: true }).click();
    const id = await A.locator(".voice-channel", {
      hasText: name,
    }).getAttribute("data-channel-id");
    if (!id) throw new Error(`the voice room ${name} has no id`);
    roomIds[name] = id;
  }

  const contextB = await browser.newContext({
    permissions: ["camera", "microphone"],
  });
  await contextB.addInitScript(() =>
    localStorage.setItem("stoop.voiceChatHidden", "1"),
  );
  const B = await contextB.newPage();
  await signIn(B, tokens.bea);
  await B.locator(".composer .rich-editor-content").waitFor();
  const row = (name: string) =>
    B.locator(".voice-channel", { hasText: name }).locator(
      ".channel-link.voice",
    );
  const denBadge = row("den").locator(".channel-badge");

  // In the lounge, its chat hidden, with a mention waiting in the den.
  await joinVoiceRoom(B, "lounge");
  await expect(B.locator(".voice-bar strong")).toHaveText("Voice connected", {
    timeout: 15_000,
  });
  await sendMessage(tokens.ada, roomIds.den, `${mentionBea} in the den`);
  await expect(denBadge, "the den counts the mention").toHaveText("1");

  // Straight from the lounge to the den.
  await focus(B);
  await joinVoiceRoom(B, "den");
  await expect(B.locator(".voice-stage")).toBeVisible();
  await B.mouse.move(640, 360);
  await focus(B);
  // The bar names the den once the switch is through, and says connected
  // for it, not for the lounge it left.
  await expect(B.locator(".voice-bar-where")).toHaveText(/^den\b/, {
    timeout: 15_000,
  });
  await expect(B.locator(".voice-bar strong")).toHaveText("Voice connected", {
    timeout: 15_000,
  });
  await expect(row("den")).toHaveClass(/\bconnected\b/);
  // Nothing should read it; an assertion that nothing happens waits.
  await B.waitForTimeout(1_500);
  await expect(denBadge, "the den's hidden chat is not read").toHaveText("1");
  await expect(B.locator(".space-rail-list .pill-badge")).toHaveText("1");
  await expect(chatMark(B, ".pill-badge")).toHaveText("1");
  await expect(chatButton(B)).toHaveAttribute(
    "aria-label",
    "Show chat, 1 unread mention",
  );

  await B.getByRole("button", { name: "Show chat" }).click();
  await expect(B.locator(".side-panel")).toBeVisible();
  await focus(B);
  await expect(denBadge, "showing the chat reads it").toHaveCount(0);

  // A mention in a thread reply that stays in its thread counts on the
  // row without making the room unread; the button counts it as the row
  // does.
  const root = (await sendMessage(tokens.ada, roomIds.den, "thread root")) as {
    message: { id: string };
  };
  await expect(row("den"), "the root, on screen, is read").not.toHaveClass(
    /\bunread\b/,
  );
  await B.getByRole("button", { name: "Hide chat" }).click();
  await rpc(
    "chat.v1.ChatService/SendMessage",
    {
      channelId: roomIds.den,
      content: `${mentionBea} in the thread`,
      threadRootId: root.message.id,
    },
    tokens.ada,
  );
  await expect(denBadge, "the row counts the thread's mention").toHaveText("1");
  await expect(row("den")).not.toHaveClass(/\bunread\b/);
  await expect(chatMark(B, ".pill-badge"), "and so does the button").toHaveText(
    "1",
  );
});

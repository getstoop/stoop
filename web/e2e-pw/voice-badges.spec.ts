import type { Page } from "@playwright/test";
import {
  expect,
  focus,
  hasVoice,
  seed,
  sendMessage,
  signIn,
  test,
} from "./lib";

// A voice room's chat badges like a text channel (STOOP-712): a mention
// there bolds the room's row and counts on it and on the space pill, live;
// on the room's stage with its chat hidden the chat is not being read, so
// what arrives still counts; showing the chat reads it and clears both.
// Joining needs a running LiveKit, so the spec skips itself without one.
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

  // On the stage with the chat hidden: the room's page is open and has
  // attention, but its timeline is not on screen.
  await row(B).click();
  await expect(B.locator(".voice-stage")).toBeVisible();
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

  // Showing the chat puts its timeline on screen, which reads it.
  await B.getByRole("button", { name: "Show chat" }).click();
  await expect(B.locator(".side-panel")).toBeVisible();
  await focus(B);
  await expect(rowBadge(B), "reading the chat clears the row").toHaveCount(0);
  await expect(spaceBadge(B), "and the space pill").toHaveCount(0);
  await expect(row(B)).not.toHaveClass(/\bunread\b/);
});

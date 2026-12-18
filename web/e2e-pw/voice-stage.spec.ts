import type { Browser, Page } from "@playwright/test";
import {
  expect,
  hasVoice,
  joinVoiceRoom,
  reload,
  seed,
  sendMessage,
  signIn,
  test,
  voiceRoom,
} from "./lib";

// A voice room's page before joining (STOOP-723): its row opens the room
// and joins nothing; the stage shows who is in it from Stoop's own
// roster, never their video, with Join voice; an empty room says so;
// hanging up or reloading mid-call comes back to that stage; and a link
// to a message in the room's chat lands on it in the side panel. Voice
// rooms need a running LiveKit, so the spec skips itself without one.

declare global {
  interface Window {
    __captures: number;
  }
}

// A browser whose page counts every capture it opens and records every
// way into voice: the join's RPC and LiveKit's socket.
async function watchedPage(browser: Browser, hideChat = false) {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 800 },
    permissions: ["camera", "microphone"],
  });
  await context.addInitScript((hidden) => {
    window.__captures = 0;
    const getUserMedia = MediaDevices.prototype.getUserMedia;
    MediaDevices.prototype.getUserMedia = function (
      this: MediaDevices,
      constraints?: MediaStreamConstraints,
    ) {
      window.__captures++;
      return getUserMedia.call(this, constraints);
    };
    if (hidden) localStorage.setItem("stoop.voiceChatHidden", "1");
  }, hideChat);
  const page = await context.newPage();
  const voiceCalls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("JoinVoiceChannel"))
      voiceCalls.push(request.url());
  });
  page.on("websocket", (socket) => {
    if (socket.url().includes("/livekit")) voiceCalls.push(socket.url());
  });
  return { page, voiceCalls };
}

const captures = (page: Page) => page.evaluate(() => window.__captures);

async function makeRoom(page: Page, name: string): Promise<string> {
  await page.locator(".channel-add.voice").click();
  await page.getByLabel("Voice channel name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const id = await voiceRoom(page, name).getAttribute("data-channel-id");
  if (!id) throw new Error(`the voice room ${name} has no id`);
  return id;
}

const barLabels = (page: Page) =>
  page
    .locator(".stage-bar button")
    .evaluateAll((buttons) =>
      buttons.map(
        (button) =>
          button.getAttribute("aria-label") ?? button.textContent ?? "",
      ),
    );

test("a room's row opens its stage without joining", async ({
  browser,
  request,
}) => {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );
  test.setTimeout(150_000);
  const { suffix, tokens } = await seed({ channels: ["general"] });
  const ada = `ada${suffix}`;

  const { page: A, voiceCalls: callsA } = await watchedPage(browser);
  await signIn(A, tokens.ada);
  const loungeId = await makeRoom(A, "lounge");

  // An empty room: its row opens it, and nothing joins.
  const row = voiceRoom(A).locator(".channel-link.voice");
  await expect(row, "the row offers to open the room").toHaveAttribute(
    "title",
    "Open lounge",
  );
  await row.click();
  await expect(A).toHaveURL(new RegExp(`/c/${loungeId}$`));
  const stage = A.locator(".voice-stage");
  await expect(stage, "the stage shows, not joined").toHaveClass(
    /\bnot-joined\b/,
  );
  await expect(stage.locator(".stage-status")).toHaveText("Nobody's here yet");
  await expect(stage.locator(".stage-tile")).toHaveCount(0);
  await expect(
    A.locator(".side-panel-title"),
    "the chat is in the side panel",
  ).toHaveText("Chat");
  await expect(
    A.locator(".channel-view .message-list"),
    "…never the pane",
  ).toHaveCount(0);
  await expect(A.locator(".channel-header .join-voice")).toHaveCount(0);
  expect(await barLabels(A), "the bar: Join voice, chat, full screen").toEqual([
    "Join voice",
    "Hide chat",
    "Full screen",
  ]);
  // Nothing moves for longer than the bar's idle time, and it has not
  // faded: a "has not happened", so it waits rather than polls.
  await A.mouse.move(0, 0);
  await A.waitForTimeout(3_500);
  await expect(A.locator(".stage-bar.idle"), "the bar stays").toHaveCount(0);
  await expect(A.locator(".voice-bar"), "not in a call").toHaveCount(0);
  await expect(A.locator(".voice-participant")).toHaveCount(0);
  expect(callsA, "nothing asked to join voice").toEqual([]);
  expect(await captures(A), "no device opened").toBe(0);

  // Join voice joins.
  await A.locator(".stage-bar .stage-join").click();
  await expect(A.locator(".voice-bar strong")).toHaveText("Voice connected", {
    timeout: 15_000,
  });
  await expect(stage).toHaveClass(/\btiles-only\b/);
  await expect(stage).not.toHaveClass(/\bnot-joined\b/);

  // B opens the room A is in: A's tile from the roster, muted, with no
  // video, no ring, and Join voice; B is in no call and opened nothing.
  const { page: B, voiceCalls: callsB } = await watchedPage(browser);
  await signIn(B, tokens.bea);
  await voiceRoom(B).locator(".channel-link.voice").click();
  const stageB = B.locator(".voice-stage.not-joined");
  await expect(stageB.locator(".stage-tile")).toHaveCount(1);
  const tile = stageB.locator(".stage-tile");
  await expect(tile.locator(".tile-label")).toHaveText(ada);
  await expect(tile.locator(".tile-muted"), "A joined muted").toHaveCount(1);
  await expect(stageB.locator(".stage-bar .stage-join")).toBeVisible();

  // A's camera and a deafen show as marks, never as video.
  await A.locator('.voice-bar button[aria-label="Turn camera on"]').click();
  await A.locator('.voice-bar [aria-label="Deafen"]').click();
  await expect(tile.locator('.tile-flag[title="Camera on"]')).toHaveCount(1);
  await expect(tile.locator('.tile-flag[title="Deafened"]')).toHaveCount(1);
  await expect(A.locator(".voice-stage video")).toHaveCount(1);
  // Give a picture time to arrive; none may.
  await B.waitForTimeout(1_500);
  await expect(stageB.locator("video"), "no video before joining").toHaveCount(
    0,
  );
  await expect(stageB.locator(".stage-tile.speaking")).toHaveCount(0);
  await expect(
    B.locator(".voice-participant .member-name"),
    "B is not listed in the room",
  ).toHaveText([ada]);
  expect(callsB, "B asked to join nothing").toEqual([]);
  expect(await captures(B), "B opened no device").toBe(0);
  await A.locator('.voice-bar [aria-label="Undeafen"]').click();
  await A.locator('.voice-bar button[aria-label="Turn camera off"]').click();

  // Hanging up comes back to the room's stage, not joined, chat beside
  // it; with A gone the room is empty for both.
  await A.locator('.voice-bar [aria-label="Disconnect"]').click();
  await expect(A.locator(".voice-bar")).toHaveCount(0);
  await expect(stage).toHaveClass(/\bnot-joined\b/);
  await expect(stage.locator(".stage-status")).toHaveText("Nobody's here yet");
  await expect(A.locator(".side-panel-title")).toHaveText("Chat");
  await expect(B.locator(".voice-stage .stage-status")).toHaveText(
    "Nobody's here yet",
  );

  // Reloading mid-call ends the call, and the page shows the stage, not
  // joined.
  await joinVoiceRoom(A);
  await expect(A.locator(".voice-bar strong")).toHaveText("Voice connected", {
    timeout: 15_000,
  });
  await reload(A);
  await expect(A).toHaveURL(new RegExp(`/c/${loungeId}$`));
  await expect(A.locator(".voice-bar")).toHaveCount(0);
  await expect(A.locator(".voice-stage")).toHaveClass(/\bnot-joined\b/);
  await expect(A.locator(".voice-stage .stage-join")).toBeVisible();
  await expect(A.locator(".side-panel-title")).toHaveText("Chat");
});

test("a mention in a room's chat opens on it from Activity", async ({
  browser,
  request,
}) => {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );
  test.setTimeout(120_000);
  const { suffix, tokens, ids } = await seed({ channels: ["general"] });

  const { page: A } = await watchedPage(browser);
  await signIn(A, tokens.ada);
  const loungeId = await makeRoom(A, "lounge");

  // The mention, buried under enough chatter that landing on it takes a
  // jump.
  const sent = (await sendMessage(
    tokens.ada,
    loungeId,
    `<@u:${ids.bea}:bea${suffix}> the snacks are in the lounge`,
  )) as { message: { id: string } };
  for (let n = 1; n <= 40; n++) {
    await sendMessage(tokens.ada, loungeId, `chatter ${n}`);
  }

  // B keeps room chats hidden; following the mention shows this one
  // anyway, and leaves the choice as it was.
  const { page: B, voiceCalls } = await watchedPage(browser, true);
  await signIn(B, tokens.bea, "/activity");
  const flashed = B.evaluate(
    (id) =>
      new Promise<boolean>((resolve) => {
        new MutationObserver((changes) => {
          for (const change of changes) {
            const element = change.target as HTMLElement;
            if (element.id === id && element.classList.contains("flash"))
              resolve(true);
          }
        }).observe(document.body, {
          subtree: true,
          attributes: true,
          attributeFilter: ["class"],
        });
        setTimeout(() => resolve(false), 20_000);
      }),
    `msg-${sent.message.id}`,
  );
  await B.locator(
    '.activity-list section[aria-label="Mentions and replies"] .activity-card',
  ).click();
  await expect(B).toHaveURL(new RegExp(`/activity/s/[^/]+/c/${loungeId}`));
  await expect(B.locator(".voice-stage.not-joined")).toBeVisible();
  await expect(B.locator(".side-panel-title")).toHaveText("Chat");
  await expect(
    B.locator(`.side-panel #msg-${sent.message.id}`),
    "the chat lands on the mention",
  ).toBeInViewport();
  expect(await flashed, "…and lights it").toBe(true);
  await expect(
    B.locator(".side-panel .new-divider"),
    "the New messages line is there",
  ).toHaveCount(1);
  expect(
    await B.evaluate(() => localStorage.getItem("stoop.voiceChatHidden")),
    "the reader's hidden choice is kept",
  ).toBe("1");
  expect(voiceCalls, "nothing joined").toEqual([]);

  // A thread opened from the chat and closed again brings the chat back
  // without landing on the mention a second time: no flash, no jump.
  await B.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __flashes: string[] }).__flashes = seen;
    new MutationObserver((changes) => {
      for (const change of changes) {
        const element = change.target as HTMLElement;
        if (element.classList?.contains("flash")) seen.push(element.id);
      }
    }).observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
  });
  const mention = B.locator(`.side-panel #msg-${sent.message.id}`);
  await mention.hover();
  await mention
    .locator('.message-action[aria-label="Reply in thread"]')
    .click();
  await expect(B.locator(".side-panel-title")).toHaveText("Thread");
  await B.locator(".side-panel-close").click();
  await expect(B.locator(".side-panel-title")).toHaveText("Chat");
  await expect(B.locator(".side-panel .message").first()).toBeVisible();
  // Nothing may flash: wait rather than poll.
  await B.waitForTimeout(1_500);
  expect(
    await B.evaluate(
      () => (window as unknown as { __flashes: string[] }).__flashes,
    ),
    "the chat comes back without flashing the mention again",
  ).toEqual([]);
});

import type { Browser, Page } from "@playwright/test";
import {
  expect,
  focus,
  hasVoice,
  joinVoiceRoom,
  pastGate,
  reload,
  seed,
  sendMessage,
  signIn,
  test,
  voiceRoom,
  wheelToBottom,
} from "./lib";

// A voice room's page before joining (STOOP-723): its row opens the room
// and joins nothing; the stage shows who is in it from Stoop's own
// roster, never their video, with the bar and its Join voice floating
// over them; an empty room says so; hanging up or reloading mid-call
// comes back to that stage; and a link to a message in the room's chat
// lands on it in the side panel. Voice rooms need a running LiveKit, so
// the spec skips itself without one.

declare global {
  interface Window {
    __captures: number;
    __flashed: string[];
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
    // Every row that flashes, from the first paint on, and where: the
    // chat in the side panel or the page's own timeline.
    window.__flashed = [];
    new MutationObserver((changes) => {
      for (const change of changes) {
        const element = change.target as HTMLElement;
        if (element.classList?.contains("flash"))
          window.__flashed.push(
            `${element.closest(".side-panel") ? "panel" : "page"}:${element.id}`,
          );
      }
    }).observe(document, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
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
  await expect(
    stage.locator(".stage-bar.centred"),
    "the bar holds the middle of the stage, not its floor",
  ).toBeVisible();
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
  await stage.locator(".stage-join").click();
  await expect(A.locator(".voice-bar strong")).toHaveText("Voice connected", {
    timeout: 15_000,
  });
  await expect(stage).toHaveClass(/\btiles-only\b/);
  await expect(stage).not.toHaveClass(/\bnot-joined\b/);

  // B opens the room A is in: A's tile from the roster, with no video, no
  // ring, and Join voice; B is in no call and opened nothing.
  const { page: B, voiceCalls: callsB } = await watchedPage(browser);
  await signIn(B, tokens.bea);
  await voiceRoom(B).locator(".channel-link.voice").click();
  const stageB = B.locator(".voice-stage.not-joined");
  await expect(stageB.locator(".stage-tile")).toHaveCount(1);
  const tile = stageB.locator(".stage-tile");
  await expect(tile.locator(".tile-label")).toHaveText(ada);
  await expect(stageB.locator(".stage-bar.centred .stage-join")).toBeVisible();

  // B, not in the call, sees who is in it and not how: nothing says that
  // A is muted, deafened or has the camera on, on the tile or in the
  // sidebar.
  await A.locator('.voice-bar button[aria-label="Turn camera on"]').click();
  await A.locator('.voice-bar [aria-label="Deafen"]').click();
  await expect(A.locator(".voice-stage video")).toHaveCount(1);
  await expect(
    A.locator('.voice-participant .voice-flag[title="Deafened"]'),
    "A sees their own state",
  ).toHaveCount(1);
  // Give a mark or a picture time to arrive; none may.
  await B.waitForTimeout(1_500);
  await expect(
    tile.locator(".tile-name svg"),
    "no marks on A's tile before joining",
  ).toHaveCount(0);
  await expect(
    B.locator(".voice-participant .voice-flag"),
    "…nor in the sidebar",
  ).toHaveCount(0);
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

// The room, its mention buried under chatter, for the specs below.
async function roomWithMention(browser: Browser, chatter = 40) {
  const { suffix, tokens, ids, space } = await seed({ channels: ["general"] });
  const { page: A } = await watchedPage(browser);
  await signIn(A, tokens.ada);
  const roomId = await makeRoom(A, "lounge");
  const sent = (await sendMessage(
    tokens.ada,
    roomId,
    `<@u:${ids.bea}:bea${suffix}> the snacks are in the lounge`,
  )) as { message: { id: string } };
  for (let n = 1; n <= chatter; n++) {
    await sendMessage(tokens.ada, roomId, `chatter ${n}`);
  }
  return { tokens, roomId, spaceId: space.id, mentionId: sent.message.id };
}

test("a link to a room's message lands in its chat on a cold load", async ({
  browser,
  request,
}) => {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );
  test.setTimeout(120_000);
  const { tokens, roomId, spaceId, mentionId } = await roomWithMention(browser);

  // The channel list answers late, after the message the link names: the
  // page must not start a timeline before it knows the room is a voice
  // room, or the jump lands in a list that then goes away.
  const { page: B } = await watchedPage(browser);
  await B.route("**/stoop.chat.v1.ChatService/ListChannels", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });
  await signIn(B, tokens.bea, `/s/${spaceId}/c/${roomId}?m=${mentionId}`);
  await pastGate(B);
  await expect(B.locator(".voice-stage.not-joined")).toBeVisible();
  await expect(B.locator(".side-panel-title")).toHaveText("Chat");
  await expect(
    B.locator(".channel-view .message-list"),
    "the chat never took the pane",
  ).toHaveCount(0);
  await expect(B.locator(`.side-panel #msg-${mentionId}`)).toBeInViewport();
  await expect
    .poll(() => B.evaluate(() => window.__flashed), {
      message: "the linked message lights up in the chat",
    })
    .toContain(`panel:msg-${mentionId}`);
  expect(
    await B.evaluate(() => window.__flashed),
    "and never in a timeline of the page's own",
  ).not.toContain(`page:msg-${mentionId}`);
});

test("a full-screen stage covers its chat, and Show chat leaves it", async ({
  browser,
  request,
}) => {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );
  test.setTimeout(120_000);
  const { tokens, roomId } = await roomWithMention(browser);
  const { page: B } = await watchedPage(browser);
  await signIn(B, tokens.bea);
  const row = voiceRoom(B).locator(".channel-link.voice");
  await row.click();
  await expect(B.locator(".side-panel-title")).toHaveText("Chat");
  await focus(B);
  // The chat opens at its New messages line, as a channel does, and the
  // room stays unread until its bottom.
  await wheelToBottom(B, B.locator(".side-panel .message-list"));
  await expect(row, "the chat at its bottom reads the room").not.toHaveClass(
    /\bunread\b/,
  );

  await B.locator('.stage-bar [aria-label="Full screen"]').click();
  await expect
    .poll(() => B.evaluate(() => !!document.fullscreenElement))
    .toBe(true);
  await expect(
    B.locator('.stage-bar [aria-label^="Show chat"]'),
    "full screen, the chat counts as hidden",
  ).toHaveCount(1);
  await sendMessage(tokens.ada, roomId, "anyone there?");
  await expect(row).toHaveClass(/\bunread\b/);
  // Nothing may read it: wait rather than poll.
  await B.waitForTimeout(1_500);
  await expect(row, "the covered chat is not read").toHaveClass(/\bunread\b/);

  await B.locator('.stage-bar [aria-label^="Show chat"]').click();
  await expect
    .poll(() => B.evaluate(() => !!document.fullscreenElement))
    .toBe(false);
  await expect(B.locator(".side-panel-title")).toHaveText("Chat");
  await focus(B);
  await expect(row, "showing the chat reads it").not.toHaveClass(/\bunread\b/);
});

test("opening Activity keeps the place in a room's chat", async ({
  browser,
  request,
}) => {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );
  test.setTimeout(120_000);
  const { tokens, roomId } = await roomWithMention(browser, 120);
  const { page: B } = await watchedPage(browser);
  await signIn(B, tokens.bea);
  await voiceRoom(B).locator(".channel-link.voice").click();
  const list = B.locator(".side-panel .message-list");
  await expect(list.locator(".message").first()).toBeVisible();
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight / 3;
  });
  const atMiddle = () =>
    list.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const y = box.top + box.height / 2;
      const row = [...el.querySelectorAll<HTMLElement>('[id^="msg-"]')].find(
        (r) => {
          const rect = r.getBoundingClientRect();
          return rect.top <= y && rect.bottom > y;
        },
      );
      return row?.id ?? "";
    });
  await expect.poll(atMiddle).not.toBe("");
  const middle = await atMiddle();
  await B.evaluate(() => {
    window.__flashed.length = 0;
  });

  await B.locator(".space-pill.activity").click();
  await expect(B).toHaveURL(new RegExp(`/activity/s/[^/]+/c/${roomId}`));
  await expect(
    B.locator(`.side-panel #${middle}`),
    "the chat comes back at the place",
  ).toBeInViewport();
  expect(
    await B.evaluate(() => window.__flashed),
    "a place kept, not a link: nothing flashed",
  ).toEqual([]);
});

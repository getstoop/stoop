import type { Browser, Page } from "@playwright/test";
import { expect, hasVoice, reload, seed, signIn, test } from "./lib";

// "Remove background noise" in the microphone menu, end to end in
// Chromium with its fake microphone: the section is offered, turning it
// on fetches and starts the model and swaps the microphone that is sent
// for the model's output without publishing anything new, the strength
// is kept and reaches the model, the choice survives a reload, turning
// it off puts back today's capture, and a model that cannot keep up is
// turned off with a note. Needs a running LiveKit, like the voice spec,
// and a build that holds the model (`make denoise-model`).
//
// What this cannot judge is how anything sounds: nothing here listens.
// It checks which track is sent and what was asked of the microphone.

// What the page did with its microphone, recorded by wrappers installed
// before any page script runs. Nothing in the app knows about them.
declare global {
  interface Window {
    __noise: {
      // The audio constraints of every getUserMedia call, in order.
      asked: MediaTrackConstraints[];
      peers: RTCPeerConnection[];
      // The model's worklet nodes, what each told the page and what the
      // page told each.
      nodes: AudioWorkletNode[];
      heard: { type?: string }[];
      told: { strength?: number }[];
      // Set to have the next getUserMedia call fail, once.
      failNext: boolean;
    };
  }
}

const KEY = "stoop.noiseRemoval";
const STRENGTH_KEY = "stoop.noiseRemovalStrength";
// The label Chromium gives a track that comes out of Web Audio.
const PROCESSED = "MediaStreamAudioDestinationNode";

async function micContext(browser: Browser) {
  const context = await browser.newContext({
    permissions: ["camera", "microphone"],
  });
  await context.addInitScript(() => {
    window.__noise = {
      asked: [],
      peers: [],
      nodes: [],
      heard: [],
      told: [],
      failNext: false,
    };
    const getUserMedia = MediaDevices.prototype.getUserMedia;
    MediaDevices.prototype.getUserMedia = function (
      this: MediaDevices,
      constraints?: MediaStreamConstraints,
    ) {
      if (typeof constraints?.audio === "object")
        window.__noise.asked.push(constraints.audio);
      if (window.__noise.failNext) {
        window.__noise.failNext = false;
        return Promise.reject(
          new DOMException("the device is busy", "NotReadableError"),
        );
      }
      return getUserMedia.call(this, constraints);
    };
    const Peer = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Peer {
      constructor(configuration?: RTCConfiguration) {
        super(configuration);
        window.__noise.peers.push(this);
      }
    };
    const WorkletNode = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends WorkletNode {
      constructor(
        context: BaseAudioContext,
        name: string,
        options?: AudioWorkletNodeOptions,
      ) {
        super(context, name, options);
        if (name !== "stoop-denoise") return;
        window.__noise.nodes.push(this);
        this.port.addEventListener("message", (event) =>
          window.__noise.heard.push(event.data),
        );
        const post = this.port.postMessage.bind(this.port);
        this.port.postMessage = (message: { strength?: number }) => {
          window.__noise.told.push(message);
          post(message);
        };
      }
    };
  });
  return context;
}

// The audio the page is sending: one entry per live audio track on a
// sender, with what the browser says of it. The channel count is what
// LiveKit reads to decide whether the mic is stereo; the server's answer
// is not read here, since nothing is negotiated when the model goes on.
const sent = (page: Page) =>
  page.evaluate(() =>
    window.__noise.peers
      .flatMap((peer) =>
        peer.connectionState === "closed" ? [] : peer.getSenders(),
      )
      .flatMap((sender) =>
        sender.track?.kind === "audio" && sender.track.readyState === "live"
          ? [
              {
                label: sender.track.label,
                channels: sender.track.getSettings().channelCount,
              },
            ]
          : [],
      ),
  );

// Whether what is sent is one track straight from the device. Polled:
// between closing one capture and opening the next nothing is sent.
const sendsDevice = async (page: Page) => {
  const tracks = await sent(page);
  return tracks.length === 1 && tracks[0].label !== PROCESSED;
};

// How many audio lines the page has offered: one per audio track ever
// published on a live connection.
const audioLines = (page: Page) =>
  page.evaluate(
    () =>
      window.__noise.peers
        .filter((peer) => peer.connectionState !== "closed")
        .map((peer) => peer.localDescription?.sdp ?? "")
        .join("\n")
        .split("m=audio").length - 1,
  );

// What the microphone was asked for, every time it was opened from the
// given opening on: by the call, and by the menu's level test.
const askedSince = (page: Page, from: number) =>
  page.evaluate(
    (start) =>
      window.__noise.asked.slice(start).map((asked) => ({
        echoCancellation: asked.echoCancellation,
        noiseSuppression: asked.noiseSuppression,
        autoGainControl: asked.autoGainControl,
        voiceIsolation: (asked as { voiceIsolation?: boolean }).voiceIsolation,
      })),
    from,
  );
const timesAsked = (page: Page) =>
  page.evaluate(() => window.__noise.asked.length);

// What the microphone was last asked for.
const lastAsked = async (page: Page) => (await askedSince(page, -1))[0];

const BROWSER_OWN = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  voiceIsolation: true,
};
const MODEL = {
  echoCancellation: true,
  noiseSuppression: false,
  autoGainControl: true,
  voiceIsolation: false,
};

const stored = (page: Page, key: string) =>
  page.evaluate((name) => localStorage.getItem(name), key);

async function join(page: Page) {
  await page.locator(".voice-channel .channel-link.voice").click();
  await expect(page.locator(".voice-bar strong")).toHaveText(
    "Voice connected",
    { timeout: 15_000 },
  );
}

// Signs in, makes a voice channel and joins it.
async function inCall(page: Page, token: string) {
  await signIn(page, token);
  await page.locator(".channel-add.voice").click();
  await page.getByLabel("Voice channel name").fill("lounge");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await join(page);
}

async function openMicMenu(page: Page) {
  await page
    .locator('.voice-bar button[aria-label="Choose microphone"]')
    .click();
  const menu = page.getByRole("dialog", { name: "Microphone" });
  await expect(menu.getByRole("button", { pressed: true })).toHaveCount(1);
  return menu;
}

test("removing background noise: on, strength, reload, off, and falling back", async ({
  browser,
  request,
}) => {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );
  test.skip(
    !(await request.head("/denoise/df_bg.wasm"))
      .headers()
      ["content-type"]?.startsWith("application/wasm"),
    "this build has no noise-removal model (make denoise-model)",
  );
  test.setTimeout(180_000);

  const { tokens } = await seed();
  const context = await micContext(browser);
  const page = await context.newPage();
  await inCall(page, tokens.ada);

  // The section sits after the input level, off, with no slider.
  const menu = await openMicMenu(page);
  const toggle = menu.getByRole("switch", { name: "Remove background noise" });
  const slider = menu.getByRole("slider", { name: "How much noise to remove" });
  await expect(toggle, "the menu offers noise removal, off").not.toBeChecked();
  await expect(menu, "…with what it does").toContainText(
    "Cleans up typing, fans and other noise before your voice is sent. Uses more of this computer.",
  );
  await expect(slider, "off, there is no slider").toHaveCount(0);
  expect(
    await menu.locator(".input-level + .noise-removal").count(),
    "the section follows the input level",
  ).toBe(1);
  await expect(
    menu.getByRole("meter", { name: "Microphone input level" }),
    "the input level is still there",
  ).toBeVisible();
  expect(await lastAsked(page), "the call opened the mic as today").toEqual(
    BROWSER_OWN,
  );
  const before = await sent(page);
  expect(before.length, "one microphone is sent").toBe(1);
  expect(before[0].label, "…straight from the device").not.toBe(PROCESSED);
  const lines = await audioLines(page);

  // On: the menu says it is getting ready, then shows the slider. By
  // then the mic has been reopened without the browser's noise removal
  // and what is sent is the model's output: one track, one channel, on
  // the same publication.
  const sawLoading = menu
    .getByText("Getting ready… This download happens once.")
    .waitFor({ state: "attached", timeout: 30_000 })
    .then(
      () => true,
      () => false,
    );
  await toggle.click();
  await expect(slider, "the model is ready").toBeVisible({ timeout: 30_000 });
  expect(await sawLoading, "the menu said it was getting ready").toBe(true);
  await expect(slider, "the slider starts at the default").toHaveValue("15");
  await expect(menu, "…between Less and More").toContainText("LessMore");
  await expect(menu, "…with what More costs").toContainText(
    "More removes more noise, but your voice can start to sound less natural.",
  );
  await expect
    .poll(() => sent(page), { message: "the model's output is what is sent" })
    .toEqual([{ label: PROCESSED, channels: 1 }]);
  expect(await lastAsked(page), "the mic was reopened for the model").toEqual(
    MODEL,
  );
  expect(await audioLines(page), "nothing new was published").toBe(lines);
  expect(await stored(page, KEY), "the choice is stored").toBe("on");
  expect(
    await page.evaluate(() => window.__noise.heard.map((said) => said.type)),
    "the model's worklet said it started",
  ).toContain("ready");

  // Unmuted, sound runs through the model: its worklet reports once it
  // has cleaned two seconds of the fake microphone's beeps.
  await page.locator('.voice-bar [aria-label="Unmute"]').click();
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          window.__noise.heard.some((said) => said.type === "load"),
        ),
      { message: "the model is cleaning the microphone", timeout: 45_000 },
    )
    .toBe(true);
  // The press on Unmute closed the menu.
  await openMicMenu(page);
  await expect(toggle, "…and keeping up").toBeChecked();

  // The slider is kept and reaches the model.
  await slider.fill("22");
  expect(await stored(page, STRENGTH_KEY), "the strength is stored").toBe("22");
  await expect
    .poll(() => page.evaluate(() => window.__noise.told.at(-1)?.strength), {
      message: "the model was told the new strength",
    })
    .toBe(22);

  // A reload keeps the choice, and the next call starts with it.
  await reload(page);
  await join(page);
  await expect
    .poll(() => sent(page), {
      message: "after a reload the call sends the model's output again",
      timeout: 30_000,
    })
    .toEqual([{ label: PROCESSED, channels: 1 }]);
  expect(await lastAsked(page), "…from a mic opened for the model").toEqual(
    MODEL,
  );
  // Still muted after the join, so the menu opens the microphone for its
  // level test, and asks for what the call asked for.
  let opened = await timesAsked(page);
  const again = await openMicMenu(page);
  await expect
    .poll(() => askedSince(page, opened), {
      message: "muted, the level test opens the mic as the call has it",
    })
    .toContainEqual(MODEL);
  expect(
    await askedSince(page, opened),
    "…and never with the browser's own noise removal",
  ).not.toContainEqual(BROWSER_OWN);
  const toggleAgain = again.getByRole("switch", {
    name: "Remove background noise",
  });
  const sliderAgain = again.getByRole("slider", {
    name: "How much noise to remove",
  });
  // Muted, no sound runs through the model, and that must not read as
  // the model having stopped. A "has not happened", so a fixed wait:
  // longer than the page waits on a model that stands still.
  await page.waitForTimeout(4_500);
  await expect(toggleAgain, "the switch is still on").toBeChecked();
  await expect(sliderAgain, "…at the strength chosen").toHaveValue("22");

  // Off: today's capture is back and the device's own track is sent.
  // The level test is reopened to match: from here on nothing asks for
  // the model's capture.
  opened = await timesAsked(page);
  await toggleAgain.click();
  await expect
    .poll(() => sendsDevice(page), {
      message: "off, the microphone itself is sent, still one track",
    })
    .toBe(true);
  await expect
    .poll(() => lastAsked(page), { message: "the mic was reopened as today" })
    .toEqual(BROWSER_OWN);
  expect(await stored(page, KEY), "off is stored").toBe("off");
  await expect(sliderAgain, "the slider is gone").toHaveCount(0);
  await expect
    .poll(async () => (await askedSince(page, opened)).length, {
      message: "the call and the level test both reopened the mic",
    })
    .toBeGreaterThanOrEqual(2);
  expect(
    await askedSince(page, opened),
    "…neither for the model's capture",
  ).not.toContainEqual(MODEL);

  // Falling back. On again, then the model's worklet reports a window in
  // which most frames were late (said here on its port, as the worklet
  // would say it): the model is taken off, the browser's own noise
  // removal is back, the switch is off and stored off, and a note says
  // why. Turning it on again is the retry.
  await toggleAgain.click();
  await expect(sliderAgain, "on again").toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => (await sent(page)).map((track) => track.label))
    .toEqual([PROCESSED]);
  await page.evaluate(() => {
    const node = window.__noise.nodes.at(-1);
    node?.port.dispatchEvent(
      new MessageEvent("message", {
        data: { type: "load", frames: 200, late: 150 },
      }),
    );
  });
  await expect(again, "the menu says why it turned off").toContainText(
    "Turned off because this computer couldn't keep up. Your browser's own noise removal is back on.",
  );
  await expect(toggleAgain, "the switch is off").not.toBeChecked();
  await expect
    .poll(() => sendsDevice(page), {
      message: "the microphone itself is sent again",
    })
    .toBe(true);
  await expect
    .poll(() => lastAsked(page), {
      message: "…opened with the browser's own noise removal",
    })
    .toEqual(BROWSER_OWN);
  expect(await stored(page, KEY), "…and off is stored").toBe("off");
  await toggleAgain.click();
  await expect(sliderAgain, "turning it on again retries").toBeVisible({
    timeout: 30_000,
  });
  await expect(again, "…and the note is gone").not.toContainText(
    "Turned off because",
  );

  // A model whose context stops rendering sends silence and reports
  // nothing. The page notices the clock standing still and falls back
  // the same way. Stopped here by suspending the context, with its
  // resume held so the page cannot start it again.
  await expect
    .poll(async () => (await sent(page)).map((track) => track.label))
    .toEqual([PROCESSED]);
  await page.evaluate(() => {
    const context = window.__noise.nodes.at(-1)?.context as AudioContext;
    context.resume = () => Promise.resolve();
    void context.suspend();
  });
  await expect(again, "a model that stands still is turned off").toContainText(
    "Turned off because this computer couldn't keep up.",
    { timeout: 15_000 },
  );
  await expect
    .poll(() => sendsDevice(page), {
      message: "…and the microphone itself is sent again",
    })
    .toBe(true);
  expect(await stored(page, KEY), "…with off stored").toBe("off");

  // A microphone that will not reopen for the model. LiveKit closes the
  // old capture before it asks for the new one, so the failure leaves
  // the call's track ended; falling back reopens it as today, and the
  // person is heard again.
  await page.evaluate(() => {
    window.__noise.failNext = true;
  });
  await toggleAgain.click();
  await expect(toggleAgain, "a failed reopen turns it off").not.toBeChecked({
    timeout: 30_000,
  });
  await expect(again, "…and says so").toContainText("Turned off because");
  await expect
    .poll(() => sendsDevice(page), {
      message: "…with a live microphone on the call again",
    })
    .toBe(true);
  expect(await lastAsked(page), "…opened as today").toEqual(BROWSER_OWN);

  await context.close();
});

test("without the model's files the microphone menu is as it was", async ({
  browser,
  request,
}) => {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );

  const { tokens } = await seed();
  const context = await micContext(browser);
  // A server built without the model answers its paths with the app's
  // page; the choice is on from an earlier build that had it.
  await context.route("**/denoise/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: "<!doctype html>",
    }),
  );
  await context.addInitScript((key) => localStorage.setItem(key, "on"), KEY);
  const page = await context.newPage();
  await inCall(page, tokens.ada);

  const menu = await openMicMenu(page);
  await expect(
    menu.getByRole("meter", { name: "Microphone input level" }),
    "the input level is there",
  ).toBeVisible();
  // Not there, and not about to be: the files were asked for as the call
  // started, so a fixed wait rather than a poll.
  await page.waitForTimeout(1_000);
  await expect(
    menu.getByText("Remove background noise"),
    "noise removal is not offered",
  ).toHaveCount(0);
  expect(await sendsDevice(page), "the microphone itself is sent").toBe(true);
  expect(await lastAsked(page), "…opened as today").toEqual(BROWSER_OWN);
  expect(await stored(page, KEY), "the stored choice is left alone").toBe("on");

  await context.close();
});

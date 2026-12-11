import type { Browser, Locator, Page } from "@playwright/test";
import { expect, hasVoice, seed, signIn, test } from "./lib";

// "Check camera and microphone", end to end in Chromium with its fake
// camera and microphone: the link ends both device menus and opens the
// dialog; the dialog shows the camera, the two pickers and the input
// level; a test is recorded through the loopback, stopped, and played
// back; Record again, Discard, Done and Escape do what they say; and
// through all of it a second person in the room sees the first as
// muted, who afterwards is as they were, whether they began muted or
// not. Needs a running LiveKit, like the voice spec.
//
// What this cannot judge is how the test sounds: nothing here listens.
// It checks that what was received and played back is not silence, how
// the loopback was negotiated, and what the room was shown.

// What the page did, recorded by wrappers installed before any page
// script runs. Nothing in the app knows about them.
declare global {
  interface Window {
    __check: {
      // Every capture the page opened.
      media: MediaStream[];
      // Every peer connection, with the ICE servers it was made with.
      peers: { peer: RTCPeerConnection; servers: number | null }[];
      // The answers given to connections made with no ICE server at
      // all, which only the loopback is.
      answers: string[];
      // Every buffer the page played: its loudness (RMS), its length in
      // seconds and when it started.
      played: { rms: number; seconds: number; at: number }[];
      // The audio constraints of every getUserMedia call, in order.
      asked: MediaTrackConstraints[];
      // How many noise-removal models the page has started.
      models: number;
      // Every AudioContext the page has made.
      contexts: AudioContext[];
      // While set, no audio worklet module finishes loading and the
      // loopback's connections take no description; calling it lets
      // them through.
      unstall: (() => void) | null;
      stall: () => void;
    };
  }
}

async function checkContext(browser: Browser) {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    permissions: ["camera", "microphone"],
  });
  await context.addInitScript(() => {
    let stalled: Promise<void> | null = null;
    window.__check = {
      media: [],
      peers: [],
      answers: [],
      played: [],
      asked: [],
      models: 0,
      contexts: [],
      unstall: null,
      stall: () => {
        stalled = new Promise((resolve) => {
          window.__check.unstall = () => {
            window.__check.unstall = null;
            stalled = null;
            resolve();
          };
        });
      },
    };
    const addModule = AudioWorklet.prototype.addModule;
    AudioWorklet.prototype.addModule = async function (
      this: AudioWorklet,
      url: string | URL,
      options?: WorkletOptions,
    ) {
      if (stalled) await stalled;
      return addModule.call(this, url, options);
    };
    const Context = window.AudioContext;
    window.AudioContext = class extends Context {
      constructor(options?: AudioContextOptions) {
        super(options);
        window.__check.contexts.push(this);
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
        if (name === "stoop-denoise") window.__check.models += 1;
      }
    };
    const getUserMedia = MediaDevices.prototype.getUserMedia;
    MediaDevices.prototype.getUserMedia = async function (
      this: MediaDevices,
      constraints?: MediaStreamConstraints,
    ) {
      const stream = await getUserMedia.call(this, constraints);
      window.__check.media.push(stream);
      if (typeof constraints?.audio === "object")
        window.__check.asked.push(constraints.audio);
      return stream;
    };
    const Peer = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Peer {
      constructor(configuration?: RTCConfiguration) {
        super(configuration);
        const servers = configuration?.iceServers?.length ?? null;
        window.__check.peers.push({ peer: this, servers });
        if (servers !== 0) return;
        const setRemote = this.setRemoteDescription.bind(this);
        this.setRemoteDescription = async (description) => {
          if (stalled) await stalled;
          if (description.type === "answer")
            window.__check.answers.push(description.sdp ?? "");
          return setRemote(description);
        };
      }
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (
      this: AudioBufferSourceNode,
      when?: number,
      offset?: number,
      duration?: number,
    ) {
      const samples = this.buffer?.getChannelData(0) ?? new Float32Array(0);
      let squares = 0;
      for (const sample of samples) squares += sample * sample;
      window.__check.played.push({
        rms: Math.sqrt(squares / Math.max(1, samples.length)),
        seconds: this.buffer?.duration ?? 0,
        at: performance.now(),
      });
      // Not start.call(this, when, offset, undefined): an undefined
      // duration plays nothing.
      if (duration === undefined) start.call(this, when, offset);
      else start.call(this, when, offset, duration);
    };
  });
  return context;
}

// How many captured audio tracks are still running.
const liveMics = (page: Page) =>
  page.evaluate(
    () =>
      window.__check.media
        .flatMap((stream) => stream.getAudioTracks())
        .filter((track) => track.readyState === "live").length,
  );

// The loopback's connections that are still open.
const openLoopbacks = (page: Page) =>
  page.evaluate(
    () =>
      window.__check.peers.filter(
        ({ peer, servers }) =>
          servers === 0 && peer.connectionState !== "closed",
      ).length,
  );

// Whether the microphone the call sends is switched on: one entry per
// audio track on a sender of the call's own connections. A track that
// is off carries silence, whatever the microphone hears.
const callMicOn = (page: Page) =>
  page.evaluate(() =>
    window.__check.peers
      .filter(
        ({ peer, servers }) =>
          servers !== 0 && peer.connectionState !== "closed",
      )
      .flatMap(({ peer }) => peer.getSenders())
      .flatMap((sender) =>
        sender.track?.kind === "audio" ? [sender.track.enabled] : [],
      ),
  );

// How many bytes of audio the page has sent to the room so far. An open
// microphone sends several thousand a second; a muted one a few, for
// the silence.
const sentToRoom = (page: Page) =>
  page.evaluate(async () => {
    let bytes = 0;
    for (const { peer, servers } of window.__check.peers) {
      if (servers === 0 || peer.connectionState === "closed") continue;
      for (const stat of (await peer.getStats()).values())
        if (stat.type === "outbound-rtp" && stat.kind === "audio")
          bytes += stat.bytesSent ?? 0;
    }
    return bytes;
  });
// More than a muted microphone sends in a test, and less than an open
// one sends in half a second.
const AUDIBLE_BYTES = 2_000;

const played = (page: Page) => page.evaluate(() => window.__check.played);

// The stage tile's muted marker, found by the name on the plate; null
// when there is no such tile.
const tileMuted = (page: Page, name: string) =>
  page.evaluate((want) => {
    const tiles = [...document.querySelectorAll(".stage-tiles .stage-tile")];
    const tile = tiles.find(
      (el) => el.querySelector(".tile-label")?.textContent === want,
    );
    return tile ? tile.querySelector(".tile-muted") !== null : null;
  }, name);

const expectTileMuted = (
  page: Page,
  name: string,
  want: boolean,
  why: string,
) =>
  expect
    .poll(() => tileMuted(page, name), { message: why, timeout: 8_000 })
    .toBe(want);

async function join(page: Page) {
  await page.locator(".voice-channel .channel-link.voice").click();
  await expect(page.locator(".voice-bar strong")).toHaveText(
    "Voice connected",
    { timeout: 15_000 },
  );
}

const DIALOG = "Check camera and microphone";
const checkDialog = (page: Page) => page.getByRole("dialog", { name: DIALOG });

// Opens a device menu from the sidebar's bar and follows the link that
// ends it.
async function openCheck(page: Page, menuName: "Microphone" | "Camera") {
  await page
    .locator(`.voice-bar button[aria-label="Choose ${menuName.toLowerCase()}"]`)
    .click();
  const menu = page.getByRole("dialog", { name: menuName, exact: true });
  const link = menu.getByRole("button", { name: DIALOG });
  await expect(link, `the ${menuName} menu has the link`).toBeVisible();
  expect(
    await menu.evaluate(
      (el) => el.lastElementChild?.querySelector("button")?.textContent,
    ),
    "…as the last thing in it",
  ).toBe(DIALOG);
  await link.click();
  await expect(menu, "the link closes the menu").toHaveCount(0);
  const dialog = checkDialog(page);
  await expect(dialog, "…and opens the dialog").toBeVisible();
  return dialog;
}

// A button that has just changed what it says ignores presses for a
// moment, so a press is made until it lands.
async function press(dialog: Locator, name: string, landed: Locator) {
  await expect(async () => {
    await dialog.getByRole("button", { name, exact: true }).click();
    await expect(landed).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}

// The same, for a press that closes the dialog.
async function pressToClose(dialog: Locator, name: string) {
  await expect(async () => {
    await dialog
      .locator(".modal-actions")
      .getByRole("button", { name, exact: true })
      .click({ timeout: 1_000 });
    await expect(dialog).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}

// What the loopback's sender says its encoder is doing, once sound is
// going across: the codec and its parameters as the browser reports
// them, not as the answer was written.
const loopbackCodec = (page: Page) =>
  page.evaluate(async () => {
    for (const { peer, servers } of window.__check.peers) {
      if (servers !== 0 || peer.connectionState === "closed") continue;
      const stats = await peer.getStats();
      for (const stat of stats.values()) {
        if (stat.type !== "outbound-rtp" || stat.kind !== "audio") continue;
        const codec = stats.get(stat.codecId);
        if (codec)
          return {
            mime: String(codec.mimeType).toLowerCase(),
            fmtp: String(codec.sdpFmtpLine ?? ""),
            channels: codec.channels as number | undefined,
          };
      }
    }
    return null;
  });

// The AudioContexts the page has that are not closed, and how many of
// them are running.
const audioContexts = (page: Page) =>
  page.evaluate(() => {
    const open = window.__check.contexts.filter(
      (context) => context.state !== "closed",
    );
    return {
      open: open.length,
      running: open.filter((context) => context.state === "running").length,
    };
  });

// The page's own shortcut for the mic button, which works behind the
// dialog.
const MUTE_KEYS = "Control+Shift+M";

const buttons = (dialog: Locator) =>
  dialog.locator(".modal-actions button").allTextContents();

// Records a test for a second or more, stops it, and returns once its
// playback has started.
async function recordAndStop(
  page: Page,
  dialog: Locator,
  from: string,
  whileRecording: () => Promise<void> = async () => {},
) {
  const before = (await played(page)).length;
  await press(dialog, from, dialog.getByText(/^Recording 0:0\d$/));
  expect(await buttons(dialog), "recording, the buttons change").toEqual([
    "Discard",
    "Stop",
  ]);
  await expect(
    dialog.getByText("Recording 0:01"),
    "the time so far is shown",
  ).toBeVisible();
  const strip = dialog.getByRole("region", { name: "How you sound to others" });
  await expect(strip, "no playback while recording").toHaveCount(0);
  await whileRecording();
  await press(dialog, "Stop", strip);
  await expect
    .poll(async () => (await played(page)).length, {
      message: "the test plays by itself when the recording stops",
    })
    .toBe(before + 1);
  return strip;
}

test("the camera and microphone check: the dialog, a recorded test, and the room", async ({
  browser,
  request,
}) => {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );
  test.setTimeout(240_000);

  const { suffix, tokens } = await seed();
  const ada = `ada${suffix}`;
  const ctxA = await checkContext(browser);
  const A = await ctxA.newPage();
  await signIn(A, tokens.ada);
  await A.locator(".channel-add.voice").click();
  await A.getByLabel("Voice channel name").fill("lounge");
  await A.getByRole("button", { name: "Create", exact: true }).click();
  await join(A);

  // B is in the room throughout, watching A's tile.
  const ctxB = await checkContext(browser);
  const B = await ctxB.newPage();
  await signIn(B, tokens.bea);
  await join(B);
  await expectTileMuted(B, ada, true, "A joined muted");

  // The link ends the camera menu and opens the dialog; Close closes it.
  let dialog = await openCheck(A, "Camera");
  expect(await buttons(dialog), "ready: Close and Record a test").toEqual([
    "Close",
    "Record a test",
  ]);
  await pressToClose(dialog, "Close");

  // …and the microphone menu, where it comes after everything else.
  const micsBefore = await liveMics(A);
  dialog = await openCheck(A, "Microphone");

  // The camera's picture, the two pickers, the level and the line.
  await expect(dialog.getByText("Your camera")).toBeVisible();
  await expect
    .poll(
      () =>
        dialog
          .locator("video")
          .evaluate((video: HTMLVideoElement) => video.videoWidth),
      { message: "the camera's picture is showing" },
    )
    .toBeGreaterThan(0);
  // The call's camera is off, so this is a capture for the look alone:
  // it is the shape the call would send, in a frame of that shape.
  const picture = await dialog
    .locator("video")
    .evaluate((video: HTMLVideoElement) => {
      const frame = video.parentElement?.getBoundingClientRect();
      return {
        sent: video.videoWidth / video.videoHeight,
        frame: frame ? frame.width / frame.height : 0,
        fit: getComputedStyle(video).objectFit,
      };
    });
  expect(
    picture.sent,
    "the preview is opened as the call's camera is",
  ).toBeCloseTo(16 / 9, 2);
  expect(picture.frame, "…in a 16:9 frame").toBeCloseTo(16 / 9, 2);
  expect(picture.fit, "…that never distorts it").toBe("cover");
  const cameraPick = dialog.getByRole("combobox", { name: "Camera" });
  const micPick = dialog.getByRole("combobox", { name: "Microphone" });
  await expect(cameraPick, "the camera picker").toBeEnabled();
  await expect(micPick, "the microphone picker").toBeEnabled();
  expect(
    await micPick.locator("option").count(),
    "…listing the fake microphones",
  ).toBeGreaterThan(0);
  expect(
    await cameraPick.locator("option").count(),
    "…and the fake camera",
  ).toBeGreaterThan(0);
  await expect(
    dialog.getByRole("meter", { name: "Microphone input level" }),
    "the input level",
  ).toBeVisible();
  await expect(dialog.getByText("Input level")).toBeVisible();
  await expect(
    dialog.getByText("Only you can see and hear this."),
  ).toBeVisible();

  // A test from muted: recorded, stopped, played back by itself.
  const strip = await recordAndStop(A, dialog, "Record a test", async () => {
    await expect
      .poll(
        () =>
          dialog
            .getByRole("meter", { name: "Microphone input level" })
            .getAttribute("aria-valuenow")
            .then(Number),
        { message: "recording, the meter shows what the test is sending" },
      )
      .toBeGreaterThan(0);
    await expect
      .poll(() => loopbackCodec(A), {
        message: "the loopback's encoder is Opus, skipping silence, in mono",
      })
      .toMatchObject({ mime: "audio/opus" });
    const codec = await loopbackCodec(A);
    expect(codec?.fmtp, "…skipping silence").toContain("usedtx=1");
    expect(codec?.fmtp, "…in mono").not.toContain("stereo=1");
  });
  expect(await buttons(dialog), "listening back").toEqual([
    "Record again",
    "Done",
  ]);
  const first = (await played(A)).at(-1);
  expect(
    first?.rms,
    "what the far end received is not silence",
  ).toBeGreaterThan(0.001);
  expect(first?.seconds, "…and is about as long as the test").toBeGreaterThan(
    1,
  );
  expect(first?.seconds).toBeLessThan(15.1);
  const answers = await A.evaluate(() => window.__check.answers);
  expect(answers.length, "the loopback was negotiated once").toBe(1);
  const opus = /a=fmtp:(\d+) (.*)/.exec(
    answers[0]
      .split("\r\n")
      .find((line) => line.startsWith("a=fmtp:") && line.includes("usedtx")) ??
      "",
  );
  expect(opus?.[2], "the loopback skips silence, as the call does").toContain(
    "usedtx=1",
  );
  expect(opus?.[2], "…in mono").not.toContain("stereo=1");
  expect(
    /^m=audio \d+ \S+ (\d+)/m.exec(answers[0])?.[1],
    "…with RED first among the codecs",
  ).toBe(/a=rtpmap:(\d+) red\//.exec(answers[0])?.[1]);
  expect(
    await A.evaluate(() =>
      window.__check.peers
        .filter(({ servers }) => servers === 0)
        .map(({ peer }) => peer.getConfiguration().iceServers?.length ?? 0),
    ),
    "the loopback has no ICE server to ask",
  ).toEqual([0, 0]);
  await expect
    .poll(() => openLoopbacks(A), {
      message: "the loopback is closed once the test is in memory",
    })
    .toBe(0);

  // The menu's link is still there behind the dialog; reaching it
  // again changes nothing.
  await A.evaluate(() => {
    document
      .querySelector<HTMLElement>(
        '.voice-bar button[aria-label="Choose microphone"]',
      )
      ?.click();
  });
  const behind = A.getByRole("dialog", { name: "Microphone", exact: true });
  await behind
    .getByRole("button", { name: DIALOG })
    .evaluate((link: HTMLElement) => link.click());
  await expect(behind, "the link closed its menu again").toHaveCount(0);
  await expect(checkDialog(A), "still one dialog").toHaveCount(1);
  await expect(strip, "…with its test").toBeVisible();

  // It plays to its end; Play plays it again, Pause pauses it.
  const bar = strip.getByRole("progressbar", { name: "Playback" });
  await expect(strip.getByRole("button", { name: "Play" })).toBeVisible({
    timeout: 20_000,
  });
  await strip.getByRole("button", { name: "Play" }).click();
  await expect(strip.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect
    .poll(async () => (await played(A)).length, { message: "it plays again" })
    .toBe(2);
  expect((await played(A)).at(-1)?.rms, "…the same recording").toBe(first?.rms);
  await strip.getByRole("button", { name: "Pause" }).click();
  await expect(strip.getByRole("button", { name: "Play" })).toBeVisible();
  await expect(bar, "the bar says how long the test is").toHaveAttribute(
    "aria-valuemax",
    /^[1-9]\d*$/,
  );
  await expect(strip).toContainText(/0:0\d \/ 0:0\d/);
  await expectTileMuted(B, ada, true, "B still sees A muted");

  // Record again starts over; Discard throws it away.
  await press(dialog, "Record again", dialog.getByText(/^Recording 0:0\d$/));
  await expect(strip, "the old test is gone").toHaveCount(0);
  await press(
    dialog,
    "Discard",
    dialog.getByRole("button", { name: "Record a test" }),
  );
  await expect(dialog.getByText(/^Recording/)).toHaveCount(0);
  await expect(strip).toHaveCount(0);

  // Done closes. A began muted and is muted still; nothing is left open.
  await recordAndStop(A, dialog, "Record a test");
  await pressToClose(dialog, "Done");
  await expect(
    A.locator('.voice-bar [aria-label="Unmute"]'),
    "A was muted before the test and is muted after",
  ).toBeVisible();
  await expectTileMuted(B, ada, true, "…to B as well");
  await expect
    .poll(() => liveMics(A), { message: "the test's microphone is closed" })
    .toBe(micsBefore);
  expect(await openLoopbacks(A), "…and its connections").toBe(0);

  // From unmuted: the test mutes A to the room while it records and
  // plays, and unmutes them afterwards.
  await A.locator('.voice-bar [aria-label="Unmute"]').click();
  await expectTileMuted(B, ada, false, "A unmutes");
  await expect
    .poll(() => callMicOn(A), { message: "A's microphone is sent" })
    .toEqual([true]);
  const open = await sentToRoom(A);
  await expect
    .poll(async () => (await sentToRoom(A)) - open, {
      message: "…the fake microphone's sound with it",
    })
    .toBeGreaterThan(AUDIBLE_BYTES);
  dialog = await openCheck(A, "Microphone");
  await expectTileMuted(B, ada, false, "opening the dialog mutes nobody");
  await press(dialog, "Record a test", dialog.getByText(/^Recording 0:0\d$/));
  const recording = await sentToRoom(A);
  await expectTileMuted(B, ada, true, "recording, B sees A muted");
  expect(await callMicOn(A), "…and the call's microphone is off").toEqual([
    false,
  ]);
  await expect(dialog.getByText("Recording 0:02")).toBeVisible();
  const before = (await played(A)).length;
  await press(
    dialog,
    "Stop",
    dialog.getByRole("region", { name: "How you sound to others" }),
  );
  await expect
    .poll(async () => (await played(A)).length, { message: "it plays back" })
    .toBe(before + 1);
  expect(
    (await played(A)).at(-1)?.rms,
    "an unmuted start records sound too",
  ).toBeGreaterThan(0.001);
  expect(await tileMuted(B, ada), "playing back, B still sees A muted").toBe(
    true,
  );
  expect(await callMicOn(A), "…with the call's microphone off").toEqual([
    false,
  ]);
  expect(
    (await sentToRoom(A)) - recording,
    "two seconds of recording and the start of its playback sent the room no sound",
  ).toBeLessThan(AUDIBLE_BYTES);
  await pressToClose(dialog, "Done");
  await expect(A.locator('.voice-bar [aria-label="Mute"]')).toBeVisible();
  await expectTileMuted(B, ada, false, "afterwards A is unmuted again");
  await expect
    .poll(() => callMicOn(A), { message: "…and sent again" })
    .toEqual([true]);

  // Unmuting is still possible behind the dialog, by the mic button's
  // shortcut. Doing it while listening back ends the test at once, and A
  // stays unmuted.
  dialog = await openCheck(A, "Microphone");
  const again = await recordAndStop(A, dialog, "Record a test");
  await expectTileMuted(B, ada, true, "a third test, muted again");
  await A.keyboard.press(MUTE_KEYS);
  await expect(again, "unmuting ends the test").toHaveCount(0);
  expect(await buttons(dialog), "…back at the start").toEqual([
    "Close",
    "Record a test",
  ]);
  await expectTileMuted(B, ada, false, "…and A is unmuted, as they chose");
  // The next test mutes all the same: nothing of it reaches the room.
  await expect
    .poll(() => callMicOn(A), { message: "A's microphone is sent" })
    .toEqual([true]);
  await press(dialog, "Record a test", dialog.getByText(/^Recording 0:0\d$/));
  const second = await sentToRoom(A);
  await expectTileMuted(B, ada, true, "the next test mutes A again");
  expect(await callMicOn(A), "…the call's microphone is off").toEqual([false]);
  await expect(dialog.getByText("Recording 0:02")).toBeVisible();
  expect(
    (await sentToRoom(A)) - second,
    "…and the room is sent no sound",
  ).toBeLessThan(AUDIBLE_BYTES);
  // Unmuting mid-recording ends that one too.
  await A.keyboard.press(MUTE_KEYS);
  await expect(
    dialog.getByText(/^Recording/),
    "unmuting mid-recording ends the test",
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Record a test" }),
  ).toBeVisible();
  await expectTileMuted(B, ada, false, "…and A stays unmuted");
  await expect
    .poll(() => openLoopbacks(A), { message: "…with nothing left open" })
    .toBe(0);
  // A mute A makes themselves is theirs: closing does not undo it.
  await A.keyboard.press(MUTE_KEYS);
  await expectTileMuted(B, ada, true, "A mutes themselves");
  await pressToClose(dialog, "Close");
  await expect(
    A.locator('.voice-bar [aria-label="Unmute"]'),
    "closing leaves A muted, as they chose",
  ).toBeVisible();
  // Not about to change: a fixed wait, since nothing would be polled for.
  await A.waitForTimeout(500);
  expect(await tileMuted(B, ada), "…to the room as well").toBe(true);
  await A.keyboard.press(MUTE_KEYS);
  await expectTileMuted(B, ada, false, "A unmutes for what follows");
  // Closing while a test's loopback is still connecting closes its
  // connections at once, not when they have connected (here, never).
  dialog = await openCheck(A, "Microphone");
  await A.evaluate(() => window.__check.stall());
  await dialog
    .getByRole("button", { name: "Record a test", exact: true })
    .click();
  await expect
    .poll(() => openLoopbacks(A), {
      message: "the test's loopback is connecting",
    })
    .toBe(2);
  await pressToClose(dialog, "Close");
  await expect
    .poll(() => openLoopbacks(A), {
      message: "closing mid-connect closes the loopback",
      timeout: 3_000,
    })
    .toBe(0);
  await A.evaluate(() => window.__check.unstall?.());
  await expectTileMuted(B, ada, false, "…and A is unmuted again");

  // Escape mid-recording is a way out like any other.
  dialog = await openCheck(A, "Microphone");
  await press(dialog, "Record a test", dialog.getByText(/^Recording 0:0\d$/));
  await expectTileMuted(B, ada, true, "recording again, muted again");
  await A.keyboard.press("Escape");
  await expect(checkDialog(A), "Escape closes the dialog").toHaveCount(0);
  await expectTileMuted(B, ada, false, "…and A is unmuted again");
  await expect(A.locator('.voice-bar [aria-label="Mute"]')).toBeVisible();
  await expect
    .poll(() => openLoopbacks(A), { message: "nothing of the test is left" })
    .toBe(0);
  await expect
    .poll(() => liveMics(A), { message: "…its microphone included" })
    .toBe(micsBefore);

  await ctxA.close();
  await ctxB.close();
});

test("the recorded test runs the noise-removal model when the call does", async ({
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
  const context = await checkContext(browser);
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await page.locator(".channel-add.voice").click();
  await page.getByLabel("Voice channel name").fill("lounge");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await join(page);
  const micsBefore = await liveMics(page);

  // The dialog has the menu's section, on the same stored choice: on
  // here is on for the call.
  const dialog = await openCheck(page, "Microphone");
  const toggle = dialog.getByRole("switch", {
    name: "Remove background noise",
  });
  const slider = dialog.getByRole("slider", {
    name: "How much noise to remove",
  });
  await expect(
    toggle,
    "the dialog offers noise removal, off",
  ).not.toBeChecked();
  await toggle.click();
  await expect(slider, "the call's model is ready").toBeVisible({
    timeout: 30_000,
  });
  expect(
    await page.evaluate(() => localStorage.getItem("stoop.noiseRemoval")),
    "the choice is the stored one",
  ).toBe("on");
  expect(
    await page.evaluate(() => window.__check.models),
    "the call runs one model",
  ).toBe(1);

  // A test opens the microphone as the call now has it and runs a model
  // of its own; the choice holds still meanwhile.
  const opened = await page.evaluate(() => window.__check.asked.length);
  let contexts = { open: 0, running: 0 };
  await recordAndStop(page, dialog, "Record a test", async () => {
    await expect(toggle, "recording, the switch holds still").toBeDisabled();
    await expect(slider, "…and the slider").toBeDisabled();
    contexts = await audioContexts(page);
  });
  // The call's playback, its meter and its model, the cues, the test and
  // the test's model; the dialog's own meter has let its go.
  expect(
    contexts.open,
    "a test with the model keeps the page's audio contexts few",
  ).toBeLessThanOrEqual(6);
  expect(
    contexts.running,
    "…and the test's, its model's and the call's model's are running",
  ).toBeGreaterThanOrEqual(3);
  expect(
    await page.evaluate(() => window.__check.models),
    "the test ran a model of its own",
  ).toBe(2);
  const asked = await page.evaluate(
    (from) =>
      window.__check.asked.slice(from).map((constraints) => ({
        noiseSuppression: constraints.noiseSuppression,
        echoCancellation: constraints.echoCancellation,
        autoGainControl: constraints.autoGainControl,
      })),
    opened,
  );
  expect(
    asked.length,
    "the microphone was opened for the test",
  ).toBeGreaterThan(0);
  // The test's own capture and, at most, the level test's: a call that
  // reopened its microphone over the test's would have asked again.
  expect(
    asked.length,
    "…and the call did not reopen its own because of it",
  ).toBeLessThanOrEqual(2);
  for (const constraints of asked)
    expect(
      constraints,
      "…without the browser's own noise removal, as the call has it",
    ).toEqual({
      noiseSuppression: false,
      echoCancellation: true,
      autoGainControl: true,
    });
  const recorded = (await played(page)).at(-1);
  expect(recorded?.seconds, "a test was recorded and played").toBeGreaterThan(
    1,
  );
  await expect(toggle, "listening back, the switch works again").toBeEnabled();

  // Closing while the next test's model is still starting lets its
  // microphone go at once, not when the model has started (here, never).
  await page.evaluate(() => window.__check.stall());
  const held = await liveMics(page);
  await press(
    dialog,
    "Record again",
    dialog.getByRole("button", { name: "Record a test", exact: true }),
  );
  await expect
    .poll(() => liveMics(page), {
      message: "the next test opens its microphone and waits for its model",
    })
    .toBe(held + 1);
  await pressToClose(dialog, "Close");
  await expect
    .poll(() => liveMics(page), {
      message: "closing mid-start closes the test's microphone",
      timeout: 3_000,
    })
    .toBe(micsBefore);
  expect(
    await page.evaluate(() => window.__check.models),
    "…while its model had still not started",
  ).toBe(2);
  await page.evaluate(() => window.__check.unstall?.());
  const menu = page.getByRole("dialog", { name: "Microphone", exact: true });
  await page
    .locator('.voice-bar button[aria-label="Choose microphone"]')
    .click();
  await expect(
    menu.getByRole("switch", { name: "Remove background noise" }),
    "the menu's switch is the same choice",
  ).toBeChecked();

  await context.close();
});

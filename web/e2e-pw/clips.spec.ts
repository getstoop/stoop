import type { Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  acceptDialog,
  COMPOSER,
  channelLink,
  expect,
  hasVoice,
  rowByText,
  seed,
  signIn,
  test,
} from "./lib";

// Voice clips (STOOP-566, STOOP-567): record one in the composer from
// Chrome's fake microphone (the launch args are in playwright.config.ts),
// see it among the composer's files, send it, see both members get a
// message with the voice clip player, and play it. The stored type and
// the clip fields on the message are direct measurements the page does
// not show.
//
// Which file comes out depends on the browser: AAC in MP4 (.m4a) where
// it has an AAC encoder, WAV where it has not, which a Linux CI build of
// Chromium may not. Both are the feature working, so the checks take
// either.

test("clips: recording a voice clip and sending it", async ({ browser }) => {
  const { tokens, channels } = await seed({ channels: ["general"] });

  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await expect(A.locator(COMPOSER)).toBeVisible();
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.bea);
  await expect(B.locator(COMPOSER)).toBeVisible();

  const upload = A.waitForResponse((response) =>
    response.url().endsWith("/files/upload"),
  );

  // --- record
  await A.getByRole("button", { name: "Record a voice clip" }).click();
  const strip = A.locator(".composer .recorder-strip");
  await expect(strip, "the strip shows while recording").toBeVisible();
  await expect(strip, "the limit is shown").toContainText("10:00 max");
  // Typing still works under the strip, but nothing sends.
  await A.locator(COMPOSER).click();
  await A.keyboard.type("listen to this");
  await expect(
    A.locator(".composer").getByRole("button", { name: "Send" }),
    "nothing can be sent while recording",
  ).toHaveAttribute("aria-disabled", "true");
  // At least two seconds: a probe can miss the second it first shows.
  await expect(
    strip.getByRole("timer"),
    "the time counts up past two seconds",
  ).toHaveText(/^0:0[2-9]$/);

  // --- stop: a pending clip, uploaded with its clip fields
  await strip.getByRole("button", { name: "Stop" }).click();
  await expect(strip, "the strip goes on Stop").toHaveCount(0);
  await expect(
    A.locator(COMPOSER),
    "focus goes to the words after Stop",
  ).toBeFocused();
  const pending = A.locator(".attachment-strip .pending-clip");
  await expect(
    pending.locator(".waveform-bars > span"),
    "the pending clip draws its 64 bars",
  ).toHaveCount(64);
  await expect(
    A.locator(".attachment-strip .pending-clip.ready"),
    "the clip uploads at once",
  ).toBeVisible();
  await expect(
    pending.getByRole("button", { name: "Play voice clip" }),
  ).toBeVisible();

  const uploaded = (await (await upload).json()) as {
    name: string;
    contentType: string;
  };
  expect(uploaded.name, "the file is named as a voice clip").toMatch(
    /^Voice clip \d{4}-\d\d-\d\d \d\d\.\d\d\.(m4a|wav)$/,
  );
  // Stored as sound, whatever the container sniffed as.
  expect(uploaded.contentType, "the clip is stored as audio").toMatch(
    /^audio\//,
  );

  // --- send
  await A.locator(".composer").getByRole("button", { name: "Send" }).click();
  await expect(
    A.locator(".attachment-strip"),
    "the pending strip clears after send",
  ).toHaveCount(0);
  for (const page of [A, B]) {
    const row = page.locator(".message", {
      has: page.locator(".message-content", { hasText: "listen to this" }),
    });
    const player = row.locator(".attachment-voice");
    await expect(
      player.getByRole("button", { name: "Play voice clip" }),
      "the message has the voice clip player",
    ).toBeVisible();
    await expect(
      row.locator(".attachment-audio"),
      "a voice clip is not drawn as an ordinary audio file",
    ).toHaveCount(0);
    await expect(
      player.locator(".waveform-bars > span"),
      "the player draws the clip's 64 bars",
    ).toHaveCount(64);
    await expect(
      player.locator(".clip-player-time"),
      "the player shows the clip's length before it is played",
    ).toHaveText(/^0:00 \/ 0:0[2-9]$/);
    await expect(
      player.getByRole("slider"),
      "the bars are a slider, in seconds",
    ).toHaveAttribute("aria-valuetext", /^0 seconds of [2-9]$/);
    // The recording's header holds its real length too.
    await expect
      .poll(
        () =>
          player
            .locator("audio")
            .evaluate((element: HTMLAudioElement) => element.duration),
        { message: "the sent clip's file has a length" },
      )
      .toBeGreaterThan(1.5);
  }

  // --- play and pause, on the other member's page
  const player = B.locator(".attachment-voice");
  const audio = player.locator("audio");
  // The clip is a few seconds long: looped, it cannot end between two
  // probes.
  await audio.evaluate((element: HTMLAudioElement) => {
    element.loop = true;
  });
  await player.getByRole("button", { name: "Play voice clip" }).click();
  await expect(
    player.getByRole("button", { name: "Pause voice clip" }),
    "the button offers Pause while playing",
  ).toBeVisible();
  await expect
    .poll(
      () =>
        audio.evaluate(
          (element: HTMLAudioElement) =>
            !element.paused && element.played.length > 0,
        ),
      { message: "the clip is playing" },
    )
    .toBe(true);
  await player.getByRole("button", { name: "Playback speed, 1 times" }).click();
  await expect(
    player.getByRole("button", { name: "Playback speed, 1.5 times" }),
  ).toBeVisible();
  await expect
    .poll(
      () => audio.evaluate((element: HTMLAudioElement) => element.playbackRate),
      { message: "the speed button changes the playing clip's rate" },
    )
    .toBe(1.5);
  await expect(
    player.getByRole("link", { name: "Download voice clip" }),
    "a sent clip can be downloaded",
  ).toHaveAttribute("download", /^Voice clip /);
  await player.getByRole("button", { name: "Pause voice clip" }).click();
  await expect(
    player.getByRole("button", { name: "Play voice clip" }),
    "the button offers Play again once paused",
  ).toBeVisible();
  expect(
    await audio.evaluate((element: HTMLAudioElement) => element.paused),
    "the clip is paused",
  ).toBe(true);

  // The upload's clip fields reached the message: read straight from
  // the server.
  const listed = await fetch(`${BASE}/stoop.chat.v1.ChatService/ListMessages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${tokens.bea}`,
    },
    body: JSON.stringify({ channelId: channels.general }),
  });
  const { messages } = (await listed.json()) as {
    messages: {
      attachments?: { clip?: string; durationMs?: number; waveform?: string }[];
    }[];
  };
  const clip = messages.flatMap((message) => message.attachments ?? [])[0];
  expect(clip?.clip, "the attachment is a voice clip").toBe("CLIP_KIND_VOICE");
  expect(
    (clip?.durationMs ?? 0) >= 2000 && (clip?.durationMs ?? 0) < 10_000,
    `the attachment carries the clip's length (${clip?.durationMs})`,
  ).toBe(true);
  expect(
    clip?.waveform ?? "",
    "the attachment carries 64 bars, as base64",
  ).toMatch(/^[A-Za-z0-9+/]{86}==$/);
});

test("clips: a refused microphone says so in the composer", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const context = await browser.newContext();
  // The fake devices grant every request, so the refusal is put in the
  // browser's place.
  await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await expect(page.locator(COMPOSER)).toBeVisible();

  await page.getByRole("button", { name: "Record a voice clip" }).click();
  await expect(
    page.locator(".composer .attachment-error"),
    "the refusal is one line in the composer",
  ).toHaveText("Microphone permission was refused.");
  await expect(page.locator(".recorder-strip")).toHaveCount(0);
});

test("clips: a clip whose upload failed survives a send, to try again", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const page = await (await browser.newContext()).newPage();
  await signIn(page, tokens.ada);
  await expect(page.locator(COMPOSER)).toBeVisible();
  // The first upload fails; the ones after reach the server.
  await page.route(
    "**/files/upload",
    (route) => route.fulfill({ status: 502, body: "bad gateway" }),
    { times: 1 },
  );

  await page.getByRole("button", { name: "Record a voice clip" }).click();
  const strip = page.locator(".composer .recorder-strip");
  await expect(strip.getByRole("timer")).toHaveText(/^0:0[1-9]$/);
  await strip.getByRole("button", { name: "Stop" }).click();
  const clip = page.locator(".attachment-strip .pending-clip");
  await expect(clip, "the failed clip says why").toContainText(
    "upload failed (502)",
  );

  await page.keyboard.type("words without the clip");
  await page.keyboard.press("Enter");
  const row = page.locator(".message", {
    has: page.locator(".message-content", {
      hasText: "words without the clip",
    }),
  });
  await expect(row, "the message goes without the clip").toBeVisible();
  await expect(row.locator(".attachment-voice")).toHaveCount(0);
  await expect(clip, "the failed clip is still in the composer").toBeVisible();

  await clip.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.locator(".attachment-strip .pending-clip.ready"),
    "trying again uploads the same recording",
  ).toBeVisible();
});

test("clips: discarding a recording leaves nothing behind", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const page = await (await browser.newContext()).newPage();
  await signIn(page, tokens.ada);
  await expect(page.locator(COMPOSER)).toBeVisible();

  await page.getByRole("button", { name: "Record a voice clip" }).click();
  const strip = page.locator(".composer .recorder-strip");
  await expect(strip.getByRole("timer")).toBeVisible();
  await strip.getByRole("button", { name: "Discard" }).click();
  await expect(strip, "the strip goes on Discard").toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Record a voice clip" }),
    "focus goes back to the microphone after Discard",
  ).toBeFocused();
  await expect(
    page.locator(".attachment-strip"),
    "a discarded recording is not attached",
  ).toHaveCount(0);
  // The microphone is free again: a second recording starts.
  await page.getByRole("button", { name: "Record a voice clip" }).click();
  await expect(strip.getByRole("timer")).toBeVisible();
  await strip.getByRole("button", { name: "Discard" }).click();
  await expect(strip).toHaveCount(0);
});

// Camera clips (STOOP-568) are H.264 and AAC in MP4 or nothing: where
// the browser cannot record that, the camera button is not drawn, and
// there is nothing here to drive. A Chromium built without those
// encoders skips these; Chrome runs them.
async function cameraButton(page: Page) {
  const button = page.getByRole("button", { name: "Record a camera clip" });
  const can = await page.evaluate(() =>
    MediaRecorder.isTypeSupported("video/mp4;codecs=avc1.42E01F,mp4a.40.2"),
  );
  if (!can) {
    await expect(
      button,
      "no camera button where the clip cannot be recorded",
    ).toHaveCount(0);
  }
  test.skip(!can, "this browser cannot record H.264 and AAC in MP4");
  return button;
}

test("clips: recording a camera clip in its dialog and sending it", async ({
  browser,
}) => {
  const { tokens, channels } = await seed({ channels: ["general"] });

  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await expect(A.locator(COMPOSER)).toBeVisible();
  const camera = await cameraButton(A);
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.bea);
  await expect(B.locator(COMPOSER)).toBeVisible();

  const upload = A.waitForResponse((response) =>
    response.url().endsWith("/files/upload"),
  );

  // --- the dialog: the camera's picture and the two pickers
  await camera.click();
  const dialog = A.getByRole("dialog", { name: "Camera clip" });
  await expect(dialog).toBeVisible();
  await expect
    .poll(
      () =>
        dialog
          .locator("video.camera-clip-live")
          .evaluate((element: HTMLVideoElement) => element.videoWidth),
      { message: "the camera's picture shows before recording" },
    )
    .toBeGreaterThan(0);
  await expect(
    dialog.getByLabel("Camera", { exact: true }),
    "a camera is listed",
  ).toBeEnabled();
  await expect(dialog.getByLabel("Microphone")).toBeEnabled();
  await expect(dialog).toContainText(
    "Nothing is sent until you press Send in the message.",
  );
  await expect(
    A.getByRole("button", { name: "Record a voice clip" }),
    "the open dialog is the app's one recording",
  ).toHaveAttribute("aria-disabled", "true");

  // --- record
  const start = dialog.getByRole("button", { name: "Start recording" });
  await expect(start).not.toHaveAttribute("aria-disabled", "true");
  // A double click: its second press must not land on Stop.
  await start.dblclick();
  const badge = dialog.locator(".camera-clip-badge");
  await expect(badge, "the badge shows the limit").toContainText("of 3:00");
  await expect(
    dialog.getByLabel("Camera", { exact: true }),
    "the pickers are disabled while recording",
  ).toBeDisabled();
  // At least two seconds: a probe can miss the second it first shows.
  await expect(
    badge.getByRole("timer"),
    "the time counts up past two seconds",
  ).toHaveText(/^0:0[2-9]$/);

  // --- stop: the clip to look at, then into the message
  // Twice again: the second press must not land on Add to message.
  await dialog.getByRole("button", { name: "Stop" }).dblclick();
  await expect(
    dialog.locator("video.camera-clip-recorded"),
    "the recorded clip takes the picture's place",
  ).toBeVisible();
  await expect(dialog.locator(".camera-clip-length")).toHaveText(
    /^Camera clip, 0:0[2-9]$/,
  );
  await expect(
    A.locator(".attachment-strip"),
    "nothing is attached before Add to message",
  ).toHaveCount(0);
  // A button that has just changed ignores presses for a moment, so a
  // press made the instant it reads Add may need making again.
  await expect(async () => {
    await dialog
      .getByRole("button", { name: "Add to message" })
      .click({ timeout: 1000 });
    await expect(dialog, "the dialog closes").toHaveCount(0, {
      timeout: 1000,
    });
  }).toPass();
  await expect(camera, "focus goes back to the camera button").toBeFocused();
  const pending = A.locator(".attachment-strip .pending-clip.pictured");
  await expect(pending, "the pending clip is named").toContainText(
    "Camera clip",
  );
  await expect(pending.locator(".pending-meta")).toHaveText(/^0:0[2-9]$/);
  await expect(
    A.locator(".attachment-strip .pending-clip.pictured.ready"),
    "the clip uploads at once",
  ).toBeVisible();

  const uploaded = (await (await upload).json()) as {
    name: string;
    contentType: string;
  };
  expect(uploaded.name, "the file is named as a camera clip").toMatch(
    /^Camera clip \d{4}-\d\d-\d\d \d\d\.\d\d\.mp4$/,
  );
  expect(uploaded.contentType, "the clip is stored as MP4 video").toBe(
    "video/mp4",
  );

  // --- send
  await A.locator(COMPOSER).click();
  await A.keyboard.type("look at this");
  await A.locator(".composer").getByRole("button", { name: "Send" }).click();
  await expect(
    A.locator(".attachment-strip"),
    "the pending strip clears after send",
  ).toHaveCount(0);
  for (const page of [A, B]) {
    const row = page.locator(".message", {
      has: page.locator(".message-content", { hasText: "look at this" }),
    });
    const video = row.locator(".attachment-video");
    await expect(
      video.getByRole("button", { name: /^Play / }),
      "the message has the clip as a video",
    ).toBeVisible();
    await expect(
      video.locator(".attachment-video-length"),
      "the video wears the clip's length",
    ).toHaveText(/^0:0[2-9]$/);
    // The recording's header holds its real length too.
    await expect
      .poll(
        () =>
          video
            .locator("video")
            .evaluate((element: HTMLVideoElement) => element.duration),
        { message: "the sent clip's file has a length" },
      )
      .toBeGreaterThan(1.5);
  }

  // The upload's clip fields reached the message: read straight from
  // the server.
  const listed = await fetch(`${BASE}/stoop.chat.v1.ChatService/ListMessages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${tokens.bea}`,
    },
    body: JSON.stringify({ channelId: channels.general }),
  });
  const { messages } = (await listed.json()) as {
    messages: {
      attachments?: { clip?: string; durationMs?: number; waveform?: string }[];
    }[];
  };
  const clip = messages.flatMap((message) => message.attachments ?? [])[0];
  expect(clip?.clip, "the attachment is a camera clip").toBe(
    "CLIP_KIND_CAMERA",
  );
  expect(
    (clip?.durationMs ?? 0) >= 2000 && (clip?.durationMs ?? 0) < 10_000,
    `the attachment carries the clip's length (${clip?.durationMs})`,
  ).toBe(true);
  expect(clip?.waveform ?? "", "a camera clip carries no bars").toBe("");
});

test("clips: closing the camera dialog while recording attaches nothing", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const page = await (await browser.newContext()).newPage();
  await signIn(page, tokens.ada);
  await expect(page.locator(COMPOSER)).toBeVisible();
  const camera = await cameraButton(page);

  await camera.click();
  const dialog = page.getByRole("dialog", { name: "Camera clip" });
  const start = dialog.getByRole("button", { name: "Start recording" });
  // Dimmed until the camera is open; a press before that does nothing.
  await expect(start).not.toHaveAttribute("aria-disabled", "true");
  await start.click();
  await expect(dialog.getByRole("timer")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog, "Escape closes the dialog").toHaveCount(0);
  await expect(
    page.locator(".attachment-strip"),
    "a recording closed away is not attached",
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Record a voice clip" }),
    "the recording is over: another can start",
  ).not.toHaveAttribute("aria-disabled", "true");
  // The camera is free again: the dialog opens on its picture.
  await camera.click();
  await expect
    .poll(
      () =>
        dialog
          .locator("video.camera-clip-live")
          .evaluate((element: HTMLVideoElement) => element.videoWidth),
      { message: "the camera's picture shows again" },
    )
    .toBeGreaterThan(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".attachment-strip")).toHaveCount(0);
});

test("clips: Escape in a thread's camera dialog leaves the thread open", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const context = await browser.newContext();
  // No encoder is needed to open and close the dialog.
  await context.addInitScript(() => {
    MediaRecorder.isTypeSupported = () => true;
  });
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await page.locator(COMPOSER).click();
  await page.keyboard.type("a root for a thread");
  await page.keyboard.press("Enter");
  const root = rowByText(page, "a root for a thread");
  await root.hover();
  await root.locator('.message-action[aria-label="Reply in thread"]').click();
  const panel = page.locator(".side-panel");
  await expect(panel.locator(".composer .rich-editor-content")).toBeVisible();

  await panel.getByRole("button", { name: "Record a camera clip" }).click();
  const dialog = page.getByRole("dialog", { name: "Camera clip" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog, "Escape closes the dialog").toHaveCount(0);
  // Not polled: it is a check that the panel did not go too.
  await page.waitForTimeout(500);
  await expect(panel, "the thread stays open").toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Record a camera clip" }),
    "focus goes back to the thread's camera button",
  ).toBeFocused();
});

test("clips: a refused camera says so in the dialog, which stays open", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const context = await browser.newContext();
  // Nothing is recorded here, so no encoder is needed: the browser is
  // made to say it has one, and this runs where the recording cases skip.
  let asked = 0;
  await context.exposeFunction("countAsk", () => {
    asked++;
  });
  await context.addInitScript(() => {
    MediaRecorder.isTypeSupported = () => true;
    navigator.mediaDevices.getUserMedia = () => {
      (window as unknown as { countAsk: () => void }).countAsk();
      return Promise.reject(
        new DOMException("Permission denied", "NotAllowedError"),
      );
    };
  });
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await expect(page.locator(COMPOSER)).toBeVisible();

  await page.getByRole("button", { name: "Record a camera clip" }).click();
  const dialog = page.getByRole("dialog", { name: "Camera clip" });
  await expect(
    dialog.getByRole("alert"),
    "the refusal is one line in the dialog",
  ).toHaveText("Camera permission was refused.");
  await expect(
    dialog.getByRole("button", { name: "Try again" }),
    "with no camera open, the main button asks again",
  ).toBeVisible();
  await expect(
    dialog.locator("video"),
    "no picture is drawn with no camera",
  ).toHaveCount(0);
  // Not polled: it is a check that nothing more was asked.
  await page.waitForTimeout(1000);
  expect(asked, "listing the devices asks for nothing more").toBe(1);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
});

// Screen recordings (STOOP-569) are H.264 and AAC in MP4 or nothing, as
// camera clips are, at the level a 1080p picture needs. The screen is
// Chrome's fake one, handed over without a picker (playwright.config.ts).
// The case that encodes skips where the browser cannot; the cases after
// it put a stand-in where the encoder would be, so that everything
// around the recording runs everywhere.
const SCREEN_TYPE = "video/mp4;codecs=avc1.640028,mp4a.40.2";

const screenButton = (page: Page) =>
  page.getByRole("button", { name: "Record your screen" });

// The browser says it can record anything, and its recorder writes a
// few bytes at the stop: no encoder is needed for what happens around a
// recording.
function standInRecorder() {
  class StandIn {
    state = "inactive";
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;
    static isTypeSupported() {
      return true;
    }
    start() {
      this.state = "recording";
    }
    stop() {
      if (this.state === "inactive") return;
      this.state = "inactive";
      setTimeout(() => {
        this.ondataavailable?.({
          data: new Blob(["not a real recording"], { type: "video/mp4" }),
        });
        this.onstop?.();
      }, 0);
    }
  }
  (window as unknown as { MediaRecorder: unknown }).MediaRecorder = StandIn;
}

// A press on one of the review's buttons, which ignore presses for a
// moment after the dialog appears. A press that took may close the
// dialog only after this try has given up, and Add changes its words
// meanwhile, so each try first looks whether the dialog has gone.
async function pressUntilClosed(page: Page, name: string) {
  const dialog = page.getByRole("dialog", { name: "Screen recording" });
  await expect(async () => {
    if ((await dialog.count()) === 0) return;
    await dialog.getByRole("button", { name }).click({ timeout: 1000 });
    await expect(dialog).toHaveCount(0, { timeout: 1000 });
  }).toPass();
}

test("clips: recording the screen and sending it", async ({ browser }) => {
  const { tokens, channels } = await seed({ channels: ["general"] });

  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await expect(A.locator(COMPOSER)).toBeVisible();
  const can = await A.evaluate(
    (type) => MediaRecorder.isTypeSupported(type),
    SCREEN_TYPE,
  );
  if (!can) {
    await expect(
      screenButton(A),
      "no screen button where the recording cannot be made",
    ).toHaveCount(0);
  }
  test.skip(!can, "this browser cannot record H.264 and AAC in MP4");
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.bea);
  await expect(B.locator(COMPOSER)).toBeVisible();

  const upload = A.waitForResponse((response) =>
    response.url().endsWith("/files/upload"),
  );

  // --- record: no dialog first, the pill at once
  await screenButton(A).click();
  const pill = A.getByRole("region", { name: "Screen recording" });
  await expect(pill).toContainText("Recording your screen");
  await expect(pill, "the pill names where it is for").toContainText(
    "for #general",
  );
  await expect(pill, "the pill shows the limit").toContainText("of 5:00");
  await expect(
    pill.getByRole("button", { name: "Mute microphone" }),
    "the microphone joins the recording",
  ).toBeVisible();
  // At least two seconds: a probe can miss the second it first shows.
  await expect(
    pill.getByRole("timer"),
    "the time counts up past two seconds",
  ).toHaveText(/^0:0[2-9]$/);

  // --- stop: the clip to look at, then into the message
  await pill.getByRole("button", { name: "Stop" }).click();
  const dialog = A.getByRole("dialog", { name: "Screen recording" });
  await expect(dialog).toBeVisible();
  await expect(pill, "the pill goes when the recording ends").toHaveCount(0);
  await expect(dialog.locator(".camera-clip-length")).toHaveText(
    /^[2-9] seconds, \d+ (KB|MB) · Download$/,
  );
  await expect(
    dialog.getByRole("link", { name: "Download" }),
    "the recording can be saved from the review",
  ).toHaveAttribute("download", /^Screen recording .*\.mp4$/);
  await expect(dialog).toContainText(
    "Nothing is sent until you press Send in the message.",
  );
  await expect
    .poll(
      () =>
        dialog
          .locator("video")
          .evaluate((element: HTMLVideoElement) => element.duration),
      { message: "the review plays the recording, which has a length" },
    )
    .toBeGreaterThan(1.5);
  await expect(
    A.locator(".attachment-strip"),
    "nothing is attached before Add",
  ).toHaveCount(0);
  await pressUntilClosed(A, "Add to message in #general");
  const pending = A.locator(".attachment-strip .pending-clip.pictured");
  await expect(pending, "the pending clip is named").toContainText(
    "Screen recording",
  );
  await expect(pending.locator(".pending-meta")).toHaveText(/^0:0[2-9]$/);
  await expect(
    A.locator(".attachment-strip .pending-clip.pictured.ready"),
    "the clip uploads at once",
  ).toBeVisible();

  const uploaded = (await (await upload).json()) as {
    name: string;
    contentType: string;
  };
  expect(uploaded.name, "the file is named as a screen recording").toMatch(
    /^Screen recording \d{4}-\d\d-\d\d \d\d\.\d\d\.mp4$/,
  );
  expect(uploaded.contentType, "the clip is stored as MP4 video").toBe(
    "video/mp4",
  );

  // --- send
  await A.locator(COMPOSER).click();
  await A.keyboard.type("watch this");
  await A.locator(".composer").getByRole("button", { name: "Send" }).click();
  await expect(
    A.locator(".attachment-strip"),
    "the pending strip clears after send",
  ).toHaveCount(0);
  for (const page of [A, B]) {
    const row = page.locator(".message", {
      has: page.locator(".message-content", { hasText: "watch this" }),
    });
    const video = row.locator(".attachment-video");
    await expect(
      video.getByRole("button", { name: /^Play / }),
      "the message has the recording as a video",
    ).toBeVisible();
    await expect(
      video.locator(".attachment-video-length"),
      "the video wears the recording's length",
    ).toHaveText(/^0:0[2-9]$/);
    await expect
      .poll(
        () =>
          video
            .locator("video")
            .evaluate((element: HTMLVideoElement) => element.duration),
        { message: "the sent recording's file has a length" },
      )
      .toBeGreaterThan(1.5);
  }

  const listed = await fetch(`${BASE}/stoop.chat.v1.ChatService/ListMessages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${tokens.bea}`,
    },
    body: JSON.stringify({ channelId: channels.general }),
  });
  const { messages } = (await listed.json()) as {
    messages: { attachments?: { clip?: string; durationMs?: number }[] }[];
  };
  const clip = messages.flatMap((message) => message.attachments ?? [])[0];
  expect(clip?.clip, "the attachment is a screen recording").toBe(
    "CLIP_KIND_SCREEN",
  );
  expect(
    (clip?.durationMs ?? 0) >= 2000 && (clip?.durationMs ?? 0) < 10_000,
    `the attachment carries the recording's length (${clip?.durationMs})`,
  ).toBe(true);
});

test("clips: a screen recording follows the member and comes back to its composer", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general", "random"] });
  const context = await browser.newContext();
  await context.addInitScript(standInRecorder);
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await channelLink(page, "general").click();
  await expect(page).toHaveURL(/\/c\//);
  await expect(page.locator(COMPOSER)).toBeVisible();
  const origin = page.url();

  await screenButton(page).click();
  const pill = page.getByRole("region", { name: "Screen recording" });
  await expect(pill).toContainText("for #general");
  for (const name of ["Record a voice clip", "Record a camera clip"]) {
    await expect(
      page.getByRole("button", { name }),
      "the screen recording is the app's one recording",
    ).toHaveAttribute("aria-disabled", "true");
  }
  // The words are not held up by a recording that may run for minutes.
  await page.locator(COMPOSER).click();
  await page.keyboard.type("sent while recording");
  await page.keyboard.press("Enter");
  await expect(rowByText(page, "sent while recording")).toBeVisible();

  // --- the microphone's switch
  await pill.getByRole("button", { name: "Mute microphone" }).click();
  await expect(
    pill.getByRole("button", { name: "Unmute microphone" }),
  ).toBeVisible();

  // --- elsewhere: the pill stays, still counting, still the one recording
  await channelLink(page, "random").click();
  await expect(page).not.toHaveURL(origin);
  await expect(page.locator(COMPOSER)).toBeVisible();
  await expect(pill, "the pill survives a channel switch").toContainText(
    "for #general",
  );
  await expect(pill.getByRole("timer")).toHaveText(/^0:(0[2-9]|[1-5]\d)$/);
  await expect(screenButton(page)).toHaveAttribute("aria-disabled", "true");

  // --- stop, away from where it began: the review opens here
  await pill.getByRole("button", { name: "Stop" }).click();
  const dialog = page.getByRole("dialog", { name: "Screen recording" });
  await expect(dialog).toBeVisible();
  await expect(pill).toHaveCount(0);
  await expect(
    screenButton(page),
    "a clip under review is still the app's one recording",
  ).toHaveAttribute("aria-disabled", "true");
  await expect(
    dialog.getByRole("button", { name: "Close" }),
    "the review has no close button",
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  // Not polled: it is a check that the dialog did not close.
  await page.waitForTimeout(700);
  await expect(dialog, "Escape and the scrim keep the review").toBeVisible();
  await expect(page.locator(".attachment-strip")).toHaveCount(0);

  // --- add: back to where it began, into that composer
  await pressUntilClosed(page, "Add to message in #general");
  await expect(page, "Add goes back to the conversation").toHaveURL(origin);
  await expect(
    page.locator(".attachment-strip .pending-clip.pictured"),
    "the clip is among that composer's files",
  ).toContainText("Screen recording");
  await expect(
    page.locator(COMPOSER),
    "focus goes to the words the clip was added to",
  ).toBeFocused();
  await expect(
    screenButton(page),
    "the recording is over: another can start",
  ).not.toHaveAttribute("aria-disabled", "true");
});

test("clips: a thread's screen recording goes back to the thread, not the channel", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general", "random"] });
  const context = await browser.newContext();
  await context.addInitScript(standInRecorder);
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await channelLink(page, "general").click();
  await expect(page).toHaveURL(/\/c\//);
  const origin = page.url();
  await page.locator(COMPOSER).click();
  await page.keyboard.type("a root for a thread");
  await page.keyboard.press("Enter");
  const root = rowByText(page, "a root for a thread");
  await root.hover();
  await root.locator('.message-action[aria-label="Reply in thread"]').click();
  const panel = page.locator(".side-panel");
  await expect(panel.locator(".composer .rich-editor-content")).toBeVisible();

  await panel.getByRole("button", { name: "Record your screen" }).click();
  const pill = page.getByRole("region", { name: "Screen recording" });
  await expect(pill).toContainText("for a thread in #general");

  // --- away from the thread and its channel: it goes on
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel.locator(".composer")).toHaveCount(0);
  await channelLink(page, "random").click();
  await expect(page).not.toHaveURL(origin);
  await expect(pill.getByRole("timer")).toBeVisible();

  await pill.getByRole("button", { name: "Stop" }).click();
  const dialog = page.getByRole("dialog", { name: "Screen recording" });
  await expect(dialog).toBeVisible();

  // --- add: the channel again, and the thread in its panel
  await pressUntilClosed(page, "Add to message in a thread in #general");
  await expect(page).toHaveURL(origin);
  await expect(
    panel.locator(".attachment-strip .pending-clip.pictured"),
    "the thread's composer has the clip",
  ).toContainText("Screen recording");
  await expect(
    page.locator("main .attachment-strip"),
    "the channel's composer does not",
  ).toHaveCount(0);
});

// In a narrow window the side panel is a screen of its own: the page
// behind it is inert, and leaving a page closes it.
test("clips: in a narrow window the pill works over a thread, and Add reopens the thread", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general", "random"] });
  const context = await browser.newContext({
    viewport: { width: 600, height: 800 },
  });
  await context.addInitScript(standInRecorder);
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await expect(page.locator(COMPOSER)).toBeVisible();
  const origin = page.url();
  await page.locator(COMPOSER).click();
  await page.keyboard.type("a root for a thread");
  await page.keyboard.press("Enter");
  const root = rowByText(page, "a root for a thread");
  await root.hover();
  await root.locator('.message-action[aria-label="Reply in thread"]').click();
  const panel = page.locator(".side-panel");
  await expect(panel.locator(".composer .rich-editor-content")).toBeVisible();

  await panel.getByRole("button", { name: "Record your screen" }).click();
  const pill = page.getByRole("region", { name: "Screen recording" });
  await pill.getByRole("button", { name: "Mute microphone" }).click();
  await expect(
    pill.getByRole("button", { name: "Unmute microphone" }),
    "the pill's buttons work while the panel covers the page",
  ).toBeVisible();

  // --- back out of the thread, and on to another channel
  await panel.getByRole("button", { name: "Back" }).click();
  await expect(panel.locator(".composer")).toHaveCount(0);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await channelLink(page, "random").click();
  await expect(page).not.toHaveURL(origin);

  await pill.getByRole("button", { name: "Stop" }).click();
  await expect(
    page.getByRole("dialog", { name: "Screen recording" }),
  ).toBeVisible();
  await pressUntilClosed(page, "Add to message in a thread in #general");
  await expect(page).toHaveURL(new URL(origin).pathname);
  await expect(
    panel.locator(".attachment-strip .pending-clip.pictured"),
    "the thread is open again, with the clip in its composer",
  ).toContainText("Screen recording");
});

// The review is not dismissable, and focus is inside it, which is what
// keeps Escape from the thread's panel: the panel closes on Escape only
// while focus is in the panel. This shows the two together as a member
// meets them; it does not show the panel declining a key it was sent.
test("clips: Escape over a thread's screen review closes neither", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const context = await browser.newContext();
  await context.addInitScript(standInRecorder);
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await page.locator(COMPOSER).click();
  await page.keyboard.type("a root for a thread");
  await page.keyboard.press("Enter");
  const root = rowByText(page, "a root for a thread");
  await root.hover();
  await root.locator('.message-action[aria-label="Reply in thread"]').click();
  const panel = page.locator(".side-panel");
  await expect(panel.locator(".composer .rich-editor-content")).toBeVisible();

  await panel.getByRole("button", { name: "Record your screen" }).click();
  const pill = page.getByRole("region", { name: "Screen recording" });
  await pill.getByRole("button", { name: "Stop" }).click();
  const dialog = page.getByRole("dialog", { name: "Screen recording" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  // Not polled: it is a check that neither closed.
  await page.waitForTimeout(500);
  await expect(dialog, "Escape keeps the review").toBeVisible();
  await expect(panel, "and the thread behind it").toBeVisible();
  await pressUntilClosed(page, "Discard");
  await expect(panel.locator(".attachment-strip")).toHaveCount(0);
});

test("clips: dismissing the screen picker does nothing", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const context = await browser.newContext();
  await context.addInitScript(standInRecorder);
  // The fake screen is handed over without a picker, so the dismissal is
  // put in the browser's place.
  await context.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = () =>
      Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await expect(page.locator(COMPOSER)).toBeVisible();

  await screenButton(page).click();
  await expect(
    screenButton(page),
    "nothing is being recorded: the button is free again",
  ).not.toHaveAttribute("aria-disabled", "true");
  // Not polled: it is a check that nothing appeared.
  await page.waitForTimeout(500);
  await expect(
    page.getByRole("region", { name: "Screen recording" }),
  ).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.locator(".composer .attachment-error"),
    "a dismissed picker is not an error",
  ).toHaveCount(0);
});

test("clips: a system that blocks screen recording says so once", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const context = await browser.newContext();
  await context.addInitScript(standInRecorder);
  // What Chrome answers when the operating system has not let it
  // capture the screen.
  await context.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = () =>
      Promise.reject(
        new DOMException("Permission denied by system", "NotAllowedError"),
      );
  });
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await expect(page.locator(COMPOSER)).toBeVisible();

  await screenButton(page).click();
  const notice = page.locator('.modal[data-dialog="notice"]');
  await expect(notice).toContainText(
    "Your system is blocking screen recording for this browser. Allow it in system settings, then try again.",
  );
  await acceptDialog(page);
  await expect(notice).toHaveCount(0);
  await expect(
    screenButton(page),
    "nothing is being recorded: the button is free again",
  ).not.toHaveAttribute("aria-disabled", "true");
});

// The shared screen, kept where a spec can reach it: to end it as the
// browser's "Stop sharing" does, and to see that it was let go.
function keepShared() {
  const share = navigator.mediaDevices.getDisplayMedia.bind(
    navigator.mediaDevices,
  );
  navigator.mediaDevices.getDisplayMedia = async (options) => {
    const stream = await share(options);
    (window as unknown as { shared: MediaStream }).shared = stream;
    return stream;
  };
}

const sharedLetGo = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { shared: MediaStream }).shared
      .getTracks()
      .every((track) => track.readyState === "ended"),
  );

test("clips: joining a voice room ends a screen recording and keeps it", async ({
  browser,
  request,
}) => {
  test.skip(
    !(await hasVoice(request)),
    "no LiveKit on this instance (make dev-services)",
  );
  const { tokens } = await seed({ channels: ["general"] });
  const context = await browser.newContext();
  await context.addInitScript(standInRecorder);
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await page.locator(".channel-add.voice").click();
  await page.getByLabel("Voice channel name").fill("lounge");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator(".voice-channel .channel-name")).toHaveText(
    "lounge",
  );

  await screenButton(page).click();
  const pill = page.getByRole("region", { name: "Screen recording" });
  await expect(pill.getByRole("timer")).toBeVisible();
  await page.locator(".voice-channel .channel-name").click();
  const dialog = page.getByRole("dialog", { name: "Screen recording" });
  await expect(dialog, "the recording is kept, for review").toBeVisible();
  await expect(pill).toHaveCount(0);
  await pressUntilClosed(page, "Discard");
});

test("clips: signing out lets a screen recording go", async ({ browser }) => {
  const { tokens } = await seed({ channels: ["general"] });
  const context = await browser.newContext();
  await context.addInitScript(standInRecorder);
  await context.addInitScript(keepShared);
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await expect(page.locator(COMPOSER)).toBeVisible();

  await screenButton(page).click();
  const pill = page.getByRole("region", { name: "Screen recording" });
  await expect(pill.getByRole("timer")).toBeVisible();
  await page.locator('.space-rail a[href="/profile"]').click();
  await expect(pill, "the pill follows to the account pages").toBeVisible();
  await page.getByRole("button", { name: "Log out" }).click();
  await acceptDialog(page);
  await expect(page).toHaveURL(/\/login/);
  await expect(pill).toHaveCount(0);
  await expect
    .poll(() => sharedLetGo(page), {
      message: "the screen is let go on signing out",
    })
    .toBe(true);
});

test("clips: stopping the share from the browser keeps the recording, and Discard lets it go", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const context = await browser.newContext();
  await context.addInitScript(standInRecorder);
  await context.addInitScript(keepShared);
  const page = await context.newPage();
  await signIn(page, tokens.ada);
  await expect(page.locator(COMPOSER)).toBeVisible();

  await screenButton(page).click();
  const pill = page.getByRole("region", { name: "Screen recording" });
  await expect(pill.getByRole("timer")).toBeVisible();
  await page.evaluate(() => {
    const { shared } = window as unknown as { shared: MediaStream };
    shared.getVideoTracks()[0].dispatchEvent(new Event("ended"));
  });
  const dialog = page.getByRole("dialog", { name: "Screen recording" });
  await expect(dialog, "the recording is kept, for review").toBeVisible();
  await expect
    .poll(() => sharedLetGo(page), {
      message: "the screen is let go when the recording ends",
    })
    .toBe(true);

  await pressUntilClosed(page, "Discard");
  await expect(page.locator(".attachment-strip")).toHaveCount(0);
  await expect(
    screenButton(page),
    "the recording is over: another can start",
  ).not.toHaveAttribute("aria-disabled", "true");
});

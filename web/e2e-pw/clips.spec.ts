import { BASE } from "../e2e/seed.mjs";
import { COMPOSER, expect, seed, signIn, test } from "./lib";

// Voice clips (STOOP-566): record one in the composer from Chrome's fake
// microphone (the launch args are in playwright.config.ts), see it among
// the composer's files, send it, and see both members get a message with
// an audio attachment. The stored type and the clip fields on the
// message are direct measurements the page does not show.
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
    const audio = row.locator(".attachment-audio audio");
    await expect(audio, "the message has an audio attachment").toBeVisible();
    await expect(row.locator(".attachment-name")).toContainText("Voice clip");
    // The recording's header holds its real length, so the player knows
    // it before playing.
    await expect
      .poll(
        () => audio.evaluate((element: HTMLAudioElement) => element.duration),
        { message: "the sent clip has a length" },
      )
      .toBeGreaterThan(1.5);
  }

  // The upload's clip fields reached the message: read straight from
  // the server, since the timeline does not draw them yet.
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
  await expect(row.locator(".attachment-audio")).toHaveCount(0);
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

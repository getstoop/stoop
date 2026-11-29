import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page, Route } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import { expect, seed, signIn, test } from "./lib";

// A file larger than one part goes up in parts (internal/files
// UploadPartBytes, 16 MiB): 17 MiB is two. The spec holds requests back
// to see the states between them, which a local upload passes in an
// instant, and compares the downloaded bytes with the ones it wrote.

const PART_BYTES = 16 * 1024 * 1024;
const FILE_BYTES = 17 * 1024 * 1024;
const PART_REQUEST = "**/files/uploads/*";

const attach = (page: Page, path: string) =>
  page.locator('.composer input[type="file"]').setInputFiles(path);

const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

// A gate a route waits at until the spec opens it.
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

const isSecondPart = (route: Route) =>
  route.request().method() === "PUT" &&
  new URL(route.request().url()).searchParams.get("offset") ===
    String(PART_BYTES);

async function signedIn(page: Page) {
  const { tokens } = await seed({ channels: ["general"] });
  await signIn(page, tokens.ada);
  await expect(page.locator(".composer .rich-editor-content")).toBeVisible();
}

// Sends the composer's file and reads the message's attachment back.
async function sendAndDownload(page: Page) {
  await page.locator(".composer .rich-editor-content").click();
  await page.keyboard.press("Enter");
  const card = page.locator(".attachment-card");
  await expect(card, "the message carries the file").toBeVisible();
  await expect(card).toContainText("17.0 MB");
  const href = await card.getAttribute("href");
  // The page's request context carries its session cookie.
  const response = await page.request.get(new URL(href ?? "", BASE).toString());
  expect(response.status(), "the attachment downloads").toBe(200);
  return response.body();
}

test.describe("chunked uploads", () => {
  let dir: string;
  let path: string;
  let written: Buffer;

  test.beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "stoop-chunked-"));
    path = join(dir, "big.bin");
    written = randomBytes(FILE_BYTES);
    writeFileSync(path, written);
  });
  test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("a file of two parts uploads, shows progress, sends and downloads", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signedIn(page);

    const requests: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith("/files/upload")) {
        requests.push(`${request.method()} ${url.search}`);
      }
    });
    // The second part waits until the first one's progress has been seen.
    const secondPart = gate();
    await page.route(PART_REQUEST, async (route) => {
      if (isSecondPart(route)) await secondPart.opened;
      await route.continue();
    });

    await attach(page, path);
    const item = page.locator(".attachment-strip .pending");
    const bar = item.getByRole("progressbar", { name: "Uploading big.bin" });
    // One part of 16 MiB in 17: 94%.
    await expect(bar, "a bar with the share uploaded").toHaveAttribute(
      "value",
      "94",
    );
    await expect(item.locator(".pending-meta")).toHaveText("94%");
    await expect(item, "a measured upload is not dimmed").toHaveCSS(
      "opacity",
      "1",
    );

    secondPart.open();
    await expect(
      page.locator(".attachment-strip .pending.ready"),
    ).toBeVisible();
    await expect(bar, "the bar goes once the file is ready").toHaveCount(0);
    await expect(item.locator(".pending-meta")).toHaveText("17.0 MB");
    expect(requests, "one request to start it and one per part").toEqual([
      "POST ",
      "PUT ?offset=0",
      `PUT ?offset=${PART_BYTES}`,
    ]);

    const downloaded = await sendAndDownload(page);
    expect(downloaded.length).toBe(FILE_BYTES);
    expect(sha256(downloaded), "the bytes are the ones sent").toBe(
      sha256(written),
    );
  });

  test("a part that fails once is sent again and the upload finishes", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signedIn(page);

    // The second part's connection is reset once. The status request
    // that follows waits until the reconnecting state has been seen.
    let failures = 0;
    let statusRequests = 0;
    const status = gate();
    await page.route(PART_REQUEST, async (route) => {
      if (isSecondPart(route) && failures === 0) {
        failures++;
        await route.abort("connectionreset");
        return;
      }
      if (route.request().method() === "GET") {
        statusRequests++;
        await status.opened;
      }
      await route.continue();
    });

    await attach(page, path);
    const item = page.locator(".attachment-strip .pending");
    await expect(item.locator(".pending-meta")).toHaveText("reconnecting…");
    await expect(
      item.locator("progress"),
      "the bar keeps its place while reconnecting",
    ).toHaveAttribute("value", "94");

    status.open();
    await expect(
      page.locator(".attachment-strip .pending.ready"),
    ).toBeVisible();
    expect(failures, "one part was failed").toBe(1);
    expect(statusRequests, "the offset was asked for once").toBe(1);

    const downloaded = await sendAndDownload(page);
    expect(sha256(downloaded), "the bytes are the ones sent").toBe(
      sha256(written),
    );
  });
});

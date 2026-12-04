import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acceptDialog, expect, focus, reload, seed, signIn, test } from "./lib";
import { png } from "./png";

// Server admin → Server → Identity (STOOP-579): the description is saved
// by the card's own Save, and the icon applies as it uploads and goes
// when Remove is confirmed. What the server does with either is
// internal/app/e2e_instance_description_test.go and
// e2e_instance_icon_test.go. A signed-out tab left on the login page
// (STOOP-580) picks each change up when it is come back to.
test("a server admin sets the description and the icon", async ({
  browser,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "stoop-identity-"));
  const icon = join(dir, "icon.png");
  const notPng = join(dir, "notes.png");
  writeFileSync(
    icon,
    png(64, 64, (x: number, y: number) => [x * 4, y * 4, 90]),
  );
  writeFileSync(notPng, "this is a text file wearing a .png extension\n");

  try {
    const { tokens } = await seed();
    const page = await (await browser.newContext()).newPage();
    await signIn(page, tokens.ada, "/admin");
    const visitor = await (await browser.newContext()).newPage();
    await visitor.goto("/login");
    await expect(visitor.locator(".front-door-id h1")).toBeVisible();
    const favicon = visitor.locator('link[rel="icon"]');
    const card = page.locator("form", {
      has: page.locator("#instance-description"),
    });
    const preview = card.locator(".server-icon-preview");

    // --- description: typed over two lines, kept as one
    const description = page.locator("#instance-description");
    await description.fill("Chat for the block:\nthe tool library.");
    await expect(
      card.locator(".description-count"),
      "the count follows the field",
    ).toHaveText("37 / 160");
    await card.locator(".setting-actions button.primary").click();
    await expect(card.locator(".setting-actions .hint")).toHaveText("Saved.");
    await expect(description, "saved as one line").toHaveValue(
      "Chat for the block: the tool library.",
    );
    await reload(page);
    await expect(description, "still there after a reload").toHaveValue(
      "Chat for the block: the tool library.",
    );
    await focus(visitor);
    await expect(
      visitor.locator(".front-door-description"),
      "the nameplate says it once the tab is come back to",
    ).toHaveText("Chat for the block: the tool library.");
    await expect(
      visitor.locator(".front-door-id .server-icon"),
      "a letter above the name, with no icon",
    ).toHaveText(/^\S$/u);
    await focus(page);

    // --- icon: a letter first, a refusal, then the image
    await expect(preview, "no icon yet").not.toHaveAttribute("data-file-id");
    await expect(preview, "the name's first letter stands in").toHaveText(
      /^\S$/u,
    );
    await card.locator('input[type="file"]').setInputFiles(notPng);
    await expect(
      card.locator(".upload-error"),
      ".txt renamed .png refused by the server",
    ).toContainText("not a supported image");
    await card.locator('input[type="file"]').setInputFiles(icon);
    await expect(preview, "the upload became the icon").toHaveAttribute(
      "data-file-id",
      /.+/,
    );
    const fileId = (await preview.getAttribute("data-file-id")) ?? "";
    const signedOut = await browser.newContext();
    expect(
      (await signedOut.request.get(`/files/${fileId}`)).status(),
      "the icon is served without a session",
    ).toBe(200);
    await focus(visitor);
    await expect(
      visitor.locator(".front-door-id .server-icon"),
      "the nameplate shows the icon",
    ).toHaveAttribute("data-file-id", fileId);
    await expect(favicon, "and so does the browser tab").toHaveAttribute(
      "href",
      `/files/${fileId}`,
    );
    await focus(page);

    // --- remove: asks first, then the letter is back
    await card.getByRole("button", { name: "Remove" }).click();
    await acceptDialog(page);
    await expect(preview, "back to the letter").not.toHaveAttribute(
      "data-file-id",
    );
    await expect(
      card.getByRole("button", { name: "Upload icon" }),
      "focus lands on the button that is left",
    ).toBeFocused();
    await focus(visitor);
    await expect(favicon, "the tab is back to Stoop's mark").toHaveAttribute(
      "href",
      "/favicon.svg",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A server whose status will not answer still gets a login form, and the
// page settles there rather than asking again and again.
test("the login page settles when the status fails", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  let asked = 0;
  await page.route("**/GetInstanceStatus", (route) => {
    asked++;
    return route.fulfill({ status: 500, body: "{}" });
  });
  await page.goto("/login");
  const username = page.locator('input[autocomplete="username"]');
  await expect(username, "the form comes once the retries give up").toBeVisible(
    { timeout: 15_000 },
  );
  await expect(
    page.locator(".front-door-id h1"),
    "the nameplate falls back to Stoop",
  ).toHaveText("Stoop");
  const settledAt = asked;
  // Something that must not happen: wait it out rather than poll.
  await page.waitForTimeout(10_000);
  await expect(username, "…and stays").toBeVisible();
  expect(asked, "nothing asks for the status again").toBe(settledAt);
});

import type { Page } from "@playwright/test";
import {
  currentStep,
  expect,
  gotoShared,
  pastTerms,
  reload,
  seed,
  signIn,
  test,
} from "./lib";

// The server's contact (STOOP-627): the admin sets it on Server admin's
// Identity card, a member finds it under About this server, and until
// there is one nobody new can create an account. What the server takes
// for a contact and whom it refuses is internal/app/e2e_instance_contact_test.go.

const REFUSAL = "This server isn't accepting new accounts yet.";

test("an admin sets the contact and a member sees it", async ({ browser }) => {
  // seed() gives the server an email contact, as every seeded spec needs.
  const { tokens } = await seed();
  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, tokens.ada, "/admin");
  const card = admin.locator("form", {
    has: admin.locator("#instance-contact"),
  });
  const field = admin.locator("#instance-contact");
  const save = card.locator(".setting-actions button.primary");
  const refusal = card
    .locator(".setting-row", { has: field })
    .locator(".error");
  await expect(field, "the card shows the contact").toHaveValue(
    "admin@stoop.test",
  );
  await expect(
    card.locator(".banner"),
    "no notice while a contact is set",
  ).toHaveCount(0);
  await expect(
    admin.locator('[data-badge="contact"], .settings-tab .channel-badge'),
    "and no badge on the rail or the Server tab",
  ).toHaveCount(0);

  // --- once set it cannot be emptied, and it has to be a link or an address
  await field.fill("");
  await save.click();
  await expect(
    refusal,
    "an emptied contact is refused on its field",
  ).toHaveText("A contact can be changed, but not removed.");
  await field.fill("forms.example/elm-street");
  await save.click();
  await expect(refusal, "the server's refusal lands on the field").toHaveText(
    "Enter a link that starts with https://, or one email address.",
  );

  // --- a link
  await field.fill("https://forms.example/elm-street");
  await save.click();
  await expect(card.locator(".setting-actions .hint")).toHaveText("Saved.");
  await reload(admin);
  await expect(field, "still there after a reload").toHaveValue(
    "https://forms.example/elm-street",
  );

  // A member is not asked to set it, so the contact is not read for them
  // until they open About this server.
  const member = await (await browser.newContext()).newPage();
  let contactReads = 0;
  member.on("request", (request) => {
    if (request.url().endsWith("/GetInstanceContact")) contactReads++;
  });
  await signIn(member, tokens.bea, "/profile");
  await expect(member.locator(".settings-tab").first()).toBeVisible();
  expect(contactReads, "no read of the contact for the rail").toBe(0);
  await member.locator('.settings-tab[data-tab="about"]').click();
  await expect(member, "About this server is a URL").toHaveURL(/\?tab=about$/);
  await expect(member.locator(".settings-title")).toHaveText(
    "About this server",
  );
  await expect(
    member.locator(".about-server h3"),
    "the server is named",
  ).not.toBeEmpty();
  const contact = member.locator(".about-server-contact");
  await expect(contact, "the link shows without its scheme").toHaveText(
    "forms.example/elm-street",
  );
  await expect(contact).toHaveAttribute(
    "href",
    "https://forms.example/elm-street",
  );
  await expect(contact, "a link opens in a new tab").toHaveAttribute(
    "target",
    "_blank",
  );
  await expect(contact).toHaveAttribute("rel", "noopener noreferrer");

  // --- an email address
  await field.fill("hello@elmstreet.example");
  await save.click();
  await expect(card.locator(".setting-actions .hint")).toHaveText("Saved.");
  await reload(member);
  await expect(contact, "the address is shown").toHaveText(
    "hello@elmstreet.example",
  );
  await expect(contact, "and starts an email").toHaveAttribute(
    "href",
    "mailto:hello@elmstreet.example",
  );
  await expect(contact, "in place, not a new tab").not.toHaveAttribute(
    "target",
  );
});

// Deliberately unseeded: seed() sets a contact, and a server without one
// is the subject. The admin leaves the wizard before its Contact step.
test("nobody new can join until the server has a contact", async ({
  browser,
}) => {
  const suffix = String(Date.now() % 1000000);
  const password = "correct horse battery";
  const credentials = async (page: Page, username: string) => {
    await page.locator('input[autocomplete="username"]').fill(username);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(password);
  };

  const admin = await (await browser.newContext()).newPage();
  await admin.goto("/");
  await expect(admin, "a fresh instance opens on setup").toHaveURL(/\/setup$/);
  await credentials(admin, `ada${suffix}`);
  await admin.locator('button[type="submit"]').click();
  await admin.getByLabel("Space name").fill("Stoop HQ");
  await admin.locator('button[type="submit"]').click();
  await expect(currentStep(admin)).toHaveText(/Remote access/);
  await gotoShared(admin, "/");
  await pastTerms(admin);
  await expect(admin, "the admin walks off into the space").toHaveURL(
    /\/s\/[^/]+\/c\/[^/]+$/,
  );
  const spaceId = new URL(admin.url()).pathname.split("/")[2];
  const code = await admin.evaluate(async (id) => {
    const response = await fetch("/stoop.chat.v1.ChatService/CreateInvite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spaceId: id }),
    });
    return (await response.json()).invite.code as string;
  }, spaceId);

  // --- the admin is told: a badge on the rail's Server admin entry, one
  // on the Server tab, and the notice over the Contact row
  const railEntry = admin.locator('.space-rail a[href="/admin"]');
  const railBadge = railEntry.locator('.pill-badge[data-badge="contact"]');
  await expect(
    railBadge,
    "the rail's Server admin wears the alert badge",
  ).toHaveText("!");
  await expect(railEntry, "and says why").toHaveAttribute(
    "aria-label",
    "Server admin — no contact set",
  );
  await railEntry.click();
  const field = admin.locator("#instance-contact");
  await expect(field, "no contact yet").toHaveValue("");
  const serverTab = admin.locator('.settings-tab[data-tab="server"]');
  const tabBadge = serverTab.getByRole("img", { name: "No contact set" });
  await expect(
    tabBadge,
    "the Server tab is badged, by name and not colour alone",
  ).toBeVisible();
  await expect(tabBadge, "with the alert badge").toHaveClass("channel-badge");
  const card = admin.locator("form", { has: field });
  const notice = card.locator(".banner.danger");
  await expect(
    notice,
    "Server admin says what an empty contact costs",
  ).toHaveText("New people can't join until a contact is set.");
  const row = card.locator(".setting-row", { has: field });
  const [noticeBox, rowBox] = [
    await notice.boundingBox(),
    await row.boundingBox(),
  ];
  expect(
    (noticeBox?.y ?? 0) + (noticeBox?.height ?? 0),
    "the notice sits above the Contact row",
  ).toBeLessThanOrEqual(rowBox?.y ?? 0);
  expect(noticeBox?.width, "and runs the row's full width").toBe(rowBox?.width);
  await admin.goto("/profile?tab=about");
  await expect(
    admin.locator(".settings-content"),
    "About this server says there is none",
  ).toContainText("No contact set.");

  // --- the Invites page says the same and makes none: an invite made
  // now would let nobody in. An admin gets the way to the setting.
  await admin.goto(`/s/${spaceId}/settings?tab=invites`);
  const invitesCard = admin.locator(".card", { hasText: "Invites" });
  const newInvite = invitesCard.getByRole("button", { name: "New invite" });
  const invitesBanner = invitesCard.locator(".banner.danger");
  await expect(
    invitesBanner,
    "the Invites page says why nobody can join",
  ).toContainText("New people can't join until a contact is set.");
  await expect(
    invitesBanner.getByRole("link", { name: "Set one in Server settings" }),
    "and links whoever can set it to Server admin",
  ).toHaveAttribute("href", "/admin");
  await expect(newInvite, "New invite waits for a contact").toBeDisabled();

  // --- an invite link: refused in the form's error line, after submitting
  const invited = await (await browser.newContext()).newPage();
  await gotoShared(invited, `/join/${code}`);
  await expect(invited.locator(".invite-hero")).toContainText("Stoop HQ");
  await expect(
    invited.locator("#root"),
    "nothing says so before submitting",
  ).not.toContainText("accepting new accounts");
  await credentials(invited, `bea${suffix}`);
  await invited.locator('button[type="submit"]').click();
  await expect(
    invited.locator("p.front-door-error"),
    "the invite form says the server is not taking accounts yet",
  ).toHaveText(REFUSAL);

  // --- the create-account form, with the code typed in: the same line
  const walkIn = await (await browser.newContext()).newPage();
  await walkIn.goto("/login");
  await walkIn.locator("button.link").click();
  await credentials(walkIn, `cal${suffix}`);
  await walkIn
    .locator('input[placeholder="From the person who invited you"]')
    .fill(code);
  await walkIn.locator('button[type="submit"]').click();
  await expect(
    walkIn.locator("p.front-door-error"),
    "the create-account form says the same",
  ).toHaveText(REFUSAL);

  // --- saving a contact takes the badges and the notice away, with no
  // reload, and the same two submits go through
  await admin.goto("/admin");
  await expect(railBadge).toBeVisible();
  await field.fill("admin@stoop.test");
  await card.locator(".setting-actions button.primary").click();
  await expect(card.locator(".setting-actions .hint")).toHaveText("Saved.");
  await expect(railBadge, "the rail badge goes as it saves").toHaveCount(0);
  await expect(railEntry).toHaveAttribute("aria-label", "Server admin");
  await expect(
    serverTab.locator(".channel-badge"),
    "and the Server tab's",
  ).toHaveCount(0);
  await expect(notice, "and the notice").toHaveCount(0);
  await admin.goto(`/s/${spaceId}/settings?tab=invites`);
  await expect(newInvite, "New invite is back").toBeEnabled();
  await expect(invitesBanner, "and the Invites banner is gone").toHaveCount(0);
  await invited.locator('button[type="submit"]').click();
  await pastTerms(invited);
  await expect(
    invited.locator(".space-name"),
    "the invited person lands in the space",
  ).toHaveText("Stoop HQ");
  await walkIn.locator('button[type="submit"]').click();
  await pastTerms(walkIn);
  await expect(
    walkIn.locator(".space-name"),
    "and so does the one who typed the code",
  ).toHaveText("Stoop HQ");
});

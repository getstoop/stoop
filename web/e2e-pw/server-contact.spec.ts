import type { Page } from "@playwright/test";
import {
  currentStep,
  expect,
  gotoShared,
  reload,
  seed,
  setServerContact,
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
    card.locator(".callout"),
    "no notice while a contact is set",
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

  const member = await (await browser.newContext()).newPage();
  await signIn(member, tokens.bea, "/profile");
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

  // --- the admin is told, and a member would be too
  await admin.goto("/admin");
  await expect(
    admin.locator("#instance-contact"),
    "no contact yet",
  ).toHaveValue("");
  const notice = admin.locator("form", {
    has: admin.locator("#instance-contact"),
  });
  await expect(
    notice.locator(".callout.warn"),
    "Server admin says what an empty contact costs",
  ).toHaveText("New people can't join until a contact is set.");
  await admin.goto("/profile?tab=about");
  await expect(
    admin.locator(".settings-content"),
    "About this server says there is none",
  ).toContainText("No contact set.");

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

  // --- once there is a contact, the same two submits go through
  await setServerContact(admin);
  await admin.goto("/admin");
  await expect(admin.locator("#instance-contact")).toHaveValue(
    "admin@stoop.test",
  );
  await expect(
    notice.locator(".callout"),
    "the notice goes with the contact set",
  ).toHaveCount(0);
  await invited.locator('button[type="submit"]').click();
  await expect(
    invited.locator(".space-name"),
    "the invited person lands in the space",
  ).toHaveText("Stoop HQ");
  await walkIn.locator('button[type="submit"]').click();
  await expect(
    walkIn.locator(".space-name"),
    "and so does the one who typed the code",
  ).toHaveText("Stoop HQ");
});

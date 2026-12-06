import {
  expect,
  reload,
  seed,
  signIn,
  test,
} from "./lib";

// The server's contact (STOOP-627): the admin sets it on Server admin's
// Identity card and a member finds it under About this server. What the
// server takes for a contact is internal/app/e2e_instance_contact_test.go.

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

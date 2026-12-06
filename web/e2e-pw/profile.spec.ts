import {
  acceptDialog,
  editProfile,
  expect,
  reload,
  seed,
  signIn,
  test,
} from "./lib";

// The account page: who you are, the tabs it is split into, changing
// your password (which revokes every other session), and logging out and
// back in with the new one.
// Ported from web/e2e/profile.mjs (STOOP-238).
test("the account page, password change and log out", async ({ browser }) => {
  const { suffix, tokens, password } = await seed({
    users: ["ada"],
    channels: ["general"],
  });
  const user = `ada${suffix}`;
  const newPass = "even more correct 42";

  const P = await (await browser.newContext()).newPage();
  await signIn(P, tokens.ada);

  // A second session, which the password change below should revoke.
  const Q = await (await browser.newContext()).newPage();
  await Q.goto("/login");
  await Q.locator('input[autocomplete="username"]').fill(user);
  await Q.locator('input[type="password"]').fill(password);
  await Q.locator('button[type="submit"]').click();
  await expect(Q, "second session logged in").not.toHaveURL(/\/login/);

  await expect(
    P.locator(".space-pill.avatar"),
    "rail shows initials pill",
  ).toHaveText("A");
  await P.locator(".space-pill.avatar").click();
  await expect(P, "pill opens /profile").toHaveURL(/\/profile$/);
  await expect(
    P.locator(".profile-header"),
    "the nav shows @username",
  ).toContainText(`@${user}`);
  const page = P.locator(".user-profile");
  await expect(page, "the page says member since").toContainText(
    "Member since",
  );
  await expect(
    page.locator(".user-profile-handle"),
    "server-admin badge shown for the first account",
  ).toContainText("server admin");

  // Display name, behind Edit profile; saving comes back to the page.
  await editProfile(P);
  await P.locator("#display-name").fill("Ada Whitfield");
  await P.locator('.profile-form button[type="submit"]').click();
  await expect(
    page.locator("h1"),
    "the page shows the new display name",
  ).toHaveText("Ada Whitfield");
  await expect(
    P.locator(".profile-form"),
    "a save closes the fields",
  ).toHaveCount(0);
  await expect(
    P.locator(".profile-header h2"),
    "display name updates in header",
  ).toHaveText("Ada Whitfield");
  await expect(
    P.locator(".space-pill.avatar"),
    "rail pill initials update",
  ).toHaveText("AW");

  // Cancel leaves what was typed behind.
  await editProfile(P);
  await P.locator("#display-name").fill("Somebody Else");
  await P.locator(".profile-form")
    .getByRole("button", { name: "Cancel" })
    .click();
  await expect(
    page.locator("h1"),
    "cancel keeps the saved display name",
  ).toHaveText("Ada Whitfield");

  // Password, linked accounts, blocked people and log out live under the
  // Security tab; the theme cards under Appearance, do not disturb and the
  // desktop banners under Notifications, push to talk under Voice, and
  // everything silenced under Muted. A browser is offered all six: the
  // desktop shell hides
  // Appearance and Notifications because it keeps those itself, and this
  // suite is a browser.
  await expect(
    P.locator(".settings-tab"),
    "the account page has its six tabs, then the server's",
  ).toHaveText([
    "Profile",
    "Appearance",
    "Notifications",
    "Voice",
    "Muted",
    "Security",
    "About this server",
  ]);
  await P.locator('.settings-tab[data-tab="notifications"]').click();
  await expect(P, "the Notifications tab is a URL you can link to").toHaveURL(
    /\?tab=notifications$/,
  );
  await expect(
    P.locator(".dnd-section"),
    "and is where do not disturb is set from a browser",
  ).toHaveCount(1);
  // The voice cue switch is a browser-side choice: it is on by default,
  // and turning it off here is remembered by this browser.
  const cues = P.locator("#voice-cues");
  await expect(cues, "the voice cue switch is on by default").toBeChecked();
  await cues.uncheck();
  await reload(P);
  await P.locator('.settings-tab[data-tab="notifications"]').click();
  await expect(
    P.locator("#voice-cues"),
    "the choice survives a reload",
  ).not.toBeChecked();
  await P.locator('.settings-tab[data-tab="muted"]').click();
  await expect(P, "the Muted tab is a URL you can link to").toHaveURL(
    /\?tab=muted$/,
  );
  await expect(
    P.locator(".mutes-section"),
    "and starts with nothing muted",
  ).toContainText("You haven't muted anything.");
  await P.locator('.settings-tab[data-tab="security"]').click();
  await expect(P, "the Security tab is a URL you can link to").toHaveURL(
    /\?tab=security$/,
  );

  // The password card, found by what it contains, not its position:
  // cards get added to this page (Linked accounts sits under it). No
  // current password: this sign-in is recent, which is what confirms it's
  // the person (reauth.spec.ts covers confirming again).
  const pw = P.locator('.card:has(input[autocomplete="new-password"])');
  const next = pw.locator('input[autocomplete="new-password"]');
  await next.first().fill(newPass);
  await next.last().fill(newPass);
  await pw.locator('button[type="submit"]').click();
  await expect(
    pw.locator('button[type="submit"]'),
    "password changed",
  ).toHaveText("Password changed");
  await reload(Q);
  await expect(Q, "other session revoked").toHaveURL(/\/login/);

  // Log out and back in with the new password.
  await P.locator(".logout-link").click();
  await acceptDialog(P);
  await expect(P, "log out from profile").toHaveURL(/\/login/);
  await P.locator('input[autocomplete="username"]').fill(user);
  await P.locator('input[type="password"]').fill(newPass);
  await P.locator('button[type="submit"]').click();
  await expect(P, "new password logs in").not.toHaveURL(/\/login/);
});

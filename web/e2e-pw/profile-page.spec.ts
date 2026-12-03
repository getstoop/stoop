import {
  editProfile,
  expect,
  gotoShared,
  reload,
  say,
  seed,
  signIn,
  test,
} from "./lib";

// A person's profile page: reached from their card, drawn in the main
// column with the space's channel list still beside it, and the way to a
// conversation with them.
test("a profile page from the card", async ({ browser }) => {
  const { suffix, tokens, ids } = await seed({ users: ["ada", "friend"] });

  // A owns the space and says something, so there is a name to click.
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await say(A, "hello from the owner");

  // B, a member, opens the owner's card and then their profile.
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.friend);
  await B.locator(".message-author").first().click();
  await B.locator(".user-card .view-profile-button").click();
  await expect(B, "the profile has its own address in the space").toHaveURL(
    /\/s\/[^/]+\/u\/[^/]+$/,
  );
  await expect(B.locator(".user-card"), "the card closed").toHaveCount(0);
  await expect(
    B.locator(".channel-sidebar"),
    "the channel list stays beside the page",
  ).toBeVisible();

  const profile = B.locator(".user-profile");
  await expect(
    profile.locator(".user-profile-handle"),
    "the page is the owner's",
  ).toContainText(`@ada${suffix}`);
  await expect(
    profile.locator(".user-profile-handle"),
    "the page says who operates the server",
  ).toContainText("server admin");
  await expect(
    profile.locator(".user-profile-tenure"),
    "an account made a moment ago joined today (or yesterday, across midnight)",
  ).toHaveText(/^(Joined today|1 day)$/);
  const shared = profile.locator(".user-profile-space");
  await expect(shared, "the one space they share is listed").toHaveCount(1);
  await expect(shared, "with the owner's role there").toContainText("owner");
  await expect(shared, "and when they joined it").toContainText("Joined");

  // Message opens the conversation, as it does from the card.
  await profile.getByRole("button", { name: "Message" }).click();
  await expect(B, "Message opens the conversation").toHaveURL(/\/dm\//);

  // The face and name on the card lead to the same page; in a direct
  // message that page sits beside the conversation list.
  await say(B, "hello in private");
  await gotoShared(A, B.url());
  await A.locator(".message-author").first().click();
  await A.locator(".user-card a.user-card-header").click();
  await expect(A, "outside a space the profile is under /dm").toHaveURL(
    /\/dm\/u\/[^/]+$/,
  );
  await expect(
    A.locator(".user-profile-handle"),
    "the page is the member's",
  ).toContainText(`@friend${suffix}`);

  // Your own id has no page here: it is your account page.
  await gotoShared(B, A.url().replace(/\/u\/.*$/, `/u/${ids.friend}`));
  await expect(B, "your own profile is your account page").toHaveURL(
    /\/profile$/,
  );
});

// What time it is for someone: their device reports its zone when it
// connects, their page says the time there in the reader's own format,
// and their switch hides it from everyone, their own page included.
test("a profile's local time, and the switch that hides it", async ({
  browser,
}) => {
  const { tokens, ids } = await seed({ users: ["ada", "friend"] });

  const A = await (
    await browser.newContext({ timezoneId: "Asia/Tokyo" })
  ).newPage();
  const reported = A.waitForResponse((response) =>
    response.url().endsWith("/stoop.auth.v1.AuthService/ReportTimeZone"),
  );
  await signIn(A, tokens.ada);
  expect((await reported).ok(), "A's device reported its zone").toBe(true);

  const B = await (
    await browser.newContext({ timezoneId: "America/New_York" })
  ).newPage();
  await signIn(B, tokens.friend);
  await gotoShared(B, `/dm/u/${ids.ada}`);
  const localTime = B.locator(".user-profile-handle .user-profile-local-time");
  // The time in Tokyo as B's browser writes a time; retried, since the
  // minute may turn between the two readings.
  await expect(async () => {
    const tokyo = await B.evaluate(() =>
      new Intl.DateTimeFormat(undefined, {
        timeStyle: "short",
        timeZone: "Asia/Tokyo",
      }).format(new Date()),
    );
    await expect(
      localTime.locator(".user-profile-clock"),
      "B sees the time where A is",
    ).toHaveText(`${tokyo} local time`, { timeout: 1000 });
  }).toPass();

  // A's own page shows the same line, as others see it.
  await A.goto("/profile");
  const ownLocalTime = A.locator(
    ".user-profile-handle .user-profile-local-time",
  );
  await expect(ownLocalTime, "A's own page shows it too").toContainText(
    "local time",
  );

  // Turned off: gone from A's own page, and from B's once it asks again.
  await editProfile(A);
  const toggle = A.getByLabel("Show my local time");
  await expect(toggle, "the switch starts on").toBeChecked();
  await toggle.uncheck();
  await A.locator('.profile-form button[type="submit"]').click();
  await expect(
    A.locator(".profile-form"),
    "the save closed the fields",
  ).toHaveCount(0);
  await expect(
    A.locator(".user-profile-handle"),
    "A's own page is back",
  ).toBeVisible();
  await expect(ownLocalTime, "A's own page no longer shows it").toHaveCount(0);
  await reload(B);
  await expect(
    B.locator(".user-profile-handle"),
    "B's page has loaded A's profile again",
  ).toContainText("@ada");
  await expect(localTime, "B no longer sees A's time").toHaveCount(0);
});

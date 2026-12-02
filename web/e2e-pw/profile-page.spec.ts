import { expect, gotoShared, say, seed, signIn, test } from "./lib";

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

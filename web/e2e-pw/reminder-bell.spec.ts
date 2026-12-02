import {
  COMPOSER,
  expect,
  focus,
  live,
  reload,
  reminderTimeComes,
  say,
  seed,
  sendMessage,
  signIn,
  test,
} from "./lib";

// A delivered reminder's bell rings when it is new to the reader, the
// person who set it included, and once only: not when its row leaves the
// list and comes back, not after a reload with it read, and not at all
// under reduced motion (MessageList/ReminderBell.tsx, styles/reminders.css).
test("a new reminder's bell rings, once", async ({ page }) => {
  const { tokens, channels } = await seed({
    users: ["ada"],
    channels: ["general"],
  });
  for (let i = 0; i < 60; i++)
    await sendMessage(tokens.ada, channels.general, `line ${i}`);
  await signIn(page, tokens.ada);
  await live(page);
  await focus(page);
  await say(page, "here now");

  const composer = page.locator(COMPOSER);
  await composer.click();
  await composer.pressSequentially("/remind Carry the tables down");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  const form = page.getByRole("dialog", { name: "Set a reminder" });
  await form.getByRole("radio").first().check();
  await form.getByRole("button", { name: "Set reminder" }).click();
  await expect(page.locator(".transient-notice")).toContainText("Reminder set");
  await reminderTimeComes();

  const row = page.locator(".reminder-row", { hasText: "Carry the tables" });
  const ringing = row.locator(".reminder-mark.ringing");
  const body = row.locator(".reminder-bell-body");
  const animation = () =>
    body.evaluate((path) => getComputedStyle(path).animationName);
  await expect(ringing, "an arrival rings").toHaveCount(1, {
    timeout: 20_000,
  });
  expect(await animation()).toBe("reminder-ring");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await animation(), "still under reduced motion").toBe("none");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await row.locator(".reminder-mark").evaluate((mark) => {
    for (const ring of mark.getAnimations({ subtree: true })) ring.finish();
  });
  await expect(ringing, "still once it has rung").toHaveCount(0);

  const list = page.locator(".message-list");
  await list.evaluate((element) => element.scrollTo(0, 0));
  await expect(row, "its row has left the list").toHaveCount(0);
  await list.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(row).toBeInViewport();
  await page.waitForTimeout(300);
  await expect(ringing, "back on screen, it is still").toHaveCount(0);

  await reload(page);
  await expect(row).toBeInViewport();
  await page.waitForTimeout(300);
  await expect(ringing, "read, it is still after a reload").toHaveCount(0);
});

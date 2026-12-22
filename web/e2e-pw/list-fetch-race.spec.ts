import type { Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  channelLink,
  expect,
  focus,
  gotoShared,
  seed,
  sendMessage,
  signIn,
  test,
} from "./lib";

// A page asks for the channel list and the space list again as its parts
// mount, and an event can change a list while its answer is on the way.
// That answer was built before the event, so it must not land over it
// (docs/architecture/web.md → The api/ layer).

// Holds the answer to the next call of a list, once the server has built
// it, until it is let go. Later calls go straight through.
async function holdNextAnswer(page: Page, procedure: string) {
  let built = () => {};
  let letGo = () => {};
  let delivered = () => {};
  const isBuilt = new Promise<void>((resolve) => {
    built = resolve;
  });
  const isLetGo = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  const isDelivered = new Promise<void>((resolve) => {
    delivered = resolve;
  });
  await page.route(
    `**/*ChatService/${procedure}`,
    async (route) => {
      const response = await route.fetch();
      built();
      await isLetGo;
      await route.fulfill({ response });
      delivered();
    },
    { times: 1 },
  );
  return {
    built: isBuilt,
    deliver: async () => {
      letGo();
      await isDelivered;
      // Staying as it is needs time to pass.
      await page.waitForTimeout(700);
    },
  };
}

test("a channel list from before a message does not land over it", async ({
  browser,
}) => {
  const { tokens, space, channels } = await seed();
  // The card a message's link draws asks for the channel list again as it
  // mounts. Bea posts it herself, so #random has nothing unread: reading
  // it would change the list too, and drop the held answer before the
  // message under test does.
  const { message } = (await sendMessage(
    tokens.ada,
    channels.general,
    "the porch light",
  )) as { message: { id: string } };
  await sendMessage(
    tokens.bea,
    channels.random,
    `${BASE}/s/${space.id}/c/${channels.general}?m=${message.id}`,
  );
  const page = await (await browser.newContext()).newPage();
  await signIn(page, tokens.bea);
  await gotoShared(page, `/s/${space.id}/c/${channels.general}`);
  await focus(page);
  const general = channelLink(page, "general");
  await expect(general).not.toHaveClass(/unread/);
  await expect(channelLink(page, "random")).not.toHaveClass(/unread/);

  const list = await holdNextAnswer(page, "ListChannels");
  await channelLink(page, "random").click();
  await expect(page.locator(".channel-title")).toHaveText("random");
  await list.built;
  await sendMessage(tokens.ada, channels.general, "over here");
  await expect(general, "the message makes it bold").toHaveClass(/unread/);

  await list.deliver();
  await expect(general, "and it stays bold").toHaveClass(/unread/);

  // A channel that looks read is never told to the server as read, so
  // the way back in has to work too.
  await general.click();
  await expect(general).not.toHaveClass(/unread/);
});

test("a space list from before a read does not bring the dot back", async ({
  browser,
}) => {
  const { tokens, space, channels } = await seed();
  const page = await (await browser.newContext()).newPage();
  await signIn(page, tokens.bea);
  await gotoShared(page, `/s/${space.id}/c/${channels.general}`);
  await focus(page);
  await sendMessage(tokens.ada, channels.random, "over here");
  const dot = page.locator(".space-rail-list .pill-dot");
  await expect(dot).toBeVisible();

  const list = await holdNextAnswer(page, "ListSpaces");
  // The read waits for the list's answer to be built, so that answer has
  // the space unread.
  await page.route("**/*ChatService/MarkChannelRead", async (route) => {
    await list.built;
    await route.continue();
  });
  await channelLink(page, "random").click();
  await expect(dot, "reading the channel clears it").toHaveCount(0);

  await list.deliver();
  await expect(dot, "and it stays clear").toHaveCount(0);
});

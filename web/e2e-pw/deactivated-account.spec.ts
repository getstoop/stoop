import {
  COMPOSER,
  expect,
  gotoShared,
  seed,
  sendMessage,
  signIn,
  test,
} from "./lib";

// An account a server admin deactivates leaves the space's lists while
// it is off, live: the members panel drops it, an old mention of it
// still opens its card, and the one-to-one conversation with it turns
// read-only with a notice. Reactivating puts both back without a reload.
// Who the server leaves out of which list is internal/app's end-to-end
// tests (e2e_deactivation_test.go).

const BASE = process.env.STOOP_E2E_BASE_URL ?? "http://localhost:8091";

// A call as the token's account, for what seed() does not make.
async function rpc(proc: string, body: unknown, token: string) {
  const res = await fetch(`${BASE}/stoop.${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const out = await res.json();
  if (!res.ok) throw new Error(`${proc}: ${res.status} ${JSON.stringify(out)}`);
  return out;
}

test("a deactivated account leaves the lists and its conversation closes", async ({
  browser,
}) => {
  // ada, the first account, is the server admin.
  const { suffix, tokens, ids, space, channels } = await seed({
    users: ["ada", "bea"],
    channels: ["general"],
  });
  const bea = `bea${suffix}`;
  await sendMessage(
    tokens.ada,
    channels.general,
    `thanks <@u:${ids.bea}:${bea}>`,
  );
  const { directMessage } = await rpc(
    "chat.v1.ChatService/OpenDirectMessage",
    { userIds: [ids.bea] },
    tokens.ada,
  );
  const setActive = (active: boolean) =>
    rpc(
      "instance.v1.InstanceService/SetUserActive",
      { userId: ids.bea, active },
      tokens.ada,
    );

  const inChannel = await (await browser.newContext()).newPage();
  await signIn(inChannel, tokens.ada);
  await gotoShared(inChannel, `/s/${space.id}/c/${channels.general}`);
  const beaRow = inChannel.locator(".member-row", { hasText: bea });
  const mention = inChannel.locator(".message-content button.mention", {
    hasText: `@${bea}`,
  });
  await expect(beaRow).toBeVisible();
  await expect(mention).toBeVisible();

  const inDM = await (await browser.newContext()).newPage();
  await signIn(inDM, tokens.ada);
  await gotoShared(inDM, `/dm/${directMessage.channel.id}`);
  const notice = inDM.locator(".posting-closed");
  await expect(inDM.locator(COMPOSER)).toBeVisible();
  await expect(notice).toHaveCount(0);

  await setActive(false);
  await expect(beaRow, "they leave the members panel").toHaveCount(0);
  await expect(
    mention,
    "an old mention of them is still a mention",
  ).toBeVisible();
  await mention.click();
  await expect(inChannel.locator(".user-card")).toContainText(bea);
  await expect(
    inChannel.locator(".user-card").getByRole("button", { name: "Message" }),
    "no conversation can be started with them",
  ).toHaveCount(0);
  await inChannel.keyboard.press("Escape");

  await expect(notice).toHaveText(
    `${bea}'s account is deactivated. You can still read this conversation.`,
  );
  await expect(notice.locator("strong")).toHaveText(
    `${bea}'s account is deactivated.`,
  );
  await expect(inDM.locator(COMPOSER)).toHaveCount(0);

  await setActive(true);
  await expect(beaRow, "they are back in the members panel").toBeVisible();
  await expect(inDM.locator(COMPOSER), "the conversation opens").toBeVisible();
  await expect(notice).toHaveCount(0);
});

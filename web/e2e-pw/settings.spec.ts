import type { Page } from "@playwright/test";
import {
  acceptDialog,
  channelLink,
  expect,
  seed,
  signIn,
  spaceButton,
  spaceButtons,
  test,
} from "./lib";

const atPath = (p: Page, want: string, message: string) =>
  expect.poll(() => new URL(p.url()).pathname, { message }).toBe(want);

// Space settings is the gear beside the space header's ⋮, and Invite
// people the first button in the row under its name.

// Space settings: renaming, the invite toggle, the channels tab
// (reorder, rename, delete, and the last channel that can't go),
// promotion, transferring ownership and deleting the space — each of
// them reaching the other member live.
// Ported from web/e2e/settings.mjs (STOOP-238).
test("space settings, roles and deletion", async ({ browser }) => {
  const { suffix, tokens } = await seed();
  const A = await (await browser.newContext()).newPage();
  const B = await (await browser.newContext()).newPage();

  const channelNames = (p: Page) =>
    p.locator(".channel-link:not(.add) .channel-name");
  const channelRow = (name: string) =>
    A.locator(".dt-row", { hasText: `# ${name}` });
  // Edit and delete live in the row's ⋮ menu.
  const channelAction = async (name: string, label: string) => {
    await channelRow(name).locator(".dots-menu-button").click();
    return A.getByRole("menuitem", { name: label });
  };

  // A owns "Stoop HQ" (+ #random), B is a member.
  await signIn(A, tokens.ada);
  await expect(A.locator(".composer .rich-editor-content")).toBeVisible();
  await signIn(B, tokens.bea);
  await expect(B.locator(".composer .rich-editor-content")).toBeVisible();

  await expect
    .poll(() => spaceButtons(B), {
      message: "a member is not offered Space settings",
    })
    .not.toContain("Space settings");
  await spaceButton(A, "Space settings").click();
  await expect(A, "owner opens settings").toHaveURL(/\/settings$/);

  // Rename the space and let members invite, one Save for both: the
  // sidebar and B's pill update live, and B gains the Invite chip.
  const general = A.locator(".general-section");
  await A.getByLabel("Space name").fill("The Porch");
  await A.getByLabel("Members can create invites").click();
  await expect(
    B.locator(".space-name"),
    "nothing applies before Save",
  ).not.toHaveText("The Porch");
  await general.getByRole("button", { name: "Save changes" }).click();
  await expect(A.locator(".profile-header h2"), "space renamed").toHaveText(
    "The Porch",
  );
  await expect(B.locator(".space-name"), "B sees the new name live").toHaveText(
    "The Porch",
  );
  await expect
    .poll(() => spaceButtons(B), { message: "invite toggle reaches B live" })
    .toContain("Invite people");

  // Channels: reorder, edit, delete. Rows are dragged by the handle in
  // their first cell; the keyboard sensor picks one up on Space and moves
  // it a row per arrow.
  await A.locator('.settings-tab[data-tab="channels"]').click();
  const grip = channelRow("random").getByRole("button", {
    name: "Reorder #random",
  });
  // A drop only reorders once the row is over another one, which settles
  // after the row is seen to move; the drag's own announcement says when.
  // The keyboard sensor finds the row above from the rows' measured
  // positions, which dnd-kit collects on an animation frame after the
  // pickup: an arrow pressed before that moves nothing and nothing
  // moves later, so the press is repeated until the announcement comes.
  await grip.press(" ");
  await expect(channelRow("random"), "row picked up").toHaveClass(/dragging/);
  const overAnother = A.locator('[id^="DndLiveRegion"]').filter({
    hasText: /Draggable item (\S+) was moved over droppable area (?!\1)\S+/,
  });
  await expect
    .poll(
      async () => {
        if ((await overAnother.count()) > 0) return true;
        await grip.press("ArrowUp");
        return false;
      },
      { message: "row is over another row" },
    )
    .toBe(true);
  await grip.press(" ");
  await expect(channelNames(B), "B sees reordered channels").toHaveText([
    "random",
    "general",
  ]);
  // One dialog holds the name and the topic, saved together.
  await (await channelAction("general", "Edit")).click();
  await A.locator('input[name="channel-name"]').fill("lounge");
  await A.locator('input[name="channel-topic"]').fill("Feet up.");
  await A.locator('input[name="channel-topic"]').press("Enter");
  await expect(
    channelRow("lounge"),
    "the row shows the new name and topic",
  ).toContainText("Feet up.");
  await expect(
    channelLink(B, "lounge"),
    "B sees the renamed channel live",
  ).toBeVisible();

  // B is in #random when it goes.
  await channelLink(B, "random").click();
  await (await channelAction("random", "Delete")).click();
  await acceptDialog(A);
  await expect(
    channelLink(B, "random"),
    "the deleted channel leaves B's sidebar",
  ).toHaveCount(0);
  await expect(B, "B is bounced into another channel").toHaveURL(/\/c\//);
  const lastDelete = await channelAction("lounge", "Delete");
  await expect(
    lastDelete,
    "the last channel still offers Delete",
  ).toBeVisible();
  await expect(lastDelete, "last channel can't be deleted").toBeDisabled();
  await A.keyboard.press("Escape");

  // Members tab: promote B from settings; B's gear appears.
  await A.locator('.settings-tab[data-tab="members"]').click();
  await expect(
    A.locator(".legend"),
    "members tab explains kick/ban/block",
  ).toContainText("Kick");
  await A.locator('.settings-tab[data-tab="banned"]').click();
  await expect(
    A.locator(".bans-section"),
    "banned tab shows the empty ban list",
  ).toContainText("Nobody is banned");
  await A.locator('.settings-tab[data-tab="members"]').click();
  await A.locator(".dt-row", { hasText: `bea${suffix}` })
    .locator(".dots-menu-button")
    .click();
  await A.locator(".dots-menu button", { hasText: "Make admin" }).click();
  await expect
    .poll(() => spaceButtons(B), {
      message: "a promoted member is offered Space settings live",
    })
    .toContain("Space settings");

  // Transfer ownership to B; A becomes admin and loses the Owner section.
  await A.locator('.settings-tab[data-tab="owner"]').click();
  const newOwner = A.getByLabel("New owner");
  await newOwner.selectOption({ index: 1 });
  await A.getByRole("button", { name: "Transfer ownership" }).click();
  await acceptDialog(A);
  await expect(newOwner, "after transfer, A can't transfer again").toHaveCount(
    0,
  );
  await expect(
    A.locator('.settings-tab[data-tab="owner"]'),
    "A keeps only the instance admin's delete",
  ).toHaveText("Server admin");
  await spaceButton(B, "Space settings").click();
  await B.locator('.settings-tab[data-tab="owner"]').click();
  await expect(
    B.getByLabel("New owner"),
    "B (new owner) sees the owner section",
  ).toBeVisible();

  // B deletes the space: both land on home.
  await B.getByRole("button", { name: "Delete this space" }).click();
  await acceptDialog(B, "The Porch");
  await atPath(B, "/", "space deleted; B bounced home");
  await atPath(A, "/", "space deleted; A bounced home too");
});

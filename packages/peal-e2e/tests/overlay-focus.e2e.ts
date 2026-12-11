import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// Where focus goes when an overlay opens and closes (INTERACTIONS.md,
// Escape Layer Unwinding): the kit moves focus once the overlay is in a
// real document, which the unit tests' host doesn't run, so a browser
// checks it here. No page of the app draws a `uiSelect` yet (the settings
// use native selects), so a select's focus is checked once one does.
const run = randomUUID();
const name = "Robin Example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-overlays@`);

// Synthetic, like the address.
const password = "synthetic overlay focus password";

// The workspace the first journey opens, for the later ones.
let workspaceId = "";

describe("overlay focus", { serial: true }, () => {
  test("a member opens their workspace", async ({ app, browser, screen }) => {
    await confirmedAccount(app.baseUrl, {
      email: address(),
      name,
      password,
    });

    await browser.clearCookies();
    await app.open("/login");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    const { id } = await openedWorkspace(browser);
    expect(id).not.toBe("");
    workspaceId = id;
  });

  test("the workspace switcher opened from the keyboard highlights its first row and gives focus back to its trigger on Escape", async ({
    browser,
    screen,
  }) => {
    const trigger = browser.locator(
      '[data-slot="rail-switcher"] [data-slot="icon-menu-trigger"]'
    );

    const menu = screen.getByRole("menu");

    await trigger.focus();
    await trigger.press("ArrowDown");
    await expect(menu).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    // The workspace the member is in, its first row.
    await expect(menu.getByRole("menuitemcheckbox")).toHaveAttribute(
      "data-highlighted"
    );

    await browser.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("revoking an API key asks first, opening on the safe answer, Escape gives focus back to Revoke, and a revoke leaves focus on the list", async ({
    app,
    browser,
    screen,
  }) => {
    const keyName = "Synthetic overlay key";

    await app.open(`/${workspaceId}/settings/api-keys`);
    await browser.locator("#api-key-name").fill(keyName);
    await screen.getByRole("button", "Create the key").tap();
    // The secret shows once; the key's row follows in the list.
    await screen.getByRole("button", "I saved it").tap();

    const revoke = screen.getByRole("button", `Revoke the key ${keyName}`);

    const confirm = screen.getByRole(
      "alertdialog",
      `Revoke the key ${keyName}?`
    );

    await expect(revoke).toBeVisible({ timeout: 15_000 });
    await revoke.tap();

    // Nothing is revoked yet: the dialog asks, its focus on Keep it, never
    // on the destructive answer.
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole("button", "Keep it")).toBeFocused();

    await browser.keyboard.press("Escape");
    await expect(confirm).toBeHidden();
    await expect(revoke).toBeFocused();
    await expect(revoke).toBeVisible();

    // Confirmed, the key is revoked and a toast says so.
    await revoke.tap();
    await confirm.getByRole("button", "Revoke").tap();
    await expect(confirm).toBeHidden();
    await expect(screen.getByText("API key revoked.")).toBeVisible();
    await expect(revoke).toBeHidden();
    // Its Revoke button gone, focus waits on the list of keys.
    await expect(screen.getByRole("group", "API keys")).toBeFocused();
  });

  test("a confirm opened from a post's row menu opens on Keep it and gives focus back to the row on Escape", async ({
    app,
    browser,
    screen,
  }) => {
    const handle = `@overlay-${run.slice(0, 8)}@example.test`;
    const text = "Synthetic draft for the overlay journey.";

    await seedChannel(browser, app.baseUrl, workspaceId, handle);
    await app.open(`/${workspaceId}/posts/new`);
    await screen.getByLabel(handle).tap();
    await screen.getByRole("textbox", "Text for all channels").fill(text);
    await screen.getByRole("button", "Save as draft").tap();
    await expect(screen.getByText("Draft saved.")).toBeVisible();

    const row = browser.locator('[data-slot="data-row"]').first();

    // The list reads the posts once they are recorded, a moment after the
    // save: open it again until the draft shows.
    await expect
      .poll(
        async () => {
          await app.open(`/${workspaceId}/posts`);

          return await row.count();
        },
        { timeout: 30_000 }
      )
      .toBeGreaterThan(0);
    // Closed, the rows keep no menu in the page.
    await expect(
      browser.locator('[data-slot="context-menu-content"]')
    ).toHaveCount(0);

    await row.focus();
    await row.press("Shift+F10");
    await screen.getByRole("menuitem", "Discard the draft").tap();

    const confirm = screen.getByRole("alertdialog", "Discard this draft?");

    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole("button", "Keep it")).toBeFocused();

    // The menu item that opened it is gone; focus goes back to the row.
    await browser.keyboard.press("Escape");
    await expect(confirm).toBeHidden();
    await expect(row).toBeFocused();
  });

  // The draft the journey above saved is still there: it answered Keep it.
  test("a post's row menu opened from the keyboard gives focus back to the row on Escape", async ({
    app,
    browser,
    screen,
  }) => {
    const row = browser.locator('[data-slot="data-row"]').first();
    const menu = screen.getByRole("menu");

    await app.open(`/${workspaceId}/posts`);
    await expect(row).toBeVisible({ timeout: 15_000 });

    await row.focus();
    await row.press("Shift+F10");
    await expect(menu).toBeVisible();

    await browser.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(row).toBeFocused();
  });

  test("a confirm opened from a row menu's Cancel the post gives focus back to the row on Escape", async ({
    app,
    browser,
    screen,
  }) => {
    const row = browser.locator('[data-slot="data-row"]').first();
    const confirm = screen.getByRole("alertdialog", "Cancel 1 post?");

    await app.open(`/${workspaceId}/posts`);
    await expect(row).toBeVisible({ timeout: 15_000 });

    await row.focus();
    await row.press("Shift+F10");
    await screen.getByRole("menuitem", "Cancel the post").tap();

    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole("button", "Keep it")).toBeFocused();

    await browser.keyboard.press("Escape");
    await expect(confirm).toBeHidden();
    await expect(row).toBeFocused();
  });

  test("an item chosen in a row menu opened with the pointer leaves focus in the row", async ({
    app,
    browser,
    screen,
  }) => {
    const row = browser.locator('[data-slot="data-row"]').first();
    const menu = screen.getByRole("menu");

    await app.open(`/${workspaceId}/posts`);
    await expect(row).toBeVisible({ timeout: 15_000 });

    await row.secondaryTap();
    await expect(menu).toBeVisible();
    await screen.getByRole("menuitem", "Select the post").tap();
    await expect(menu).toBeHidden();

    // The right click put focus in the row before the menu opened, and the
    // kit gives it back there, never to the page's body.
    await expect
      .poll(
        async () =>
          await browser.evaluate(
            "document.querySelector('[data-slot=\"data-row\"]')?.contains(document.activeElement) === true"
          )
      )
      .toBe(true);
  });

  test("the Display popover's Ordering select closes only itself on Escape, returns focus to the select, lets sibling direction toggle flip in one click, and closes cleanly on outside click; Filter popover search clears on 1st Escape and closes on 2nd Escape", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/posts`);

    const displayTrigger = screen.getByRole("button", "Display");
    const popover = browser.locator('[data-slot="display-popover"]');
    const orderSelect = screen.getByRole("combobox", "Ordering");
    const scheduledOption = screen.getByRole("option", "Scheduled time");
    const dirToggle = browser.locator("[data-sort-direction-toggle]");

    await displayTrigger.tap();
    await expect(popover).toBeVisible();

    await orderSelect.tap();
    await expect(scheduledOption).toBeVisible();
    // Sibling direction toggle stays accessible while the select is open (non-modal).
    await expect(dirToggle).toBeVisible();

    // 1. First Escape closes only the select, keeps Display popover open, and returns focus to orderSelect.
    await browser.keyboard.press("Escape");
    await expect(scheduledOption).toBeHidden();
    await expect(popover).toBeVisible();
    await expect(orderSelect).toBeFocused();

    // Picking an option closes the select, keeps Display popover open, and returns focus to orderSelect.
    await orderSelect.tap();
    await expect(scheduledOption).toBeVisible();
    await scheduledOption.tap();
    await expect(scheduledOption).toBeHidden();
    await expect(popover).toBeVisible();
    await expect(orderSelect).toBeFocused();

    // 2. Clicking sibling uiDirectionToggle while PopoverSelect is open closes the select,
    //    keeps the popover open, and flips sort direction in one click.
    const initialDir = await dirToggle.getAttribute("data-direction");
    await orderSelect.tap();
    await expect(scheduledOption).toBeVisible();
    await dirToggle.tap();
    await expect(scheduledOption).toBeHidden();
    await expect(popover).toBeVisible();
    await expect(dirToggle).toHaveAttribute(
      "data-direction",
      initialDir === "asc" ? "desc" : "asc"
    );

    // 3. Clicking outside the popover while PopoverSelect is open closes both cleanly.
    await orderSelect.tap();
    await expect(scheduledOption).toBeVisible();
    await screen.getByRole("heading", "Posts").tap();
    await expect(scheduledOption).toBeHidden();
    await expect(popover).toBeHidden();

    // Reopen and verify Second Escape closes the Display popover and returns focus to its trigger.
    await displayTrigger.tap();
    await expect(popover).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(popover).toBeHidden();
    await expect(displayTrigger).toBeFocused();

    // 4. Pressing Escape inside a Filter popover's non-empty uiSearchField clears text
    //    without closing the popover, and a 2nd Escape closes the popover.
    const filterTrigger = screen.getByRole("button", "Filters");
    const filterPopover = browser.locator('[data-slot="filter-popover"]');

    const filterSearch = browser.locator(
      '[data-slot="filter-popover"] input[type="search"]'
    );

    await filterTrigger.tap();
    await expect(filterPopover).toBeVisible();
    await filterSearch.fill("draft");
    await expect(filterSearch).toHaveValue("draft");

    await filterSearch.press("Escape");
    await expect(filterSearch).toHaveValue("");
    await expect(filterPopover).toBeVisible();

    await browser.keyboard.press("Escape");
    await expect(filterPopover).toBeHidden();
    await expect(filterTrigger).toBeFocused();
  });
});

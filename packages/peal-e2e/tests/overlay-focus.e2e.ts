import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { confirmedAccount } from "./support/accounts.ts";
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
  });

  test("the workspace switcher opened from the keyboard highlights its first row and gives focus back to its trigger on Escape", async ({
    browser,
    screen,
  }) => {
    const trigger = browser.locator(
      '[data-slot="sidebar-header"] [data-slot="dropdown-menu-trigger"]'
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
});

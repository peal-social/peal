import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { confirmedAccount } from "./support/accounts.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The keyboard layer (INTERACTIONS.md, Command Palette; Keyboard Shortcuts
// Sheet): `?` opens the command menu on its Help page, ⌘/ the shortcut
// sheet. The kit moves focus once the overlay is in a real document, which
// the unit tests' host doesn't run, so a browser checks it here.
const run = randomUUID();
const name = "Sam Example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-keyboard@`);

// Synthetic, like the address.
const password = "synthetic keyboard journey password";

describe("keyboard layer", { serial: true }, () => {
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

  test("? opens the command menu on its Help page, whose Keyboard shortcuts opens the sheet with focus in its search; typing filters, Escape clears then closes, and focus goes back", async ({
    browser,
    screen,
  }) => {
    // The sidebar's Settings link, there while the member's other pages load.
    const trigger = browser.locator(
      '[data-slot="sidebar-item"][href$="/settings"]'
    );

    const palette = screen.getByRole("dialog", "Command menu");
    const sheet = screen.getByRole("dialog", "Keyboard shortcuts");
    const search = sheet.getByRole("searchbox", "Search shortcuts");

    await expect(trigger).toBeVisible({ timeout: 15_000 });
    await trigger.focus();
    await browser.keyboard.press("?");

    // The Help page names itself in the scope chip above the input; its
    // first item, which ArrowDown highlights, is Keyboard shortcuts.
    await expect(palette).toBeVisible();
    await expect(palette.getByRole("button", "Help")).toBeVisible();
    await expect(palette.getByRole("option", /Status page/u)).toBeVisible();

    await browser.keyboard.press("ArrowDown");
    await expect(
      palette.getByRole("option", /Keyboard shortcuts/u)
    ).toHaveAttribute("data-highlighted");
    await browser.keyboard.press("Enter");
    await expect(palette).toBeHidden();
    await expect(sheet).toBeVisible();
    await expect(search).toBeFocused();

    await browser.keyboard.type("command");
    await expect(sheet.getByText("Open the command menu")).toBeVisible();
    await expect(sheet.getByText("New post")).toBeHidden();

    // The first Escape clears the search and keeps the sheet open.
    await browser.keyboard.press("Escape");
    await expect(sheet).toBeVisible();
    await expect(search).toHaveValue("");
    await expect(sheet.getByText("New post")).toBeVisible();

    await browser.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("⌘/ opens the shortcut sheet with focus in its search, Escape closes it and gives focus back", async ({
    browser,
    screen,
  }) => {
    // The sidebar's Settings link, there while the member's other pages load.
    const trigger = browser.locator(
      '[data-slot="sidebar-item"][href$="/settings"]'
    );

    const sheet = screen.getByRole("dialog", "Keyboard shortcuts");

    await expect(trigger).toBeVisible({ timeout: 15_000 });
    await trigger.focus();
    await browser.keyboard.press("ControlOrMeta+/");

    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByRole("searchbox", "Search shortcuts")
    ).toBeFocused();

    await browser.keyboard.type("zzz");
    await expect(sheet.getByText("No shortcut matches “zzz”.")).toBeVisible();

    await browser.keyboard.press("Escape");
    await browser.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});

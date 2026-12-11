import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import type { Screen } from "e2e";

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

// The workspace the first journey opens, whose pages the others wait for.
let workspaceId = "";

// The rail's Help button, focused once the contextual sidebar has loaded
// the member's pages (its Home link shows), so focus going back lands on an
// element that stays put.
const focusedHelpButton = async (browser: Browser, screen: Screen) => {
  const home = browser.locator(
    `[data-slot="sidebar-item"][href$="/${workspaceId}"]`
  );

  const button = screen
    .getByRole("navigation", "Main navigation")
    .getByRole("button", "Help");

  await expect(home).toBeVisible({ timeout: 15_000 });
  await expect(button).toBeVisible();
  await button.focus();

  return button;
};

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
    workspaceId = id;
  });

  test("? opens the command menu on its Help page, whose Keyboard shortcuts opens the sheet with focus in its search; typing filters, Escape clears then closes, and focus goes back", async ({
    browser,
    screen,
  }) => {
    const palette = screen.getByRole("dialog", "Command menu");
    const sheet = screen.getByRole("dialog", "Keyboard shortcuts");
    const search = sheet.getByRole("searchbox", "Search shortcuts");

    const trigger = await focusedHelpButton(browser, screen);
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
    const sheet = screen.getByRole("dialog", "Keyboard shortcuts");
    const search = sheet.getByRole("searchbox", "Search shortcuts");

    const trigger = await focusedHelpButton(browser, screen);
    await browser.keyboard.press("ControlOrMeta+/");

    await expect(sheet).toBeVisible();
    await expect(search).toBeFocused();

    await browser.keyboard.type("zzz");
    await expect(sheet.getByText("No shortcut matches “zzz”.")).toBeVisible();

    // A key can be named, and "then" between sequence keys is skipped.
    await browser.keyboard.press("Escape");
    await expect(search).toHaveValue("");
    await browser.keyboard.type("cmd k");
    await expect(sheet.getByText("Open the command menu")).toBeVisible();
    await expect(sheet.getByText("New post")).toBeHidden();

    await browser.keyboard.press("Escape");
    await browser.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(trigger).toBeFocused();

    // ⌘/ closes the sheet from its search field too.
    await browser.keyboard.press("ControlOrMeta+/");
    await expect(search).toBeFocused();
    await browser.keyboard.press("ControlOrMeta+/");
    await expect(sheet).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("the rail's Help opens the command menu on its Help page, and Escape gives focus back to it", async ({
    browser,
    screen,
  }) => {
    const palette = screen.getByRole("dialog", "Command menu");

    const trigger = await focusedHelpButton(browser, screen);
    await browser.keyboard.press("Enter");

    await expect(palette).toBeVisible();
    await expect(palette.getByRole("button", "Help")).toBeVisible();
    await expect(palette.getByRole("option", /Status page/u)).toBeVisible();

    await browser.keyboard.press("Escape");
    await expect(palette).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("⌘K reopened right after Keyboard shortcuts keeps the command menu open", async ({
    browser,
    screen,
  }) => {
    const palette = screen.getByRole("dialog", "Command menu");
    const sheet = screen.getByRole("dialog", "Keyboard shortcuts");

    await focusedHelpButton(browser, screen);
    await browser.keyboard.press("ControlOrMeta+k");
    await expect(palette).toBeVisible();
    await browser.keyboard.type("keyboard shortcuts");
    await expect(
      palette.getByRole("option", /Keyboard shortcuts/u)
    ).toHaveAttribute("data-highlighted");

    // The sheet waits for the menu to settle closed; a menu opened again
    // first drops it.
    await browser.keyboard.press("Enter");
    await browser.keyboard.press("ControlOrMeta+k");
    await expect(palette).toBeVisible();
    await expect(sheet).toBeHidden();
    await expect(palette.getByRole("combobox")).toBeFocused();

    await browser.keyboard.press("Escape");
    await expect(palette).toBeHidden();
    await expect(sheet).toBeHidden();
  });
});

import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import {
  confirmedAccount,
  sessionLives,
  signedInElsewhere,
} from "./support/accounts.ts";
import { untilSettled } from "./support/settled.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The settings dialog (DESIGN.md, Dialogs: Settings dialog; INTERACTIONS.md,
// Settings Dialog): the person's own pages open in a modal over the page
// they were on, keep their addresses, close with Back, Escape or the close
// button, and give focus back to what opened them. Their forms work inside
// it. A browser checks the boxes, the history and the focus here.
const run = randomUUID();
const name = "Sam Example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-settings-dialog@`);

// Synthetic, like the address.
const password = "synthetic settings dialog journey password";

let workspaceId = "";

const pathOf = async (browser: Browser) =>
  new URL(await browser.evaluate<string>("location.href")).pathname;

const DialogBox = Schema.Struct({
  closeRight: Schema.Number,
  closeSize: Schema.Number,
  closeTop: Schema.Number,
  height: Schema.Number,
  navWidth: Schema.Number,
  searchTop: Schema.Number,
  width: Schema.Number,
  x: Schema.Number,
  y: Schema.Number,
});

const dialogBox = `(() => {
  const dialog = document.querySelector('[data-slot="settings-dialog"]').getBoundingClientRect();
  const nav = document.querySelector('[data-slot="settings-dialog-nav"]').getBoundingClientRect();
  const close = document.querySelector('[data-slot="settings-dialog-close"]').getBoundingClientRect();
  const search = document
    .querySelector('[data-slot="settings-dialog-nav"] input[type="search"]')
    .getBoundingClientRect();
  return {
    closeRight: Math.round(dialog.right - close.right),
    closeSize: Math.round(close.width),
    closeTop: Math.round(close.top - dialog.top),
    height: Math.round(dialog.height),
    navWidth: Math.round(nav.width),
    searchTop: Math.round(search.top - dialog.top),
    width: Math.round(dialog.width),
    x: Math.round(dialog.x),
    y: Math.round(dialog.y),
  };
})()`;

// The location header's heading of the page under the dialog, which the
// modal hides from the accessibility tree.
const panelHeading = `document.querySelector('[data-slot="workspace-panel"] h1')?.textContent ?? ""`;

const contentScroll = `document.querySelector('[data-slot="settings-dialog-content"]').scrollTop`;

describe("the settings dialog", { serial: true }, () => {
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

    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");
  });

  test("the account menu's Profile opens it over the page, 1020×632 at 10vh, and Back closes it", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}/posts`);
    await untilSettled(browser);

    await screen
      .getByRole("navigation", "Main navigation")
      .getByRole("button", name)
      .tap();
    await screen.getByRole("menu").getByRole("menuitem", "Profile").tap();

    const dialog = screen.getByRole("dialog", "Profile");

    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect
      .poll(async () => await pathOf(browser))
      .toBe(`/${workspaceId}/settings/account`);
    // Only the person's own pages, the open one marked.
    const pages = dialog.getByRole("navigation", "Account settings");
    await expect(pages.getByRole("link", "Profile")).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(pages.getByRole("link", "Members")).toHaveCount(0);

    expect(
      Schema.decodeUnknownSync(DialogBox)(await browser.evaluate(dialogBox))
    ).toEqual({
      closeRight: 13,
      closeSize: 28,
      closeTop: 13,
      height: 632,
      navWidth: 240,
      // The 1px border, then the pane's 40px.
      searchTop: 41,
      width: 1020,
      x: 210,
      y: 90,
    });

    // Back closes it: the posts list was under it all along.
    await browser.back();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => await pathOf(browser))
      .toBe(`/${workspaceId}/posts`);
    await expect(
      screen.getByRole("heading", "Posts", { level: 1 })
    ).toBeVisible();

    // Forward opens it again over Posts, and Back closes it again.
    await browser.forward();
    await expect(dialog).toBeVisible();
    expect(await browser.evaluate<string>(panelHeading)).toBe("Posts");
    await browser.back();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => await pathOf(browser))
      .toBe(`/${workspaceId}/posts`);
  });

  test("closing with Escape gives focus back to the account button that opened it", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}/posts`);
    await untilSettled(browser);

    const account = screen
      .getByRole("navigation", "Main navigation")
      .getByRole("button", name);

    await account.tap();
    await screen.getByRole("menu").getByRole("menuitem", "Preferences").tap();

    const dialog = screen.getByRole("dialog", "Preferences");

    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await browser.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => await pathOf(browser))
      .toBe(`/${workspaceId}/posts`);
    await expect(account).toBeFocused();
  });

  test("a second close while the first is under way never goes back two entries", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}/posts`);
    await app.open(`/${workspaceId}/channels`);
    await untilSettled(browser);

    const account = screen
      .getByRole("navigation", "Main navigation")
      .getByRole("button", name);

    // Escape twice at once.
    await account.tap();
    await screen.getByRole("menu").getByRole("menuitem", "Profile").tap();
    await expect(screen.getByRole("dialog", "Profile")).toBeVisible({
      timeout: 15_000,
    });
    await browser.evaluate(`(() => {
      for (const _ of [1, 2]) {
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" })
        );
      }
    })()`);
    await expect(screen.getByRole("dialog", "Profile")).toBeHidden();
    await untilSettled(browser);
    expect(await pathOf(browser)).toBe(`/${workspaceId}/channels`);

    // The close button pressed twice at once.
    await account.tap();
    await screen.getByRole("menu").getByRole("menuitem", "Profile").tap();
    await expect(screen.getByRole("dialog", "Profile")).toBeVisible({
      timeout: 15_000,
    });
    await browser.evaluate(`(() => {
      const close = document.querySelector('[data-slot="settings-dialog-close"]');
      close.click();
      close.click();
    })()`);
    await expect(screen.getByRole("dialog", "Profile")).toBeHidden();
    await untilSettled(browser);
    expect(await pathOf(browser)).toBe(`/${workspaceId}/channels`);
  });

  test("a row changes the page in place, and Escape closes it and gives focus back to the link", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}/settings/tags`);
    await untilSettled(browser);

    const opener = screen
      .getByRole("navigation", "Settings")
      .getByRole("link", "Preferences");

    await opener.tap();

    await expect(screen.getByRole("dialog", "Preferences")).toBeVisible({
      timeout: 15_000,
    });

    // A row replaces the address: the dialog stays one history entry.
    const entries = await browser.evaluate<number>("history.length");

    await screen
      .getByRole("navigation", "Account settings")
      .getByRole("link", "Security and access")
      .tap();

    const security = screen.getByRole("dialog", "Security and access");
    await expect(security).toBeVisible();
    await expect
      .poll(async () => await pathOf(browser))
      .toBe(`/${workspaceId}/settings/account/security`);
    expect(await browser.evaluate<number>("history.length")).toBe(entries);

    await browser.keyboard.press("Escape");
    await expect(security).toBeHidden();
    // One history entry: closing went back to the page under it.
    await expect
      .poll(async () => await pathOf(browser))
      .toBe(`/${workspaceId}/settings/tags`);
    await expect(opener).toBeFocused();
  });

  test("its address opened directly shows it over Home, and closing leaves Home", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}/settings/account/preferences`);

    const dialog = screen.getByRole("dialog", "Preferences");
    await expect(dialog).toBeVisible({ timeout: 15_000 });

    await dialog.getByRole("button", "Close").tap();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => await pathOf(browser))
      .toBe(`/${workspaceId}`);
    await expect(screen.getByRole("navigation", "Workspace")).toBeVisible();
  });

  // The Profile page shows the name and the address without a form; the
  // person's own setting that saves is the language, on Preferences: it
  // saves, the app loads anew in it, and the dialog comes back over Home.
  test("Preferences saves the language from inside it, and the dialog comes back in it", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/settings/account/preferences`);

    const dialog = screen.getByRole("dialog", "Preferences");

    const language = dialog.getByRole("combobox", "Language");

    await expect(language).toBeVisible({ timeout: 15_000 });
    await language.tap();
    await screen.getByRole("option", "Français").tap();

    const french = screen.getByRole("dialog", "Préférences");
    const langue = french.getByRole("combobox", "Langue");

    await expect(langue).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(async () => await pathOf(browser))
      .toBe(`/fr/${workspaceId}/settings/account/preferences`);

    // Back to English for the journeys after this one.
    await langue.tap();
    await screen.getByRole("option", "English").tap();
    await expect(screen.getByRole("dialog", "Preferences")).toBeVisible({
      timeout: 20_000,
    });
  });

  test("two-step verification's setup starts from inside it", async ({
    app,
    screen,
  }) => {
    await app.open(`/${workspaceId}/settings/account/security`);

    const dialog = screen.getByRole("dialog", "Security and access");

    await dialog.getByRole("button", "Turn on").tap();
    await dialog.getByLabel("Your password").fill(password);
    await dialog.getByRole("button", "Continue").tap();
    await expect(
      dialog.getByText(
        "Scan this code with your authenticator app, or type the key."
      )
    ).toBeVisible({ timeout: 15_000 });
  });

  test("signs out the other sessions from inside it", async ({
    app,
    browser,
    screen,
  }) => {
    const elsewhere = await signedInElsewhere(app.baseUrl, {
      email: address(),
      password,
    });

    await app.open(`/${workspaceId}/settings/account/security`);

    const dialog = screen.getByRole("dialog", "Security and access");

    await expect(dialog.getByText("This session")).toBeVisible({
      timeout: 15_000,
    });
    // Session rows sit as direct children of settings-card for divide-row-inset dividers,
    // and TwoStep status renders once (no duplicate label + description).
    expect(
      await browser.evaluate<number>(
        `document.querySelectorAll('[data-slot="settings-dialog"] [data-slot="settings-card"] > [data-slot="settings-row"]').length`
      )
    ).toBeGreaterThanOrEqual(2);
    await expect(dialog.getByText("Off", { exact: true })).toHaveCount(1);
    await dialog.getByRole("button", "Sign out everywhere else").tap();
    await expect(
      screen.getByText("Every other session is signed out.")
    ).toBeVisible({
      timeout: 15_000,
    });
    expect(await sessionLives(app.baseUrl, elsewhere)).toBe(false);
  });

  test("another page starts at the top of the page's pane", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}/settings/account`);

    const dialog = screen.getByRole("dialog", "Profile");

    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await browser.evaluate(`(() => {
      document.querySelector('[data-slot="settings-dialog-content"]').scrollTop = 400;
    })()`);
    expect(await browser.evaluate<number>(contentScroll)).toBeGreaterThan(0);

    await dialog
      .getByRole("navigation", "Account settings")
      .getByRole("link", "Security and access")
      .tap();
    await expect(
      screen.getByRole("dialog", "Security and access")
    ).toBeVisible();
    expect(await browser.evaluate<number>(contentScroll)).toBe(0);
  });

  test("below 640px it is a full-screen sheet whose page goes back to the list", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 844, width: 390 });
    await app.open(`/${workspaceId}/settings/account`);

    const dialog = screen.getByRole("dialog", "Profile");

    await expect(dialog).toBeVisible({ timeout: 15_000 });
    expect(
      await browser.evaluate<readonly number[]>(`(() => {
        const box = document.querySelector('[data-slot="settings-dialog"]').getBoundingClientRect();
        return [box.x, box.y, box.width, box.height].map(Math.round);
      })()`)
    ).toEqual([0, 0, 390, 844]);

    const pages = screen.getByRole("navigation", "Account settings");
    await expect(pages).toBeHidden();

    // The way back brings the list with focus on the current row; a row
    // shows its page with focus on its heading.
    await dialog.getByRole("button", "Account settings").tap();
    await expect(pages).toBeVisible();
    await expect(pages.getByRole("link", "Profile")).toBeFocused();
    await pages.getByRole("link", "Preferences").tap();

    const preferences = screen.getByRole("dialog", "Preferences");

    await expect(preferences).toBeVisible();
    await expect(pages).toBeHidden();
    await expect(
      preferences.getByRole("heading", "Preferences", { level: 2 })
    ).toBeFocused();

    // Notifications heading inside SettingsDialog aligns flush with other settings pages' h2.
    const preferencesHeadingX = await browser.evaluate<number>(
      `Math.round(document.querySelector('[data-slot="settings-dialog"] h2').getBoundingClientRect().x)`
    );

    await preferences.getByRole("button", "Account settings").tap();
    await expect(pages).toBeVisible();
    await pages.getByRole("link", "Notifications").tap();

    const notifications = screen.getByRole("dialog", "Notifications");

    await expect(notifications).toBeVisible();

    const notificationsHeadingX = await browser.evaluate<number>(
      `Math.round(document.querySelector('[data-slot="settings-dialog"] h2').getBoundingClientRect().x)`
    );

    expect(notificationsHeadingX).toBe(preferencesHeadingX);
  });
});

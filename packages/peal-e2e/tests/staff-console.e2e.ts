import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import type { Screen } from "e2e";

import { confirmedAccount, makeStaff } from "./support/accounts.ts";
import { cookieOf } from "./support/session.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// Staff run the server from its console: a member is not let in (404 + API
// protection), while staff can open /admin and navigate its sections.
const run = randomUUID();
const staffName = "Robin Staff";
const memberName = "Casey Member";

const addressOf = (label: string) =>
  credentials.user("member").username.replace("@", `+${run}-${label}@`);

const staffAddress = () => addressOf("staff");
const memberAddress = () => addressOf("customer");
const password = "synthetic staff console password";

const signIn = async (
  app: { readonly open: (path: string) => Promise<void> },
  browser: Browser,
  screen: Screen,
  email: string
) => {
  await browser.clearCookies();
  await app.open("/login");
  await screen.getByLabel("Email").fill(email);
  await screen.getByLabel("Password").fill(password);
  await screen.getByRole("main").getByRole("button", "Sign in").tap();
};

const signInAsStaff = async (
  app: { readonly open: (path: string) => Promise<void> },
  browser: Browser,
  screen: Screen
) => {
  await signIn(app, browser, screen, staffAddress());
  await expect(browser).not.toHaveURL(/\/login/u, { timeout: 30_000 });
  await app.open("/admin");
};

describe("the staff console", { serial: true }, () => {
  test("is not there for a member", async ({ app, browser, screen }) => {
    await confirmedAccount(app.baseUrl, {
      email: memberAddress(),
      name: memberName,
      password,
    });

    await confirmedAccount(app.baseUrl, {
      email: staffAddress(),
      name: staffName,
      password,
    });

    await signIn(app, browser, screen, memberAddress());
    await openedWorkspace(browser);

    const answer = browser.waitForResponse(/\/admin\/users$/u);

    await app.open("/admin/users");

    const page = await answer;

    expect(page.status).toBe(404);
    await expect(screen.getByRole("heading", "Page not found")).toBeVisible();

    const signedOut = await fetch(`${app.baseUrl}/api/staff/users`);

    expect(signedOut.ok).toBe(false);

    const asMember = await fetch(`${app.baseUrl}/api/staff/users`, {
      headers: { cookie: await cookieOf(browser), origin: app.baseUrl },
    });

    expect(asMember.ok).toBe(false);
  });

  test("opens for staff and navigates console sections", async ({
    app,
    browser,
    screen,
  }) => {
    await makeStaff(staffAddress());
    await signInAsStaff(app, browser, screen);

    await expect(
      screen.getByRole("heading", "System", { level: 1 })
    ).toBeVisible();
    await expect(screen.getByRole("button", "Refresh")).toBeVisible();
    await expect(screen.getByRole("button", "Try again")).toBeHidden();
    await expect(
      screen.getByText(
        new RegExp(RegExp.escape(staffAddress().toLowerCase()), "u")
      )
    ).toBeVisible();

    const nav = screen.getByRole("navigation", "Staff console");

    await nav.getByRole("link", "Accounts").tap();
    await expect(browser).toHaveURL(/\/admin\/users$/u);
    await expect(
      screen.getByRole("heading", "Accounts", { level: 1 })
    ).toBeVisible();

    await nav.getByRole("link", "Audit log").tap();
    await expect(browser).toHaveURL(/\/admin\/audit$/u);
    await expect(
      screen.getByRole("heading", "Audit log", { level: 1 })
    ).toBeVisible();
  });

  test("collapses the sidebar into a mobile drawer below 880px and restores permanent sidebar at desktop width", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 844, width: 390 });
    await app.open("/admin");

    await expect(
      screen.getByRole("heading", "System", { level: 1 })
    ).toBeVisible();
    await expect(screen.getByRole("button", "Refresh")).toBeVisible();
    await expect(screen.getByRole("button", "Try again")).toBeHidden();

    // Below 880px the desktop sidebar is hidden and main starts directly under the header.
    const railWidth = await browser.evaluate<number>(
      `document.querySelector('[data-slot="workspace-rail"]').getBoundingClientRect().width`
    );

    const headerBottom = await browser.evaluate<number>(
      `document.querySelector('[data-slot="workspace-header"]').getBoundingClientRect().bottom`
    );

    const mainTop = await browser.evaluate<number>(
      `document.querySelector('[data-slot="workspace-main"]').getBoundingClientRect().top`
    );

    expect(railWidth).toBe(0);
    expect(Math.abs(mainTop - headerBottom)).toBeLessThanOrEqual(2);

    // Header menu button opens the Staff drawer; Escape closes and restores focus.
    const menu = screen.getByRole("button", "Open the menu");
    await expect(menu).toBeVisible();
    await menu.tap();

    const drawer = screen.getByRole("dialog", "Staff console");
    await expect(drawer).toBeVisible();
    await expect(
      drawer
        .getByRole("navigation", "Staff console")
        .getByRole("link", "Accounts")
    ).toBeVisible();

    await browser.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menu).toBeFocused();

    // Following a nav link in the drawer navigates and auto-closes the drawer.
    await menu.tap();
    await expect(drawer).toBeVisible();
    await drawer.getByRole("link", "Accounts").tap();
    await expect(browser).toHaveURL(/\/admin\/users$/u);
    await expect(drawer).toBeHidden();
    await expect(
      screen.getByRole("heading", "Accounts", { level: 1 })
    ).toBeVisible();

    // Widening past 880px while the mobile drawer is open auto-closes the drawer,
    // restores the permanent sidebar, hides the menu button, and moves focus to h1.
    await menu.tap();
    await expect(drawer).toBeVisible();
    await browser.setViewport({ height: 800, width: 1280 });
    await expect(drawer).toBeHidden();
    await expect(
      screen.getByRole("heading", "Accounts", { level: 1 })
    ).toBeFocused();

    const desktopRailWidth = await browser.evaluate<number>(
      `document.querySelector('[data-slot="workspace-rail"]').getBoundingClientRect().width`
    );

    expect(desktopRailWidth).toBeGreaterThan(200);
    await expect(menu).toBeHidden();
  });
});

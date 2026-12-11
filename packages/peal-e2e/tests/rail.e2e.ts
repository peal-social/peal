import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { untilSettled } from "./support/settled.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The icon rail and the contextual sidebar (DESIGN.md, Rail; Breakpoints;
// INTERACTIONS.md, Rail and Bottom Tab Bar): the rail moves between
// contexts, its account menu holds the sidebar's old footer, `[` hides the
// contextual sidebar, and below 640px the bottom tab bar and its More sheet
// take the rail's place. A browser checks the boxes and the focus here.
const run = randomUUID();
const name = "Sam Example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-rail@`);

// Synthetic, like the address.
const password = "synthetic rail journey password";

let workspaceId = "";

const pathOf = async (browser: Browser) =>
  new URL(await browser.evaluate<string>("location.href")).pathname.replace(
    /^\/fr(?=\/)/u,
    ""
  );

const Box = Schema.Array(Schema.Number);

const boxOf = (selector: string) => `(() => {
  const found = document.querySelector('${selector}');
  if (found === null) return [];
  const box = found.getBoundingClientRect();
  return [box.x, box.y, box.width, box.height].map((value) => Math.round(value * 2) / 2);
})()`;

describe("the rail", { serial: true }, () => {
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

  test("Home's header sits 16px down with its title 68px in; the rail's Inbox opens the inbox and becomes current; `[` hides the contextual sidebar", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}`);
    await untilSettled(browser);

    const rail = screen.getByRole("navigation", "Main navigation");
    const home = rail.getByRole("link", "Home");
    const inbox = rail.getByRole("link", "Inbox");
    const agent = rail.getByRole("link", "Agent");

    await expect(home).toHaveAttribute("aria-current", "true");

    const header = Schema.decodeUnknownSync(Box)(
      await browser.evaluate(boxOf('[data-slot="context-header"]'))
    );

    const title = Schema.decodeUnknownSync(Box)(
      await browser.evaluate(boxOf('[data-slot="context-title"]'))
    );

    // From the frame's top, under any banner above it (the measurement
    // consent's).
    const [, frameTop] = Schema.decodeUnknownSync(Box)(
      await browser.evaluate(boxOf('[data-slot="workspace-frame"]'))
    );

    expect([(header[1] ?? 0) - (frameTop ?? 0), header[3], title[0]]).toEqual([
      16, 28, 68,
    ]);

    await inbox.tap();
    await expect
      .poll(async () => await pathOf(browser))
      .toBe(`/${workspaceId}/inbox`);
    await expect(inbox).toHaveAttribute("aria-current", "true");
    await expect(home).not.toHaveAttribute("aria-current", "true");
    await expect(screen.getByRole("complementary", "Inbox")).toBeVisible();

    // [ hides the contextual sidebar; the panel keeps 8px from the rail.
    const panelX = async () =>
      Schema.decodeUnknownSync(Box)(
        await browser.evaluate(boxOf('[data-slot="workspace-panel"]'))
      )[0];

    await browser.keyboard.press("[");
    await expect.poll(panelX).toBe(56);
    await browser.keyboard.press("[");
    await expect.poll(panelX).toBe(292);

    // Collapse sidebar in the context's ⋯ menu hides what had focus: focus
    // goes to the page heading, not to the page's body.
    await screen.getByRole("button", "More options for Inbox").tap();
    await screen.getByRole("menuitem", /^Collapse sidebar/u).tap();
    await expect.poll(panelX).toBe(56);
    await expect(
      browser.locator('[data-slot="workspace-header"] h1')
    ).toBeFocused();
    await browser.keyboard.press("[");
    await expect.poll(panelX).toBe(292);

    // Switching to Agent swaps the contextual sidebar to Agent's chat list.
    await agent.tap();
    await expect
      .poll(async () => await pathOf(browser))
      .toBe(`/${workspaceId}/agent`);
    await expect(agent).toHaveAttribute("aria-current", "true");
    await expect(inbox).not.toHaveAttribute("aria-current", "true");
    await expect(screen.getByRole("complementary", "Agent")).toBeVisible();
    await expect(
      screen.getByRole("complementary", "Agent").getByRole("button", "New chat")
    ).toBeVisible();
  });

  test("the account menu holds Settings, the theme and Sign out; Search opens the command menu", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}`);
    await untilSettled(browser);

    const account = screen
      .getByRole("navigation", "Main navigation")
      .getByRole("button", name);

    await account.tap();

    const menu = screen.getByRole("menu");

    await expect(menu.getByRole("menuitem", /^Settings/u)).toBeVisible();
    await expect(menu.getByRole("menuitem", "PealAPI")).toBeVisible();
    await expect(menu.getByRole("menuitem", "Profile")).toBeVisible();
    await expect(menu.getByRole("menuitem", "Sign out")).toBeVisible();
    // Not staff: no staff console.
    await expect(menu.getByRole("menuitem", "Admin")).toHaveCount(0);
    await expect(menu.getByRole("menuitemradio", "System")).toHaveAttribute(
      "aria-checked",
      "true"
    );

    await menu.getByRole("menuitem", /^Settings/u).tap();
    await expect
      .poll(async () => await pathOf(browser))
      .toBe(`/${workspaceId}/settings`);
    // On a settings page the contextual sidebar is Settings'.
    await expect(
      screen
        .getByRole("navigation", "Settings")
        .getByRole("link", "Back to app")
    ).toBeVisible();

    const search = screen
      .getByRole("navigation", "Main navigation")
      .getByRole("button", /Search/u);

    await search.tap();
    await expect(screen.getByRole("dialog", "Command menu")).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(search).toBeFocused();
  });

  test("below 640px the bottom tab bar floats 12px in, 302×56 at 390px, the compose button beside it; More opens a sheet and Escape gives focus back", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 844, width: 390 });
    await app.open(`/${workspaceId}`);
    await untilSettled(browser);

    const bar = Schema.decodeUnknownSync(Box)(
      await browser.evaluate(boxOf('[data-slot="bottom-bar-nav"]'))
    );

    const compose = Schema.decodeUnknownSync(Box)(
      await browser.evaluate(boxOf('[data-slot="bottom-bar-compose"]'))
    );

    const railWidth = await browser.evaluate<number>(
      `document.querySelector('[data-slot="app-rail"]').getBoundingClientRect().width`
    );

    expect(bar).toEqual([12, 776, 302, 56]);
    expect(compose).toEqual([322, 776, 56, 56]);
    expect(railWidth).toBe(0);

    const nav = screen.getByRole("navigation", "Main navigation");

    await expect(nav.getByRole("link", "Home")).toHaveAttribute(
      "aria-current",
      "true"
    );

    // Below 640px the desktop Agent bottom tray is hidden (bottom bar already links to Agent).
    const trayHeight = await browser.evaluate<number>(
      `document.querySelector('[data-slot="workspace-bottom-tray"]')?.getBoundingClientRect().height ?? 0`
    );

    expect(trayHeight).toBe(0);

    // The agent's panel opens above the tab bar, stays within the viewport, and
    // renders only one Open full page control (never duplicated inside compact mode).
    await browser.keyboard.press("ControlOrMeta+j");
    await expect(browser.locator('[data-slot="agent-drawer"]')).toBeVisible();

    const panelState = Schema.decodeUnknownSync(
      Schema.Struct({
        clearOfBottomBar: Schema.Boolean,
        fullPageLinks: Schema.Number,
        gapAboveBottomBar: Schema.Number,
        insideViewport: Schema.Boolean,
      })
    )(
      await browser.evaluate(`(() => {
        const drawer = document.querySelector('[data-slot="agent-drawer"]');
        const panel = drawer.getBoundingClientRect();
        const tabs = document.querySelector('[data-slot="bottom-bar-nav"]').getBoundingClientRect();
        const fullPageLinks = drawer.querySelectorAll('a[aria-label="Open as a page"]').length;
        return {
          clearOfBottomBar: panel.bottom <= tabs.top,
          fullPageLinks,
          gapAboveBottomBar: Math.round(tabs.top - panel.bottom),
          insideViewport: panel.top >= 0 && panel.right <= innerWidth + 1,
        };
      })()`)
    );

    expect(panelState.clearOfBottomBar).toBe(true);
    expect(panelState.fullPageLinks).toBe(1);
    expect(panelState.insideViewport).toBe(true);
    // Uses --bottom-bar-raised (20px above the floating tab bar, no dead tray gap).
    expect(panelState.gapAboveBottomBar).toBeLessThanOrEqual(24);
    await browser.keyboard.press("ControlOrMeta+j");
    await expect(browser.locator('[data-slot="agent-drawer"]')).toBeHidden();

    const more = nav.getByRole("button", "More");

    await more.tap();

    const sheet = screen.getByRole("dialog", "More");

    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("button", "Sign out")).toBeVisible();
    await expect(sheet.getByRole("button", "Settings")).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(more).toBeFocused();
  });
});

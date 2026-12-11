import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The settings sidebar (DESIGN.md, Settings sidebar; INTERACTIONS.md,
// Settings Sidebar): on every settings page it takes the workspace
// sidebar's place, with "Back to app", a search over the pages and each
// page with its icon. The Notifications page's ordering is in its Display
// popover. A browser checks the geometry and the way back here.
const run = randomUUID();
const name = "Sam Example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-settings-sidebar@`);

// Synthetic, like the address.
const password = "synthetic settings sidebar journey password";

let workspaceId = "";

const BoxSchema = Schema.Struct({
  backHeight: Schema.Number,
  backLeft: Schema.Number,
  backTop: Schema.Number,
  iconLeft: Schema.Number,
  rowHeight: Schema.Number,
  rowLeft: Schema.Number,
  rowPitch: Schema.Number,
  searchHeight: Schema.Number,
  searchTop: Schema.Number,
  rowWidth: Schema.Number,
});

describe("the settings sidebar", { serial: true }, () => {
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

  test("Back to app sits 16px in, the search 12px under it, 220px rows on a 29px pitch with the icon 11px in; the search filters the pages, Escape clears it, and Back to app goes home", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}/settings/tags`);

    const sidebar = screen.getByRole("navigation", "Settings");
    const back = sidebar.getByRole("link", "Back to app");
    const search = sidebar.getByRole("searchbox", "Search settings");

    await expect(back).toBeVisible({ timeout: 15_000 });
    await expect(sidebar.getByRole("link", "Tags")).toHaveAttribute(
      "aria-current",
      "page"
    );

    const box = Schema.decodeUnknownSync(BoxSchema)(
      await browser.evaluate(`(() => {
        const rail = document.querySelector('[data-slot="context-sidebar"]');
        // The frame under any banner (a notice can sit above it), and the
        // contextual sidebar's start, right of the icon rail.
        const frame = rail.parentElement.getBoundingClientRect();
        const start = rail.getBoundingClientRect().left;
        const back = rail.querySelector('[data-slot="settings-back"]').getBoundingClientRect();
        const search = rail.querySelector('input[type="search"]').getBoundingClientRect();
        const items = [...rail.querySelectorAll('[data-slot="settings-sidebar-list"] [data-slot="sidebar-item"]')];
        const rows = items.map((row) => row.getBoundingClientRect());
        const icon = items[0].querySelector("svg").getBoundingClientRect();
        return {
          backHeight: back.height,
          backLeft: back.left - start,
          backTop: back.top - frame.top,
          iconLeft: icon.left - rows[0].left,
          rowHeight: rows[0].height,
          rowLeft: rows[0].left - start,
          rowPitch: rows[1].top - rows[0].top,
          rowWidth: rows[0].width,
          searchHeight: search.height,
          searchTop: search.top - back.bottom,
        };
      })()`)
    );

    expect(box).toEqual({
      backHeight: 28,
      backLeft: 16,
      backTop: 16,
      iconLeft: 11,
      rowHeight: 28,
      rowLeft: 12,
      rowPitch: 29,
      rowWidth: 220,
      searchHeight: 28,
      searchTop: 12,
    });

    // Typing filters the pages by their label; a page that doesn't match
    // goes, and so does a group left empty.
    await search.fill("follow");
    await expect(sidebar.getByRole("link", "Follow-ups")).toBeVisible();
    await expect(sidebar.getByRole("link", "Tags")).toHaveCount(0);
    await expect(sidebar.getByText("Personal")).toHaveCount(0);

    await search.fill("invoices 2019");
    await expect(
      sidebar.getByText("No settings match “invoices 2019”.")
    ).toBeVisible();
    // The live region says a fixed line, without the query.
    await expect(
      browser.locator(
        '[data-slot="context-sidebar"] [data-slot="settings-sidebar-status"]'
      )
    ).toHaveText("No settings match.");

    // Escape clears the query: every page is back.
    await search.focus();
    await browser.keyboard.press("Escape");
    await expect(search).toHaveValue("");
    await expect(sidebar.getByRole("link", "Tags")).toBeVisible();

    await back.tap();
    await expect
      .poll(async () =>
        new URL(await browser.evaluate("location.href")).pathname.replace(
          /\/$/u,
          ""
        )
      )
      .toBe(`/${workspaceId}`);
    await expect(screen.getByRole("navigation", "Workspace")).toBeVisible();
  });

  test("the Notifications page orders its list from its Display popover", async ({
    app,
    screen,
  }) => {
    await app.open(`/${workspaceId}/notifications`);

    // The person's own pages open in the settings dialog.
    const display = screen
      .getByRole("dialog", "Notifications")
      .getByRole("button", "Display");

    await expect(display).toBeVisible({ timeout: 15_000 });
    // The ordering left the view bar.
    await expect(screen.getByRole("button", "Oldest first")).toHaveCount(0);

    await display.tap();
    const oldest = screen.getByRole("button", "Oldest first");
    await expect(screen.getByRole("button", "Newest first")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await oldest.tap();
    await expect(oldest).toHaveAttribute("aria-pressed", "true");
    await expect(screen.getByRole("button", "Mark all as read")).toBeVisible();
  });
});

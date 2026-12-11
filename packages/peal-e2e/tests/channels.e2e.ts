import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannels } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The Channels list (DESIGN.md, Data lists, entity rows; INTERACTIONS.md,
// Channels List): full-width 50px rows with their highlight inset 8px, a ⋯
// button hidden until the row is under the pointer or has focus, and the
// row's actions in its menu: Rename and Disconnect open their dialogs and
// give focus back to the ⋯ button, Turn off and Turn on change the status,
// Reconnect opens the platform's sign-in for the account. The unit tests'
// host draws no ::before, runs no transition and moves no real focus, so a
// browser checks them here.
const run = randomUUID();
const name = "Kai Example";

const handles = [
  "@channels-one@social.example",
  "@channels-two@social.example",
  "@channels-three@social.example",
] as const;

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-channels@`);

// Synthetic, like the address.
const password = "synthetic channels journey password";

let workspaceId = "";
let channelIds: readonly string[] = [];

const RowsSchema = Schema.Struct({
  header: Schema.Boolean,
  rows: Schema.Array(
    Schema.Struct({
      height: Schema.Number,
      highlightLeft: Schema.String,
      highlightRight: Schema.String,
      left: Schema.Number,
      menuOpacity: Schema.String,
      panelLeft: Schema.Number,
      top: Schema.Number,
      width: Schema.Number,
      panelWidth: Schema.Number,
    })
  ),
});

// The rows' boxes against the list's, their highlight's inset, how visible
// their ⋯ button is, and whether the column header shows.
const rowsNow = async (browser: Browser) =>
  Schema.decodeUnknownSync(RowsSchema)(
    await browser.evaluate(`(() => {
      const list = document.querySelector('[data-slot="data-list"]');
      const panel = list.getBoundingClientRect();
      const header = document.querySelector('[data-slot="data-column-header"]');
      const rows = [...list.querySelectorAll('[data-slot="data-row"]')];
      return {
        header: header !== null && getComputedStyle(header).display !== "none",
        rows: rows.map((row) => {
          const box = row.getBoundingClientRect();
          const before = getComputedStyle(row, "::before");
          const menu = row.querySelector('[data-slot="data-row-menu"]');
          return {
            height: box.height,
            highlightLeft: before.left,
            highlightRight: before.right,
            left: box.left,
            menuOpacity: getComputedStyle(menu).opacity,
            panelLeft: panel.left,
            panelWidth: panel.width,
            top: box.top,
            width: box.width,
          };
        }),
      };
    })()`)
  );

// One row's ⋯ opacity, as the browser computes it now.
const menuOpacityOf = async (browser: Browser, index: number) => {
  const now = await rowsNow(browser);

  return now.rows[index]?.menuOpacity;
};

describe("the channels list", { serial: true }, () => {
  test("a member connects three channels", async ({ app, browser, screen }) => {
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

    channelIds = await seedChannels(browser, app.baseUrl, workspaceId, handles);
    expect(channelIds).toHaveLength(3);
  });

  test("rows run the list's width, 50px apart with their highlight inset 8px, and their ⋯ shows under the pointer", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    const list = screen.getByRole("list", "Connected accounts");
    const rows = list.getByRole("listitem");

    await expect
      .poll(
        async () => {
          await app.open(`/${workspaceId}/channels`);

          return await rows.count();
        },
        { timeout: 30_000 }
      )
      .toBe(3);

    // The pointer rests away from the rows.
    await browser.mouse.move(1430, 890);
    await expect
      .poll(async () => await menuOpacityOf(browser, 0), { timeout: 5000 })
      .toBe("0");

    const rest = await rowsNow(browser);
    const [first, second] = rest.rows;

    expect(rest.header).toBe(true);
    expect(first?.height).toBe(50);
    expect((second?.top ?? 0) - (first?.top ?? 0)).toBe(50);
    expect(first?.highlightLeft).toBe("8px");
    expect(first?.highlightRight).toBe("8px");
    // Edge to edge in the list, which runs the panel's width: no card.
    expect(first?.left).toBe(first?.panelLeft);
    expect(first?.width).toBe(first?.panelWidth);

    // Under the pointer, the row's ⋯ fades in.
    await browser.mouse.move(
      (first?.left ?? 0) + 200,
      (first?.top ?? 0) + (first?.height ?? 0) / 2
    );
    await expect
      .poll(async () => await menuOpacityOf(browser, 0), { timeout: 5000 })
      .toBe("1");
  });

  test("Rename from the ⋯ menu names the channel and gives focus back to the ⋯ button", async ({
    screen,
  }) => {
    const row = screen
      .getByRole("list", "Connected accounts")
      .getByRole("listitem")
      .nth(0);

    const more = row.getByRole("button", "More actions");

    await more.tap();
    await screen.getByRole("menuitem", "Rename").tap();

    const dialog = screen.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await screen.getByLabel("Name in Peal").fill("Synthetic launch feed");
    await dialog.getByRole("button", "Save").tap();

    await expect(dialog).toBeHidden();
    await expect(row.getByText("Synthetic launch feed")).toBeVisible();
    // The handle moves to the sub-line, after the platform.
    await expect(row.getByText(`Mastodon · ${handles[0]}`)).toBeVisible();
    await expect(more).toBeFocused();
  });

  test("Turn off from the row's context menu (Shift+F10), then the Turn on pill", async ({
    browser,
    screen,
  }) => {
    const row = screen
      .getByRole("list", "Connected accounts")
      .getByRole("listitem")
      .nth(1);

    const more = row.getByRole("button", "More actions");

    // Focus on the row's ⋯ shows it.
    await more.focus();
    await expect
      .poll(async () => await menuOpacityOf(browser, 1), { timeout: 5000 })
      .toBe("1");

    // The row itself (its context menu's target) is the stop before its
    // ⋯: Shift+Tab reaches it, and Shift+F10 opens the row's menu there.
    await browser.keyboard.press("Shift+Tab");
    await expect(
      browser.locator('[data-slot="context-menu-trigger"]').nth(1)
    ).toBeFocused();
    await browser.keyboard.press("Shift+F10");
    const menu = screen.getByRole("menu");
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitem", "Turn off").tap();

    await expect(row.getByText("Turned off")).toBeVisible();
    const turnOn = row.getByRole("button", `Turn on ${handles[1]}`);
    await expect(turnOn).toBeVisible();

    await turnOn.tap();
    await expect(row.getByText("Connected")).toBeVisible();
    await expect(turnOn).toBeHidden();
  });

  test("Disconnect from the ⋯ menu asks first, opening on Cancel; Escape gives focus back to ⋯, and confirming takes the row away", async ({
    browser,
    screen,
  }) => {
    const rows = screen
      .getByRole("list", "Connected accounts")
      .getByRole("listitem");

    const row = rows.nth(2);
    const more = row.getByRole("button", "More actions");

    await more.tap();
    await screen.getByRole("menuitem", "Disconnect").tap();

    const confirm = screen.getByRole("alertdialog");
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole("button", "Cancel")).toBeFocused();

    await browser.keyboard.press("Escape");
    await expect(confirm).toBeHidden();
    await expect(more).toBeFocused();
    await expect(rows).toHaveCount(3);

    await more.tap();
    await screen.getByRole("menuitem", "Disconnect").tap();
    await confirm.getByRole("button", "Disconnect").tap();

    await expect(rows).toHaveCount(2);
    await expect(screen.getByText(handles[2])).toBeHidden();
  });

  test("Reconnect from the ⋯ menu opens the platform's sign-in for the account", async ({
    app,
    browser,
    screen,
  }) => {
    const row = screen
      .getByRole("list", "Connected accounts")
      .getByRole("listitem")
      .nth(0);

    await row.getByRole("button", "More actions").tap();
    await screen.getByRole("menuitem", "Reconnect").tap();

    await expect(browser).toHaveURL(
      `${app.baseUrl}/${workspaceId}/channels/new/mastodon?reconnect=${channelIds[0] ?? ""}`
    );
  });

  test("at 390px the column header hides and the rows keep 50px", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 844, width: 390 });
    await app.open(`/${workspaceId}/channels`);
    await expect(
      screen.getByRole("list", "Connected accounts").getByRole("listitem")
    ).toHaveCount(2);

    const narrow = await rowsNow(browser);

    expect(narrow.header).toBe(false);

    for (const row of narrow.rows) {
      expect(row.height).toBe(50);
    }

    await browser.setViewport({ height: 900, width: 1440 });
  });
});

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
      menuTransition: Schema.String,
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
            menuTransition: getComputedStyle(menu).transitionDuration,
            panelLeft: panel.left,
            panelWidth: panel.width,
            top: box.top,
            width: box.width,
          };
        }),
      };
    })()`)
  );

// A row's ⋯, named for its channel.
const moreFor = (channel: string) => `More actions for ${channel}`;

// The rows' ⋯ names in the order the list shows them. Channels connected
// in the same moment are ordered by id, not by the order they were
// connected in, so a test finds a channel's row by its name, never by
// where it expects it.
const rowNamesNow = async (browser: Browser) =>
  Schema.decodeUnknownSync(Schema.Array(Schema.String))(
    await browser.evaluate(`[...document.querySelectorAll(
      '[data-slot="data-list"] [data-slot="data-row"]'
    )].map((row) => row.querySelector('[data-slot="data-row-menu"] button')?.getAttribute("aria-label") ?? "")`)
  );

// Where the row whose ⋯ is named for `channel` is in the list now.
const rowIndexOf = async (browser: Browser, channel: string) => {
  const names = await rowNamesNow(browser);
  const at = names.indexOf(moreFor(channel));

  expect(at).toBeGreaterThanOrEqual(0);

  return at;
};

// One row's ⋯ opacity, as the browser computes it now.
const menuOpacityOf = async (browser: Browser, index: number) => {
  const now = await rowsNow(browser);

  return now.rows[index]?.menuOpacity;
};

interface Pass {
  readonly colorScheme: "dark" | "light";
  readonly width: number;
}

// The rows' geometry in one theme at one width, the pointer away from them.
const measuredPass = async (browser: Browser, pass: Pass) => {
  const at = `${pass.colorScheme} ${String(pass.width)}`;

  await browser.emulateMedia({ colorScheme: pass.colorScheme });
  await browser.setViewport({ height: 900, width: pass.width });
  await browser.mouse.move(pass.width - 10, 890);
  await expect
    .poll(async () => await menuOpacityOf(browser, 0), { timeout: 5000 })
    .toBe("0");

  const rest = await rowsNow(browser);
  const [first, second] = rest.rows;

  expect(rest.header, at).toBe(true);
  expect(first?.height, at).toBe(50);
  expect((second?.top ?? 0) - (first?.top ?? 0), at).toBe(50);
  expect(first?.highlightLeft, at).toBe("8px");
  expect(first?.highlightRight, at).toBe("8px");
  // Edge to edge in the list, which runs the panel's width: no card.
  expect(first?.left, at).toBe(first?.panelLeft);
  expect(first?.width, at).toBe(first?.panelWidth);
  // The ⋯ fades on the control fade.
  expect(first?.menuTransition, at).toBe("0.15s");
};

// Each pass after the last, as one browser takes them.
const measuredPasses = async (
  browser: Browser,
  passes: readonly Pass[]
): Promise<void> => {
  const [pass, ...rest] = passes;

  if (pass === undefined) {
    return;
  }

  await measuredPass(browser, pass);
  await measuredPasses(browser, rest);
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

  test("rows run the list's width, 50px apart with their highlight inset 8px, at 1440 and 1024, light and dark, and their ⋯ shows under the pointer", async ({
    app,
    browser,
    screen,
  }) => {
    const rows = screen
      .getByRole("list", "Connected accounts")
      .getByRole("listitem");

    await browser.setViewport({ height: 900, width: 1440 });
    await expect
      .poll(
        async () => {
          await app.open(`/${workspaceId}/channels`);

          return await rows.count();
        },
        { timeout: 30_000 }
      )
      .toBe(3);

    await measuredPasses(browser, [
      { colorScheme: "light", width: 1440 },
      { colorScheme: "light", width: 1024 },
      { colorScheme: "dark", width: 1440 },
      { colorScheme: "dark", width: 1024 },
    ]);

    await browser.emulateMedia({ colorScheme: "light" });
    await browser.setViewport({ height: 900, width: 1440 });

    const atRest = await rowsNow(browser);
    const [first] = atRest.rows;

    // Under the pointer, the row's ⋯ fades in.
    await browser.mouse.move(
      (first?.left ?? 0) + 200,
      (first?.top ?? 0) + (first?.height ?? 0) / 2
    );
    await expect
      .poll(async () => await menuOpacityOf(browser, 0), { timeout: 5000 })
      .toBe("1");

    // Under reduced motion it shows at once.
    await browser.emulateMedia({ reducedMotion: "reduce" });

    const reduced = await rowsNow(browser);

    expect(reduced.rows[0]?.menuTransition).toBe("0s");
    await browser.emulateMedia({ reducedMotion: "no-preference" });
  });

  test("Rename from the ⋯ menu names the channel and gives focus back to the ⋯ button", async ({
    browser,
    screen,
  }) => {
    const row = screen
      .getByRole("list", "Connected accounts")
      .getByRole("listitem")
      .nth(await rowIndexOf(browser, handles[0]));

    await row.getByRole("button", moreFor(handles[0])).tap();
    await screen.getByRole("menuitem", "Rename").tap();

    const dialog = screen.getByRole("dialog");

    await expect(dialog).toBeVisible();
    await screen.getByLabel("Name in Peal").fill("Synthetic launch feed");
    await dialog.getByRole("button", "Save").tap();

    await expect(dialog).toBeHidden();
    await expect(row.getByText("Synthetic launch feed")).toBeVisible();
    // The handle moves to the sub-line, after the platform.
    await expect(row.getByText(`Mastodon · ${handles[0]}`)).toBeVisible();
    // The ⋯ takes focus back, named by the new name now.
    await expect(
      row.getByRole("button", moreFor("Synthetic launch feed"))
    ).toBeFocused();
  });

  test("Turn off from the keyboard; the Turn on pill shows the ⋯ while focused, opens the row's context menu on Shift+F10, and gives focus to the ⋯ once pressed", async ({
    browser,
    screen,
  }) => {
    const at = await rowIndexOf(browser, handles[1]);

    const row = screen
      .getByRole("list", "Connected accounts")
      .getByRole("listitem")
      .nth(at);

    const more = row.getByRole("button", moreFor(handles[1]));

    // Focus on the row's ⋯ shows it; from the keyboard its menu opens on
    // its first item.
    await more.focus();
    await expect
      .poll(async () => await menuOpacityOf(browser, at), { timeout: 5000 })
      .toBe("1");
    await browser.keyboard.press("Enter");

    const menu = screen.getByRole("menu");

    await expect(menu).toBeVisible();
    await menu.getByRole("menuitem", "Turn off").tap();

    await expect(row.getByText("Turned off")).toBeVisible();

    const turnOn = row.getByRole("button", `Turn on ${handles[1]}`);

    await expect(turnOn).toBeVisible();

    // Focus on the pill shows the ⋯ too; the list item stays out of the
    // tab order.
    await turnOn.focus();
    await expect
      .poll(async () => await menuOpacityOf(browser, at), { timeout: 5000 })
      .toBe("1");
    await expect(row).toHaveAttribute("tabindex", "-1");

    // Shift+F10 on the pill opens the row's context menu; Escape gives
    // focus back to the pill.
    await browser.keyboard.press("Shift+F10");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", "Turn on")).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(turnOn).toBeFocused();

    // The pill goes once the channel is on: focus is on the row's ⋯.
    await turnOn.tap();
    await expect(row.getByText("Connected")).toBeVisible();
    await expect(turnOn).toBeHidden();
    await expect(more).toBeFocused();
  });

  test("Disconnect from the ⋯ menu asks first, opening on Cancel; Escape gives focus back to ⋯, and once confirmed the row goes and focus moves to the next row, or the one before", async ({
    browser,
    screen,
  }) => {
    const rows = screen
      .getByRole("list", "Connected accounts")
      .getByRole("listitem");

    // The row after it takes focus once it goes, or the one before when it
    // is the last: read them from the list as it shows now.
    const names = await rowNamesNow(browser);
    const at = names.indexOf(moreFor(handles[2]));
    const focusAfter = names[at + 1] ?? names[at - 1] ?? "";

    expect(at).toBeGreaterThanOrEqual(0);

    const more = rows.nth(at).getByRole("button", moreFor(handles[2]));

    // The last test left focus on another row's ⋯, whose tooltip may show
    // over this row's ⋯: Escape closes it.
    await browser.keyboard.press("Escape");
    await expect(screen.getByRole("tooltip")).toBeHidden();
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
    // Its neighbour takes focus, on its ⋯.
    await expect(screen.getByRole("button", focusAfter)).toBeFocused();
  });

  test("Reconnect from the ⋯ menu opens the platform's sign-in for the account", async ({
    app,
    browser,
    screen,
  }) => {
    const row = screen
      .getByRole("list", "Connected accounts")
      .getByRole("listitem")
      .nth(await rowIndexOf(browser, "Synthetic launch feed"));

    await row.getByRole("button", moreFor("Synthetic launch feed")).tap();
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

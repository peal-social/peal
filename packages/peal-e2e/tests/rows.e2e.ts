import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The Posts list's rows (DESIGN.md, Data lists; INTERACTIONS.md, Posts
// List): j and k move keyboard focus from row to row and the focused row
// draws the cursor's ring on its highlight, x selects the row, Escape clears
// the selection. The unit tests' host moves no real focus and draws no
// ::before, so a browser checks them here.
const run = randomUUID();
const name = "Sam Example";
const handle = "@rows@social.example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-rows@`);

// Synthetic, like the address.
const password = "synthetic rows journey password";

const drafts = [
  "A first synthetic draft for the rows journey.",
  "A second synthetic draft for the rows journey.",
] as const;

let workspaceId = "";

const RowsSchema = Schema.Struct({
  focusedIndex: Schema.Number,
  rows: Schema.Array(
    Schema.Struct({
      height: Schema.Number,
      highlightLeft: Schema.String,
      highlightRight: Schema.String,
      ring: Schema.String,
      top: Schema.Number,
    })
  ),
});

// The rows' boxes, their highlight's inset and ring, and which one has focus.
const rowsNow = async (browser: Browser) =>
  Schema.decodeUnknownSync(RowsSchema)(
    await browser.evaluate(`(() => {
      const rows = [...document.querySelectorAll('[data-slot="data-row"]')];
      return {
        focusedIndex: rows.indexOf(document.activeElement),
        rows: rows.map((row) => {
          const box = row.getBoundingClientRect();
          const before = getComputedStyle(row, "::before");
          return {
            height: box.height,
            highlightLeft: before.left,
            highlightRight: before.right,
            ring: before.boxShadow,
            top: box.top,
          };
        }),
      };
    })()`)
  );

const DatesSchema = Schema.Array(
  Schema.Struct({
    height: Schema.Number,
    lineHeight: Schema.Number,
    lines: Schema.Number,
  })
);

// Each row's date: how many lines its text takes (by the distinct tops of its
// line boxes) and how tall it is against its line height (DESIGN.md, Data
// lists: the date stays on one line).
const datesNow = async (browser: Browser) =>
  Schema.decodeUnknownSync(DatesSchema)(
    await browser.evaluate(`(() => {
      const rows = [...document.querySelectorAll('[data-slot="data-row"]')];
      return rows.map((row) => {
        const date = row.querySelector('[data-slot="data-row-date"]');
        const range = document.createRange();
        range.selectNodeContents(date);
        const lines = new Set(
          [...range.getClientRects()].map((rect) => Math.round(rect.top))
        ).size;
        return {
          height: range.getBoundingClientRect().height,
          lineHeight: Number.parseFloat(getComputedStyle(date).lineHeight),
          lines,
        };
      });
    })()`)
  );

// The widest real identifier, "POST-WMWM", set in the first row's identifier
// column: whether it fits without being cut.
const widestIdFits = async (browser: Browser) =>
  Schema.decodeUnknownSync(Schema.Boolean)(
    await browser.evaluate(`(() => {
      const id = document.querySelector('[data-slot="data-row-id"]');
      const probe = id.cloneNode(false);
      probe.textContent = "POST-WMWM";
      id.after(probe);
      const fits = probe.scrollWidth <= probe.clientWidth;
      probe.remove();
      return fits;
    })()`)
  );

const BarSchema = Schema.Struct({
  barReach: Schema.Number,
  barTop: Schema.Number,
  rowBottom: Schema.Number,
  scrollPadding: Schema.Number,
});

// The selection bar's top edge and how far it reaches up from the window's
// bottom (its height and its offset), the focused row's bottom edge, and the
// scroll padding the list's pane keeps at the bottom.
const barNow = async (browser: Browser) =>
  Schema.decodeUnknownSync(BarSchema)(
    await browser.evaluate(`(() => {
      const bar = document.querySelector('[data-slot="selection-bar"]').getBoundingClientRect();
      const pane = document.querySelector('[data-slot="data-list-scroller"]');
      return {
        barReach: window.innerHeight - bar.top,
        barTop: bar.top,
        rowBottom: document.activeElement.getBoundingClientRect().bottom,
        scrollPadding: Number.parseFloat(getComputedStyle(pane).scrollPaddingBottom),
      };
    })()`)
  );

// The light theme's --brand-focus, #415eee, as the browser computes it.
const focusRing = "rgb(65, 94, 238) 0px 0px 0px 1px inset";

describe("the posts list's rows", { serial: true }, () => {
  test("a member writes two drafts", async ({ app, browser, screen }) => {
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

    await seedChannel(browser, app.baseUrl, workspaceId, handle);

    // One after the other, as a member writes them.
    const wrote = async (text: string) => {
      await app.open(`/${workspaceId}/posts/new`);
      await expect(screen.getByRole("heading", "New post")).toBeVisible();
      await screen.getByLabel(handle).tap();
      await screen.getByRole("textbox", "Text for all channels").fill(text);
      await screen.getByRole("button", "Save as draft").tap();
      await expect(screen.getByText("Draft saved.")).toBeVisible();
    };

    await wrote(drafts[0]);
    await wrote(drafts[1]);
  });

  test("rows are 44px apart, their highlight inset 8px; j and k move focus and the ring, x selects and Escape clears", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    const list = screen.getByRole("listbox", "All posts");
    const rows = list.getByRole("option");

    // The list reads the posts once they are recorded, a moment after the
    // save: open it again until both drafts show.
    await expect
      .poll(
        async () => {
          await app.open(`/${workspaceId}/posts`);

          return await rows.count();
        },
        { timeout: 30_000 }
      )
      .toBe(2);

    const rest = await rowsNow(browser);
    const [first, second] = rest.rows;

    expect(first?.height).toBe(44);
    expect((second?.top ?? 0) - (first?.top ?? 0)).toBe(44);
    expect(first?.highlightLeft).toBe("8px");
    expect(first?.highlightRight).toBe("8px");
    expect(first?.ring).toBe("none");

    // Posts list rows show `firstLine` as primary title (matching Calendar) and
    // expose an accessible `uiLinkButton` row-open link (`Open the post`).
    await expect(
      browser.locator('[data-slot="data-row-title"]').nth(0)
    ).toContainText("synthetic draft for the rows journey.");
    await expect(
      browser
        .locator('[data-slot="data-row"] [data-slot="button"][data-row-open]')
        .nth(0)
    ).toHaveAttribute("aria-label", "Open the post");

    // Search matches BOTH `firstLine` text and channel handle.
    const search = browser.locator('input[name="posts-search"]');
    await search.fill("first synthetic draft");
    await expect(rows).toHaveCount(1);
    await search.fill(handle);
    await expect(rows).toHaveCount(2);
    await search.fill("");
    await expect(rows).toHaveCount(2);

    // Header "Import from a file" is visible on Posts list and Drafts (text pill
    // on desktop, compact icon-only at 390px mobile) and hidden on Calendar and
    // Approvals — both via direct routes and via in-place view switches.
    const importLink = browser
      .locator('[data-slot="workspace-header-actions"]')
      .getByRole("link", "Import from a file");

    await expect(importLink).toBeVisible();

    await app.open(`/${workspaceId}/drafts`);
    await expect(importLink).toBeVisible();

    await app.open(`/${workspaceId}/calendar`);
    await expect(importLink).toHaveCount(0);

    await app.open(`/${workspaceId}/approvals`);
    await expect(importLink).toHaveCount(0);

    await app.open(`/${workspaceId}/posts`);
    await expect(rows).toHaveCount(2);
    await expect(importLink).toBeVisible();

    // Clicking the Approvals tab (`status=awaitingApproval`) hides Import.
    const viewTabs = screen.getByRole("navigation", "Views");
    await viewTabs.getByRole("link", "Needs approval").tap();
    await expect
      .poll(async () => await browser.evaluate<string>("location.search"))
      .toContain("status=awaitingApproval");
    await expect(importLink).toHaveCount(0);

    await viewTabs.getByRole("link", "All posts").tap();
    await expect(importLink).toBeVisible();

    // Switching to Calendar via the Display popover (`layout=calendar`) hides Import.
    await screen.getByRole("button", "Display").tap();
    await screen.getByRole("button", "Calendar").tap();
    await expect
      .poll(async () => await browser.evaluate<string>("location.search"))
      .toContain("layout=calendar");
    await expect(importLink).toHaveCount(0);

    await screen.getByRole("button", "Display").tap();
    await screen.getByRole("button", "List").tap();
    await expect(importLink).toBeVisible();
    await expect(rows).toHaveCount(2);

    // On 390×844 mobile: POST-XXXX and row-open link hide, compact date renders,
    // titles stay genuinely readable (>= 120px wide), header Import is compact
    // icon-only (28×28 fine), and zero horizontal overflow occurs.
    await browser.setViewport({ height: 844, width: 390 });

    const mobileRows = Schema.decodeUnknownSync(
      Schema.Struct({
        idHidden: Schema.Boolean,
        importHeight: Schema.Number,
        importLabel: Schema.NullOr(Schema.String),
        importWidth: Schema.Number,
        noOverflow: Schema.Boolean,
        openHidden: Schema.Boolean,
        titleWidth: Schema.Number,
      })
    )(
      await browser.evaluate(`(() => {
        const row = document.querySelector('[data-slot="data-row"]');
        const idEl = row.querySelector('[data-slot="data-row-id"]');
        const openEl = row.querySelector('[data-row-open]');
        const titleEl = row.querySelector('[data-slot="data-row-title"]');
        const main = document.querySelector('[data-slot="workspace-main"]');
        const importBtn = document.querySelector('[data-slot="header-icon-action"]');
        const importBox = importBtn ? importBtn.getBoundingClientRect() : null;
        return {
          idHidden: getComputedStyle(idEl).display === "none",
          importHeight: importBox ? Math.round(importBox.height) : 0,
          importLabel: importBtn ? importBtn.getAttribute("aria-label") : null,
          importWidth: importBox ? Math.round(importBox.width) : 0,
          noOverflow: main.scrollWidth <= main.clientWidth + 1,
          openHidden: getComputedStyle(openEl.parentElement).display === "none",
          titleWidth: Math.round(titleEl.getBoundingClientRect().width),
        };
      })()`)
    );

    expect(mobileRows.idHidden).toBe(true);
    expect(mobileRows.openHidden).toBe(true);
    expect(mobileRows.noOverflow).toBe(true);
    expect(mobileRows.titleWidth).toBeGreaterThanOrEqual(120);
    expect(mobileRows.importLabel).toBe("Import from a file");
    expect(mobileRows.importWidth).toBe(28);
    expect(mobileRows.importHeight).toBe(28);
    await browser.setViewport({ height: 900, width: 1440 });

    // Dates stay on one line at both widths, and the identifier column holds
    // the widest real identifier.
    const measuredAt = async (width: number) => {
      await browser.setViewport({ height: 900, width });

      return {
        dates: await datesNow(browser),
        idFits: await widestIdFits(browser),
      };
    };

    const wide = await measuredAt(1440);
    const narrow = await measuredAt(1024);

    expect(wide.dates).toHaveLength(2);
    expect(narrow.dates).toHaveLength(2);

    for (const date of [...wide.dates, ...narrow.dates]) {
      // One line box: a second line would double the text's height.
      expect(date.lines).toBe(1);
      expect(date.height).toBeLessThan(date.lineHeight * 2);
    }

    expect(wide.idFits).toBe(true);
    expect(narrow.idFits).toBe(true);

    await browser.setViewport({ height: 900, width: 1440 });

    // The pointer rests away from the rows, so it makes no row active.
    await browser.mouse.move(1430, 890);

    // j puts keyboard focus on the first row, which draws the ring.
    await browser.keyboard.press("j");
    await expect(list).toHaveAttribute("data-modality", "keyboard");
    await expect(rows.nth(0)).toBeFocused();
    const firstFocused = await rowsNow(browser);
    expect(firstFocused.rows[0]?.ring).toBe(focusRing);

    await browser.keyboard.press("j");
    await expect(rows.nth(1)).toBeFocused();

    const moved = await rowsNow(browser);
    expect(moved.focusedIndex).toBe(1);
    expect(moved.rows[1]?.ring).toBe(focusRing);
    expect(moved.rows[0]?.ring).toBe("none");

    await browser.keyboard.press("k");
    await expect(rows.nth(0)).toBeFocused();

    // x selects the row under the cursor; Escape clears the selection and
    // keeps the cursor where it was.
    await browser.keyboard.press("x");
    await expect(rows.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(rows.nth(0).getByRole("checkbox")).toHaveAttribute(
      "aria-checked",
      "true"
    );
    const selected = await rowsNow(browser);
    expect(selected.rows[0]?.ring).toBe(focusRing);

    await browser.keyboard.press("Escape");
    await expect(rows.nth(0)).toHaveAttribute("aria-selected", "false");
    await expect(rows.nth(0)).toBeFocused();
  });

  test("while the selection bar shows, the list's pane keeps it clear of a focused row", async ({
    browser,
    screen,
  }) => {
    const rows = screen.getByRole("listbox", "All posts").getByRole("option");

    // The first row still has the cursor from the last test; k keeps it
    // there, and x shows the selection bar.
    await browser.mouse.move(1430, 10);
    await browser.keyboard.press("k");
    await expect(rows.nth(0)).toBeFocused();
    await browser.keyboard.press("x");
    await expect(rows.nth(0)).toHaveAttribute("aria-selected", "true");

    await browser.keyboard.press("j");
    await expect(rows.nth(1)).toBeFocused();

    // The pane's scroll padding covers the bar's height and offset, so a row
    // scrolled to the nearest edge stops above it (WCAG 2.4.11).
    const bar = await barNow(browser);

    expect(bar.scrollPadding).toBeGreaterThanOrEqual(bar.barReach);
    expect(bar.rowBottom).toBeLessThanOrEqual(bar.barTop);

    // Below 640px the selection bar sits 8px above the bottom tab bar,
    // never over it (DESIGN.md, Breakpoints).
    const size = Schema.decodeUnknownSync(Schema.Array(Schema.Number))(
      await browser.evaluate("[innerWidth, innerHeight]")
    );

    await browser.setViewport({ height: 844, width: 390 });

    const gap = await browser.evaluate<number>(`(() => {
      const selection = document.querySelector('[data-slot="selection-bar"]').getBoundingClientRect();
      const tabs = document.querySelector('[data-slot="bottom-bar-nav"]').getBoundingClientRect();
      return Math.round(tabs.top - selection.bottom);
    })()`);

    expect(gap).toBeGreaterThanOrEqual(8);
    await browser.setViewport({
      height: size[1] ?? 900,
      width: size[0] ?? 1440,
    });

    await browser.keyboard.press("Escape");
    await expect(rows.nth(0)).toHaveAttribute("aria-selected", "false");
  });

  test("Tab reaches the list once, on its active row; j and k move it; Shift+F10 opens that row's menu", async ({
    app,
    browser,
    screen,
  }) => {
    const list = screen.getByRole("listbox", "All posts");
    const rows = list.getByRole("option");
    const menu = screen.getByRole("menu");

    // Opened afresh, no row is active yet.
    await app.open(`/${workspaceId}/posts`);
    await expect(rows).toHaveCount(2);
    await browser.mouse.move(1430, 890);

    // Nothing with no role sits between the listbox and its options as a
    // focusable element (WCAG 4.1.2), and only the first row, its checkbox
    // and its link are tab stops in the rows.
    const tree = Schema.decodeUnknownSync(
      Schema.Struct({
        rowStops: Schema.Number,
        stopsElsewhere: Schema.Number,
        unnamed: Schema.Number,
      })
    )(
      await browser.evaluate(`(() => {
        const list = document.querySelector('[role="listbox"]');
        const rows = [...list.querySelectorAll('[role="option"]')];
        const stops = [...list.querySelectorAll('a[href], button, [tabindex]')].filter(
          (el) => el.tabIndex >= 0 && el.closest('[role="option"]') !== null
        );
        return {
          rowStops: rows.filter((row) => row.tabIndex >= 0).length,
          stopsElsewhere: stops.filter((el) => el.closest('[role="option"]') !== rows[0]).length,
          unnamed: [...list.querySelectorAll('div[tabindex]:not([role])')].length,
        };
      })()`)
    );

    expect(tree).toEqual({ rowStops: 1, stopsElsewhere: 0, unnamed: 0 });

    // Shift+Tab from the row goes to its group's header, the control
    // before it, and Tab comes back to the row: nothing around the row is
    // a stop of its own.
    await rows.nth(0).focus();
    await browser.keyboard.press("Shift+Tab");
    await expect(list.getByRole("button", "Drafts")).toBeFocused();
    await browser.keyboard.press("Tab");
    await expect(rows.nth(0)).toBeFocused();
    await expect(rows.nth(0)).toHaveAttribute("data-active", "true");

    await browser.keyboard.press("j");
    await expect(rows.nth(1)).toBeFocused();
    await browser.keyboard.press("k");
    await expect(rows.nth(0)).toBeFocused();
    await browser.keyboard.press("j");
    await expect(rows.nth(1)).toBeFocused();

    // Shift+F10 opens the menu on the active row itself, and Escape gives
    // focus back to it.
    await browser.keyboard.press("Shift+F10");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", "Open the post")).toBeVisible();
    // The open menu is modal, so the list is out of the accessibility tree
    // meanwhile: find the row by its slot.
    await expect(
      browser.locator('[data-slot="data-row"]').nth(1)
    ).toHaveAttribute("data-popup-open", "");
    await browser.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(rows.nth(1)).toBeFocused();

    // Below lg (390×844 mobile), opening a row's inspector renders a true modal
    // Drawer bottom sheet (role="dialog", aria-modal="true", z-50, holdModal,
    // focus trap/restore, topmost Escape even when rows are selected behind the
    // scrim) whose action strip sits below the header with zero overflow.
    await browser.setViewport({ height: 844, width: 390 });
    await rows.nth(0).focus();
    await browser.keyboard.press("x");
    await expect(rows.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(browser.locator('[data-slot="selection-bar"]')).toBeVisible();

    await rows.nth(0).tap();

    const inspector = browser.locator('[data-slot="inspector-pane"]');
    await expect(inspector).toBeVisible();
    await expect(inspector).toHaveAttribute("role", "dialog");
    await expect(inspector).toHaveAttribute("aria-modal", "true");
    await expect(inspector).toHaveAttribute("data-side", "bottom");

    const sheetLayout = Schema.decodeUnknownSync(
      Schema.Struct({
        actionsBelowHeader: Schema.Boolean,
        anchoredBottom: Schema.Boolean,
        focusInside: Schema.Boolean,
        noOverflow: Schema.Boolean,
        titleWidth: Schema.Number,
        viewportFixedZ50: Schema.Boolean,
      })
    )(
      await browser.evaluate(`(() => {
        const pane = document.querySelector('[data-slot="inspector-pane"]');
        const viewport = document.querySelector('[data-slot="inspector-viewport"]');
        const header = pane.querySelector('[data-slot="inspector-header"]').getBoundingClientRect();
        const actions = pane.querySelector('[data-slot="inspector-actions"]').getBoundingClientRect();
        const title = pane.querySelector('[data-slot="inspector-header"] h2').getBoundingClientRect();
        const paneBox = pane.getBoundingClientRect();
        const viewportStyle = viewport ? getComputedStyle(viewport) : null;
        return {
          actionsBelowHeader: actions.top >= header.bottom - 1,
          anchoredBottom: Math.abs(paneBox.bottom - innerHeight) <= 1,
          focusInside: pane.contains(document.activeElement),
          noOverflow: pane.scrollWidth <= pane.clientWidth + 1 && paneBox.right <= innerWidth + 1,
          titleWidth: Math.round(title.width),
          viewportFixedZ50:
            viewportStyle !== null &&
            viewportStyle.position === "fixed" &&
            Number(viewportStyle.zIndex) >= 50,
        };
      })()`)
    );

    expect(sheetLayout.actionsBelowHeader).toBe(true);
    expect(sheetLayout.anchoredBottom).toBe(true);
    expect(sheetLayout.focusInside).toBe(true);
    expect(sheetLayout.noOverflow).toBe(true);
    expect(sheetLayout.titleWidth).toBeGreaterThan(80);
    expect(sheetLayout.viewportFixedZ50).toBe(true);

    // holdModal suppresses background shortcuts behind the scrim (c does not open composer).
    await browser.keyboard.press("c");
    await expect(browser.locator('[data-slot="composer-dialog"]')).toHaveCount(
      0
    );

    // Topmost Escape dismisses ONLY the modal inspector sheet (row 0 stays selected)
    // and restores focus to the row that opened it.
    await browser.keyboard.press("Escape");
    await expect(inspector).toBeHidden();
    await expect(rows.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(browser.locator('[data-slot="selection-bar"]')).toBeVisible();
    await expect(rows.nth(0)).toBeFocused();

    // A second Escape now reaches the list and clears the selection.
    await browser.keyboard.press("Escape");
    await expect(browser.locator('[data-slot="selection-bar"]')).toHaveCount(0);

    // Viewport crossing < 1024px <-> >= 1024px transitions cleanly without
    // losing inspector state or leaking inert attributes.
    await rows.nth(0).tap();
    await expect(inspector).toHaveAttribute("role", "dialog");
    await browser.setViewport({ height: 800, width: 1280 });
    await expect(
      browser.locator('aside[data-slot="inspector-pane"]')
    ).toBeVisible();

    const crossedToDesktop = Schema.decodeUnknownSync(
      Schema.Struct({
        mainInert: Schema.Boolean,
        tagName: Schema.String,
      })
    )(
      await browser.evaluate(`(() => ({
        mainInert:
          document.querySelector('[data-slot="workspace-main"]')?.closest('[inert]') !== null ||
          document.querySelector('[data-slot="workspace-header"]')?.closest('[inert]') !== null,
        tagName: document.querySelector('[data-slot="inspector-pane"]').tagName.toLowerCase(),
      }))()`)
    );

    expect(crossedToDesktop).toEqual({ mainInert: false, tagName: "aside" });

    // Background keyboard navigation works again on desktop (holdModal released).
    await rows.nth(0).focus();
    await browser.keyboard.press("j");
    await expect(rows.nth(1)).toBeFocused();

    await browser.setViewport({ height: 844, width: 390 });
    await expect(inspector).toHaveAttribute("role", "dialog");
    await expect(inspector).toHaveAttribute("aria-modal", "true");
    await browser.keyboard.press("Escape");
    await expect(inspector).toBeHidden();
    expect(
      await browser.evaluate<boolean>(
        `document.querySelector('[data-slot="workspace-main"]')?.closest('[inert]') !== null`
      )
    ).toBe(false);
  });
});

import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannels } from "./support/channels.ts";
import { settled } from "./support/settled.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// Every error the page reports: what it writes with console.error, and the
// errors nothing caught, which is where React's hydration error (#418 in a
// production build: the server's HTML did not match the browser's first
// render) arrives. Kept on the window, which each page load starts again.
const errorsKept = `(() => {
  const errors = [];
  Object.defineProperty(window, "__pealErrors", { value: errors });
  const write = console.error.bind(console);
  console.error = (...args) => {
    errors.push(args.map(String).join(" "));
    write(...args);
  };
  addEventListener("error", (event) => {
    errors.push(String(event.error ?? event.message));
  });
  addEventListener("unhandledrejection", (event) => {
    errors.push(String(event.reason));
  });
})()`;

// A workspace's main pages, which a new workspace opens with nothing in it.
const pages = [
  "",
  "/platforms",
  "/blogs",
  "/channels",
  "/posts",
  "/posts?layout=calendar",
  "/posts/import",
  "/media",
  "/analytics",
  "/inbox",
  "/ads",
  "/editor",
  "/notifications",
  "/billing",
  "/settings",
  "/settings/members",
  "/settings/invitations",
  "/settings/security",
  "/settings/account",
  "/settings/api-keys",
  "/settings/webhooks",
  "/settings/tags",
  "/settings/signatures",
  "/settings/channel-sets",
  "/settings/queues",
  "/settings/follow-ups",
  "/settings/messages",
  "/settings/assistant",
  "/settings/agent",
];

// Pages of the same workspace once it holds channels, which their lists,
// filters and pickers read in the browser: each still loads with no error.
const channelPages = ["", "/channels", "/posts", "/settings"];

// The text of the page's main region.
const mainText = `document.querySelector("main")?.textContent ?? ""`;

interface PageErrors {
  readonly errors: readonly string[];
  readonly page: string;
}

// Run async checks sequentially over a list without triggering loop-await lints.
const runInOrder = async <T>(
  items: readonly T[],
  fn: (item: T) => Promise<void>
): Promise<void> => {
  const [first, ...rest] = items;

  if (first === undefined) {
    return;
  }

  await fn(first);
  await runInOrder(rest, fn);
};

// Whether the page settles within 20 seconds.
const settles = async (browser: Browser): Promise<boolean> => {
  try {
    await expect
      .poll(async () => await browser.evaluate<boolean>(settled), {
        timeout: 20_000,
      })
      .toBe(true);

    return true;
  } catch {
    return false;
  }
};

// Opens one page from the server, waits for it to settle, and answers what
// it reported: a page that never settles is reported too, and so is one
// whose main region, settled, lacks the text it must show (`shows`). The
// next one opens all the same.
const errorsOn = async (
  browser: Browser,
  baseUrl: string,
  workspaceId: string,
  path: string,
  shows: string | null
): Promise<PageErrors> => {
  await browser.goto(`${baseUrl}/${workspaceId}${path}`);

  const done = await settles(browser);
  const errors = await browser.evaluate<string[]>("window.__pealErrors ?? []");
  const text = await browser.evaluate<string>(mainText);

  const missing =
    done && shows !== null && !text.includes(shows)
      ? [`settled without showing “${shows}”`]
      : [];

  return {
    errors: done
      ? [...missing, ...errors]
      : ["never settled: still loading after 20 s", ...errors],
    page: path === "" ? "/" : path,
  };
};

const run = randomUUID();
const password = "synthetic page loads password";

describe("a workspace's main pages", () => {
  test("load without an error in the console", async ({
    app,
    browser,
    screen,
  }) => {
    const email = credentials
      .user("member")
      .username.replace("@", `+${run}-pages@`);

    await confirmedAccount(app.baseUrl, {
      email,
      name: "Sam Example",
      password,
    });
    await app.open("/login");
    await screen.getByLabel("Email").fill(email);
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    const { id: workspaceId } = await openedWorkspace(browser);

    await browser.addInitScript(errorsKept);

    // One page after the other, in the one browser, each one's errors
    // kept, so a run names every page that reports one.
    const errorsOnEach = async (
      paths: readonly string[],
      shows: string | null
    ): Promise<readonly PageErrors[]> => {
      const [path, ...rest] = paths;

      if (path === undefined) {
        return [];
      }

      const first = await errorsOn(
        browser,
        app.baseUrl,
        workspaceId,
        path,
        shows
      );

      return [first, ...(await errorsOnEach(rest, shows))];
    };

    const withinPlan = await errorsOnEach(pages, null);

    await seedChannels(
      browser,
      app.baseUrl,
      workspaceId,
      ["one", "two", "three"].map((name) => `@${name}@social.example`)
    );

    const withChannels = await errorsOnEach(channelPages, null);

    expect(
      [
        ...withinPlan,
        ...withChannels.map(({ errors, page }) => ({
          errors,
          page: `${page} (with channels)`,
        })),
      ].filter(({ errors }) => errors.length > 0)
    ).toEqual([]);
  });
});

// The workspace shell's layout at a width (DESIGN.md, Rail; Breakpoints):
// the rail's, the contextual sidebar's and the panel's boxes, whether the
// header's menu button shows,
// the sidebar's rows (their height and the distance from one to the next),
// and the view bar's height, whether every control's box is inside it, and
// how far its end group's right edge is from the bar's content edge.
const ShellLayout = Schema.Struct({
  menuShown: Schema.Boolean,
  panel: Schema.Struct({
    radius: Schema.String,
    right: Schema.Number,
    top: Schema.Number,
    x: Schema.Number,
  }),
  rail: Schema.Struct({
    items: Schema.Array(Schema.Number),
    switcher: Schema.Array(Schema.Number),
    width: Schema.Number,
  }),
  sidebarWidth: Schema.Number,
  rowHeights: Schema.Array(Schema.Number),
  rowPitches: Schema.Array(Schema.Number),
  viewBar: Schema.Struct({
    controlsInside: Schema.Boolean,
    endAligned: Schema.Boolean,
    height: Schema.Number,
  }),
});

const shellLayout = `(() => {
  const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
  const panel = document.querySelector('[data-slot="workspace-panel"]');
  const panelBox = panel.getBoundingClientRect();
  const items = [
    ...document.querySelectorAll('[data-slot="context-sidebar"] [data-slot="sidebar-item"]'),
  ];
  // Rows of one group, one after the other.
  const pairs = items
    .slice(1)
    .map((row, index) => [items[index], row])
    .filter(([before, row]) => before.parentElement === row.parentElement);
  const viewBar = document.querySelector('[data-slot="view-bar"]');
  const barBox = viewBar.getBoundingClientRect();
  const controls = [...viewBar.querySelectorAll("a, button, input")].map((control) =>
    control.getBoundingClientRect()
  );
  const end = viewBar.querySelector('[data-slot="view-bar-end"]').getBoundingClientRect();

  return {
    menuShown: (box('[aria-label="Open the menu"]')?.width ?? 0) > 0,
    panel: {
      radius: getComputedStyle(panel).borderTopLeftRadius,
      right: innerWidth - panelBox.right,
      // From the top of the row the sidebar and the panel share, under any
      // banner above the shell (the measurement consent's).
      top:
        panelBox.top -
        document.querySelector('[data-slot="workspace-frame"]').getBoundingClientRect().top,
      x: panelBox.x,
    },
    rail: (() => {
      const frameTop = document
        .querySelector('[data-slot="workspace-frame"]')
        .getBoundingClientRect().top;
      const switcher = box('[data-slot="rail-switcher"] [data-slot="icon-menu-trigger"]');

      return {
        // The items' tops, from the frame's.
        items: [
          ...document.querySelectorAll('[data-slot="app-rail-items"] [data-slot="rail-item"]'),
        ].map((item) => item.getBoundingClientRect().top - frameTop),
        switcher:
          switcher === undefined
            ? []
            : [switcher.x, switcher.y - frameTop, switcher.width, switcher.height],
        width: box('[data-slot="app-rail"]')?.width ?? 0,
      };
    })(),
    sidebarWidth: box('[data-slot="context-sidebar"]')?.width ?? 0,
    rowHeights: items.map((row) => row.getBoundingClientRect().height),
    rowPitches: pairs.map(
      ([before, row]) => row.getBoundingClientRect().top - before.getBoundingClientRect().top
    ),
    viewBar: {
      controlsInside:
        controls.length > 0 &&
        controls.every(
          (control) =>
            control.left >= barBox.left &&
            control.right <= barBox.right &&
            control.top >= barBox.top &&
            control.bottom <= barBox.bottom
        ),
      // The end group's right edge on the bar's content edge, to the pixel.
      endAligned:
        Math.abs(
          barBox.right - Number.parseFloat(getComputedStyle(viewBar).paddingRight) - end.right
        ) < 1,
      height: Math.round(barBox.height * 2) / 2,
    },
  };
})()`;

const layoutAt = async (browser: Browser) =>
  Schema.decodeUnknownSync(ShellLayout)(await browser.evaluate(shellLayout));

describe("the workspace shell", () => {
  test("shows the sidebar beside an inset panel wider than 880px, and at 880px opens it from the header over a full-bleed panel", async ({
    app,
    browser,
    screen,
  }) => {
    const email = credentials
      .user("member")
      .username.replace("@", `+${run}-shell@`);

    await confirmedAccount(app.baseUrl, {
      email,
      name: "Sam Example",
      password,
    });
    await app.open("/login");
    await screen.getByLabel("Email").fill(email);
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    const { id: workspaceId } = await openedWorkspace(browser);

    // With the sidebar, the Posts view bar is one 43px line holding every
    // control, its end group at the bar's right edge.
    await browser.setViewport({ height: 900, width: 1024 });
    await browser.goto(`${app.baseUrl}/${workspaceId}/posts`);
    expect(await settles(browser)).toBe(true);

    const laptop = await layoutAt(browser);

    expect(laptop.rail.width).toBe(48);
    expect(laptop.sidebarWidth).toBe(244);
    expect(laptop.viewBar).toEqual({
      controlsInside: true,
      endAligned: true,
      height: 43,
    });

    await browser.setViewport({ height: 900, width: 881 });

    const wide = await layoutAt(browser);

    // The rail: 48px, the switcher 38×32 at (8, 14), the items 32px on a
    // 38px pitch from 59px; the panel after the rail and the sidebar.
    expect(wide.rail.width).toBe(48);
    expect(wide.rail.switcher).toEqual([8, 14, 38, 32]);
    expect(wide.rail.items.slice(0, 2)).toEqual([59, 97]);
    expect(wide.sidebarWidth).toBe(244);
    expect(wide.panel).toEqual({ radius: "12px", right: 8, top: 8, x: 292 });
    expect(wide.menuShown).toBe(false);
    // The sidebar's rows: 28px tall, 1px apart.
    expect(wide.rowPitches.length).toBeGreaterThan(0);
    expect(new Set(wide.rowHeights)).toEqual(new Set([28]));
    expect(new Set(wide.rowPitches)).toEqual(new Set([29]));
    // At 881px, past the rail and the sidebar, the Posts bar keeps one 43px
    // line: narrower than 624px its New post is an icon pill (DESIGN.md,
    // View bar wrap rule), in English and in French.
    expect(wide.viewBar).toEqual({
      controlsInside: true,
      endAligned: true,
      height: 43,
    });

    // New post is a 28px icon pill that keeps its name.
    const newPost = Schema.decodeUnknownSync(
      Schema.Struct({ name: Schema.String, width: Schema.Number })
    )(
      await browser.evaluate(`(() => {
        const trigger = document.querySelector('[data-slot="view-bar-end"] [data-slot="button"]');
        return { name: trigger.textContent.trim(), width: trigger.getBoundingClientRect().width };
      })()`)
    );

    expect(newPost).toEqual({ name: "New post", width: 28 });

    await browser.goto(`${app.baseUrl}/fr/${workspaceId}/posts`);
    expect(await settles(browser)).toBe(true);

    const french = await layoutAt(browser);

    expect(french.viewBar).toEqual({
      controlsInside: true,
      endAligned: true,
      height: 43,
    });
    await browser.goto(`${app.baseUrl}/${workspaceId}/posts`);
    expect(await settles(browser)).toBe(true);

    await browser.setViewport({ height: 900, width: 880 });

    const narrow = await layoutAt(browser);

    // At 880px the contextual sidebar hides, the rail stays and the panel
    // is full-bleed beside it.
    expect(narrow.sidebarWidth).toBe(0);
    expect(narrow.rail.width).toBe(48);
    expect(narrow.panel).toEqual({ radius: "0px", right: 0, top: 0, x: 48 });
    expect(narrow.menuShown).toBe(true);

    const menu = screen.getByRole("button", "Open the menu");
    await menu.tap();
    const drawer = screen.getByRole("dialog", "Workspace");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("link", "Posts")).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    // Escape gives focus back to the menu button that opened the drawer.
    await expect(menu).toBeFocused();

    // At 880px [ opens and closes the drawer, rather than collapsing the
    // hidden sidebar.
    await browser.keyboard.press("[");
    await expect(drawer).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(drawer).toBeHidden();

    // At 768px the panel takes the whole width: every control of the Posts
    // view bar is inside it and its end group ends at the bar's right edge.
    await browser.setViewport({ height: 900, width: 768 });

    const tablet = await layoutAt(browser);

    expect(tablet.viewBar.controlsInside).toBe(true);
    expect(tablet.viewBar.endAligned).toBe(true);

    // The drawer closes by itself when the window grows past 880px, and
    // focus goes to the page heading, since the menu button is hidden then.
    await menu.tap();
    await expect(drawer).toBeVisible();
    await browser.setViewport({ height: 900, width: 1024 });
    await expect(drawer).toBeHidden();
    await expect(screen.getByRole("heading", "Posts")).toBeFocused();

    // The view bar's Display icon button opens its popover, which holds the
    // layout switch, and Escape gives focus back to the button.
    const display = screen.getByRole("button", "Display");
    await display.tap();
    await expect(screen.getByRole("button", "Calendar")).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(screen.getByRole("button", "Calendar")).toBeHidden();
    await expect(display).toBeFocused();

    // At 1280×800 laptop width, view-bar search placeholders on Media,
    // Channels, and Platforms render unclipped inside their search inputs.
    await browser.setViewport({ height: 800, width: 1280 });

    await runInOrder(
      [
        `/${workspaceId}/media`,
        `/${workspaceId}/channels`,
        `/${workspaceId}/platforms`,
        `/fr/${workspaceId}/media`,
        `/fr/${workspaceId}/channels`,
        `/fr/${workspaceId}/platforms`,
      ],
      async (path) => {
        await browser.goto(`${app.baseUrl}${path}`);
        expect(await settles(browser)).toBe(true);

        const placeholderFits = await browser.evaluate<boolean>(`(() => {
          const input = document.querySelector('[data-slot="view-bar"] input[type="search"]');
          if (!input) return false;
          const style = getComputedStyle(input);
          const canvas = document.createElement("canvas");
          const ctx = canvas.getContext("2d");
          ctx.font = style.font;
          const textWidth = ctx.measureText(input.placeholder).width;
          const available = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          return textWidth <= available + 2;
        })()`);

        expect(placeholderFits, `Search placeholder clipped on ${path}`).toBe(
          true
        );
      }
    );

    // At 1280×800 laptop width, Inbox contextual sidebar tabs sit on ONE
    // horizontal line inside the 244px sidebar in both English and French.
    await runInOrder(
      [`/${workspaceId}/inbox`, `/fr/${workspaceId}/inbox`],
      async (path) => {
        await browser.goto(`${app.baseUrl}${path}`);
        expect(await settles(browser)).toBe(true);

        const inboxTabs = Schema.decodeUnknownSync(
          Schema.Struct({
            allInside: Schema.Boolean,
            singleLine: Schema.Boolean,
            tabCount: Schema.Number,
          })
        )(
          await browser.evaluate(`(() => {
            const sidebar = document.querySelector('[data-slot="context-sidebar"]').getBoundingClientRect();
            const tabs = [...document.querySelectorAll('[data-slot="context-sidebar"] [data-slot="view-tab"]')]
              .map((el) => el.getBoundingClientRect());
            const tops = tabs.map((t) => Math.round(t.top));
            return {
              allInside: tabs.every((t) => t.left >= sidebar.left && t.right <= sidebar.right + 1),
              singleLine: tabs.length === 3 && Math.max(...tops) - Math.min(...tops) <= 2,
              tabCount: tabs.length,
            };
          })()`)
        );

        expect(inboxTabs, `Inbox tabs wrapped on ${path}`).toEqual({
          allInside: true,
          singleLine: true,
          tabCount: 3,
        });
      }
    );

    // At 390×844 mobile width with coarse-pointer CSS rules active, view bars
    // across English & French routes (including Platforms and Analytics) stay
    // compact (<= 96px), fit within 0..390 with zero horizontal overflow, keep
    // 36×36 icon-only `.view-bar-action` circles across <button>, <a>, and
    // Media's <label data-slot="button" data-size="xs">, and compact Analytics'
    // Export [data-slot="popover-trigger"] to 36px.
    await browser.setViewport({ height: 844, width: 390 });

    await runInOrder(
      [
        `/${workspaceId}/posts`,
        `/${workspaceId}/posts?layout=calendar`,
        `/${workspaceId}/media`,
        `/${workspaceId}/channels`,
        `/${workspaceId}/platforms`,
        `/${workspaceId}/blogs`,
        `/${workspaceId}/analytics`,
        `/${workspaceId}/ads`,
        `/${workspaceId}/editor`,
        `/fr/${workspaceId}/posts`,
        `/fr/${workspaceId}/media`,
        `/fr/${workspaceId}/channels`,
        `/fr/${workspaceId}/platforms`,
        `/fr/${workspaceId}/analytics`,
      ],
      async (path) => {
        await browser.goto(`${app.baseUrl}${path}`);
        expect(await settles(browser)).toBe(true);

        const mobileBar = Schema.decodeUnknownSync(
          Schema.Struct({
            actionGeometryOk: Schema.Boolean,
            activatedCoarseRules: Schema.Number,
            barHeight: Schema.Number,
            exportHeightOk: Schema.Boolean,
            mainOverflows: Schema.Boolean,
            mediaLabelSizeOk: Schema.Boolean,
            viewBarOverflows: Schema.Boolean,
          })
        )(
          await browser.evaluate(`(() => {
            // Activate every compiled @media (pointer: coarse) rule live in CSSOM
            // so the real touch stylesheet geometry is verified in Chromium.
            let activatedCoarseRules = 0;
            const walkRules = (rules) => {
              if (!rules) return;
              for (const rule of rules) {
                if (rule.media && typeof rule.media.mediaText === "string" && rule.media.mediaText.includes("pointer: coarse")) {
                  rule.media.mediaText = rule.media.mediaText.replaceAll("(pointer: coarse)", "all");
                  activatedCoarseRules += 1;
                }
                if (rule.cssRules) walkRules(rule.cssRules);
              }
            };
            for (const sheet of document.styleSheets) {
              try {
                walkRules(sheet.cssRules);
              } catch {
                // Ignore cross-origin sheets if any.
              }
            }

            const main = document.querySelector('[data-slot="workspace-main"]');
            const bar = document.querySelector('[data-slot="view-bar"]');
            const isAds = ${JSON.stringify(path.endsWith("/ads"))};
            const isEmptyPage = document.querySelector('[data-slot="empty-state"][data-variant="page"]') !== null;
            if (bar === null && isAds && isEmptyPage) {
              return {
                actionGeometryOk: true,
                activatedCoarseRules,
                barHeight: 0,
                exportHeightOk: true,
                mainOverflows: main.scrollWidth > main.clientWidth + 1,
                mediaLabelSizeOk: true,
                viewBarOverflows: false,
              };
            }
            const barBox = bar.getBoundingClientRect();
            const action = bar.querySelector('.view-bar-action');
            const actionBox = action ? action.getBoundingClientRect() : null;
            const actionGeometryOk = actionBox === null
              ? true
              : Math.abs(actionBox.width - 36) <= 1 && Math.abs(actionBox.height - 36) <= 1;
            const isMedia = ${JSON.stringify(path.endsWith("/media"))};
            const isEmptyMedia = isMedia && isEmptyPage;
            const mediaLabel = isMedia
              ? bar.querySelector('label[data-slot="button"][data-size="xs"].view-bar-action')
              : null;
            const mediaLabelBox = mediaLabel ? mediaLabel.getBoundingClientRect() : null;
            const mediaLabelSizeOk = !isMedia
              ? true
              : isEmptyMedia
                ? mediaLabel === null
                : mediaLabelBox !== null &&
                  Math.abs(mediaLabelBox.width - 36) <= 1 &&
                  Math.abs(mediaLabelBox.height - 36) <= 1;
            const isAnalytics = ${JSON.stringify(path.endsWith("/analytics"))};
            const exportTrigger = isAnalytics
              ? bar.querySelector('[data-slot="popover-trigger"]')
              : null;
            const exportBox = exportTrigger ? exportTrigger.getBoundingClientRect() : null;
            const exportHeightOk = !isAnalytics
              ? true
              : exportBox !== null && Math.abs(exportBox.height - 36) <= 1;

            return {
              actionGeometryOk,
              activatedCoarseRules,
              barHeight: Math.round(barBox.height),
              exportHeightOk,
              mainOverflows: main.scrollWidth > main.clientWidth + 1,
              mediaLabelSizeOk,
              viewBarOverflows: barBox.right > innerWidth + 1 || bar.scrollWidth > bar.clientWidth + 1,
            };
          })()`)
        );

        expect(
          mobileBar.activatedCoarseRules,
          `No coarse-pointer rules activated on ${path}`
        ).toBeGreaterThan(0);
        expect(
          mobileBar.actionGeometryOk,
          `Action button not 36×36 under coarse pointer on ${path}`
        ).toBe(true);
        expect(
          mobileBar.mediaLabelSizeOk,
          `Media label action missing data-size="xs" or 36×36 on ${path}`
        ).toBe(true);
        expect(
          mobileBar.exportHeightOk,
          `Analytics Export trigger not compacted to 36px on ${path}`
        ).toBe(true);
        expect(
          mobileBar.barHeight,
          `Tall view bar on ${path}`
        ).toBeLessThanOrEqual(96);
        expect(
          mobileBar.mainOverflows,
          `Main horizontal overflow on ${path}`
        ).toBe(false);
        expect(
          mobileBar.viewBarOverflows,
          `View bar horizontal overflow on ${path}`
        ).toBe(false);
      }
    );

    // Platforms: seed one channel so connected and unconnected rows appear
    // together, verify Connect buttons line up vertically down the right edge,
    // and verify zero-match search exposes a Clear button that resets cleanly.
    await seedChannels(browser, app.baseUrl, workspaceId, [
      `@platforms-${run.slice(0, 8)}@social.example`,
    ]);
    await browser.setViewport({ height: 800, width: 1280 });
    await browser.goto(`${app.baseUrl}/${workspaceId}/platforms`);
    await expect
      .poll(async () => await browser.evaluate<boolean>(settled), {
        timeout: 20_000,
      })
      .toBe(true);

    const measurePlatformsAlignment = async (width: number, height: number) => {
      await browser.setViewport({ height, width });

      return Schema.decodeUnknownSync(
        Schema.Struct({
          connectCount: Schema.Number,
          connectedStatusCount: Schema.Number,
          maxLeftDelta: Schema.Number,
          noOverflow: Schema.Boolean,
          statusPrecedesConnect: Schema.Boolean,
        })
      )(
        await browser.evaluate(`(() => {
          const buttons = [...document.querySelectorAll('[data-slot-platform-connect]')];
          const lefts = buttons.map((el) => Math.round(el.getBoundingClientRect().left));
          const minLeft = Math.min(...lefts);
          const maxLeft = Math.max(...lefts);
          const main = document.querySelector('[data-slot="workspace-main"]');
          const statusEls = [...document.querySelectorAll('[data-slot="data-row-status"]')];
          const statusPrecedesConnect = statusEls.every((statusEl) => {
            const row = statusEl.closest('[data-slot="data-row"]');
            const connectBtn = row?.querySelector('[data-slot-platform-connect]');
            return (
              connectBtn !== null &&
              connectBtn !== undefined &&
              statusEl.getBoundingClientRect().right <= connectBtn.getBoundingClientRect().left + 1
            );
          });
          return {
            connectCount: buttons.length,
            connectedStatusCount: statusEls.length,
            maxLeftDelta: lefts.length > 0 ? maxLeft - minLeft : 999,
            noOverflow: main ? main.scrollWidth <= main.clientWidth + 1 : false,
            statusPrecedesConnect,
          };
        })()`)
      );
    };

    const platformsDesktop = await measurePlatformsAlignment(1280, 800);
    expect(platformsDesktop.connectCount).toBeGreaterThan(2);
    expect(platformsDesktop.connectedStatusCount).toBeGreaterThan(0);
    expect(platformsDesktop.maxLeftDelta).toBeLessThanOrEqual(1);
    expect(platformsDesktop.noOverflow).toBe(true);
    expect(platformsDesktop.statusPrecedesConnect).toBe(true);

    const platformsMobile = await measurePlatformsAlignment(390, 844);
    expect(platformsMobile.connectCount).toBeGreaterThan(2);
    expect(platformsMobile.connectedStatusCount).toBeGreaterThan(0);
    expect(platformsMobile.maxLeftDelta).toBeLessThanOrEqual(1);
    expect(platformsMobile.noOverflow).toBe(true);
    expect(platformsMobile.statusPrecedesConnect).toBe(true);

    await browser.setViewport({ height: 800, width: 1280 });

    const platformsSearch = browser.locator("#platforms-search");
    await platformsSearch.fill("zzznomatchplatform");
    await expect(screen.getByRole("button", "Clear")).toBeVisible();
    await screen.getByRole("button", "Clear").tap();
    await expect(platformsSearch).toHaveValue("");
    await expect(platformsSearch).toBeFocused();
    await expect(
      browser.locator("[data-slot-platform-connect]").first()
    ).toBeVisible();

    // Home: quick-action descriptions wrap cleanly without mid-word ellipsis
    // at 1280×800 and 390×844.
    await browser.goto(`${app.baseUrl}/${workspaceId}`);
    await expect
      .poll(async () => await browser.evaluate<boolean>(settled), {
        timeout: 20_000,
      })
      .toBe(true);

    const checkQuickActions = async (width: number, height: number) => {
      await browser.setViewport({ height, width });

      return Schema.decodeUnknownSync(
        Schema.Struct({
          count: Schema.Number,
          unclipped: Schema.Boolean,
        })
      )(
        await browser.evaluate(`(() => {
          const details = [...document.querySelectorAll('[data-slot="quick-action-detail"]')];
          const unclipped = details.every((el) => {
            const style = getComputedStyle(el);
            return (
              style.textOverflow !== "ellipsis" &&
              el.scrollWidth <= el.clientWidth + 1
            );
          });
          return { count: details.length, unclipped };
        })()`)
      );
    };

    const homeDesktop = await checkQuickActions(1280, 800);
    const homeMobile = await checkQuickActions(390, 844);

    expect(homeDesktop.count).toBeGreaterThan(0);
    expect(homeDesktop.unclipped).toBe(true);
    expect(homeMobile.count).toBeGreaterThan(0);
    expect(homeMobile.unclipped).toBe(true);
  });
});

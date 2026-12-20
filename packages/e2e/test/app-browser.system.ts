import { browser } from "@anomaly/tear-browser";
import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, test } from "@anomaly/tear/mbt";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const NavSectionSchema = Schema.Literals([
  "Ads",
  "Analytics",
  "Media",
  "Publish",
  "Settings",
  "Members",
  "Connections",
  "API keys",
  "MCP",
  "Back to workspace",
]);

type NavSection = typeof NavSectionSchema.Type;

type WebAction =
  | { readonly kind: "nav"; readonly label: NavSection }
  | { readonly kind: "setViewport"; readonly width: 390 | 1280 };

interface AppHandle {
  readonly consoleErrors: string[];
}

const WebSnapshotSchema = Schema.Struct({
  consoleErrors: Schema.Array(Schema.String),
  duplicateTabNames: Schema.Array(Schema.String),
  hasMain: Schema.Boolean,
  heading: Schema.String,
  horizontalOverflow: Schema.Boolean,
  navLabels: Schema.Array(NavSectionSchema),
  pathname: Schema.String,
  unparentedTabs: Schema.Finite,
  viewportWidth: Schema.Finite,
});

interface SystemAction {
  readonly web: WebAction;
}

interface ModelState {
  readonly visited: string[];
}

const NAV_SECTIONS: readonly NavSection[] = [
  "Publish",
  "Ads",
  "Analytics",
  "Media",
  "Settings",
  "Members",
  "Connections",
  "API keys",
  "MCP",
  "Back to workspace",
];

const webHost = browser<AppHandle, WebAction, typeof WebSnapshotSchema.Type>({
  act: async (page, action, ctx) => {
    if (action.kind === "setViewport") {
      await page.setViewportSize({
        height: action.width === 390 ? 844 : 800,
        width: action.width,
      });

      return { kind: "viewport", width: action.width };
    }

    const link =
      action.label === "Back to workspace"
        ? page.getByRole("link", { name: /back/iu }).first()
        : page.getByRole("link", { exact: true, name: action.label }).first();

    const visible = await link.isVisible().catch(() => false);

    if (visible) {
      await link.click();
    }

    if (ctx.bug === "wcag-unparented-tab" && action.label === "Ads") {
      await page.evaluate(() => {
        const el = document.createElement("button");
        el.setAttribute("role", "tab");
        el.textContent = "Planted orphan tab";
        document.querySelector("main")?.append(el);
      });
    }

    return { clicked: visible, kind: "nav", label: action.label };
  },
  dir: new URL("../../app/dist", import.meta.url),
  failOnPageError: true,
  observe: async (page, _ctx, app) => {
    const dom = await page.evaluate((sections: readonly NavSection[]) => {
      const main = document.querySelector("main");

      const headingEl =
        main?.querySelector("h1, h2") ?? document.querySelector("h1, h2");

      const heading = (headingEl?.textContent ?? "").trim();

      const tabEls = [...document.querySelectorAll('[role="tab"]')];
      const seenTabs = new Set<string>();
      const duplicateTabNames: string[] = [];
      let unparentedTabs = 0;

      for (const tab of tabEls) {
        if (tab.closest('[role="tablist"]') === null) {
          unparentedTabs += 1;
        }

        const label = (
          tab.getAttribute("aria-label") ??
          tab.textContent ??
          ""
        ).trim();

        if (label.length > 0) {
          if (seenTabs.has(label)) {
            duplicateTabNames.push(label);
          } else {
            seenTabs.add(label);
          }
        }
      }

      const navLabels: NavSection[] = [];

      for (const link of document.querySelectorAll("a[href]")) {
        const text = (
          link.getAttribute("aria-label") ??
          link.textContent ??
          ""
        ).trim();

        const rect = link.getBoundingClientRect();

        if (rect.width <= 0 || rect.height <= 0) {
          continue;
        }

        const matched = sections.find(
          (section) =>
            section === text ||
            (section === "Back to workspace" &&
              text.toLowerCase().includes("back"))
        );

        if (matched !== undefined && !navLabels.includes(matched)) {
          navLabels.push(matched);
        }
      }

      return {
        duplicateTabNames,
        hasMain: main !== null,
        heading,
        horizontalOverflow:
          document.documentElement.scrollWidth > window.innerWidth + 1,
        navLabels,
        pathname: window.location.pathname,
        unparentedTabs,
        viewportWidth: window.innerWidth,
      };
    }, NAV_SECTIONS);

    return {
      ...dom,
      consoleErrors: [...app.consoleErrors],
    };
  },
  spa: true,
  start: async (page) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    await page.locator("#app").waitFor({ state: "attached" });
    await page.locator("main").first().waitFor({ state: "visible" });

    return { consoleErrors };
  },
  url: "/demo",
  viewport: { height: 800, width: 1280 },
});

const decodeWebSnapshot = Schema.decodeUnknownOption(WebSnapshotSchema);

export default test<SystemAction, ModelState, { readonly web: typeof webHost }>(
  {
    act(w, action) {
      w.hosts.web.send(action.web);
    },
    bug: "wcag-unparented-tab",
    check(w) {
      const decoded = decodeWebSnapshot(w.snapshots.web);

      assert(
        Option.isSome(decoded),
        "web-snapshot-present",
        "Expected browser snapshot"
      );

      const snap = decoded.value;

      assert(
        snap.navLabels.length > 0 || snap.viewportWidth === 390,
        "desktop-nav-visible",
        `Expected workspace nav links on ${snap.pathname}`
      );
      expect(snap.consoleErrors, "zero-console-errors").toEqual([]);
      assert(
        snap.hasMain,
        "main-landmark-present",
        `Missing <main> on ${snap.pathname}`
      );
      assert(
        !snap.horizontalOverflow,
        "no-horizontal-overflow",
        `Horizontal overflow on ${snap.pathname} at ${String(snap.viewportWidth)}px`
      );
      expect(snap.duplicateTabNames, "no-duplicate-tab-names").toEqual([]);
      expect(snap.unparentedTabs, "wcag-aria-required-parent-tabs").toEqual(0);
    },
    choices(w): Choice<SystemAction>[] {
      const decoded = decodeWebSnapshot(w.snapshots.web);
      const snap = Option.isSome(decoded) ? decoded.value : null;
      const out: Choice<SystemAction>[] = [];

      const labels =
        snap !== null && snap.navLabels.length > 0
          ? snap.navLabels
          : NAV_SECTIONS;

      for (const label of labels) {
        out.push(choice<SystemAction>({ web: { kind: "nav", label } }, 2));
      }

      const nextWidth: 390 | 1280 = snap?.viewportWidth === 390 ? 1280 : 390;
      out.push(
        choice<SystemAction>(
          { web: { kind: "setViewport", width: nextWidth } },
          1
        )
      );

      return out;
    },
    description:
      "Drives the built Peal Effect UI SPA in deterministic headless Chromium across workspace routes and desktop/390px viewports, asserting zero console/page errors, zero horizontal overflow, and WCAG tab invariants.",
    hosts: { web: webHost },
    id: "peal-app-browser",
    maxSteps: 8,
    reply(w) {
      const decoded = decodeWebSnapshot(w.snapshots.web);

      if (
        Option.isSome(decoded) &&
        !w.state.visited.includes(decoded.value.pathname)
      ) {
        w.state.visited.push(decoded.value.pathname);
      }
    },
    state: () => ({ visited: [] }),
  }
);

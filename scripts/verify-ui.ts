import { mkdirSync } from "node:fs";
import path from "node:path";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * Automated 5-layer live UI parity & verification harness for `packages/peal-web`:
 *
 * - Layer 1: Shell & list geometry + alignment contracts (rail, sidebar, main inset,
 *   two-tier header, group headers, 44px rows, checkbox centering, chrome invariants)
 * - Layer 2: Every interactive overlay & modal flow on first click (Filter `F`, Display
 *   + nested Select two-step Escape + Board/Calendar layouts, Bell Notifications,
 *   Workspace/Account/Help/Sidebar menus, Row Context Menu, Hover-to-Peek Sidebar,
 *   Split Inspector, Two-pane Preferences modal, Shortcuts sheet, Help dialog,
 *   Settings modal creation dialogs)
 * - Layer 3: Cross-screen keyboard/selection parity across all 4 collection screens
 *   (Posts, Connections, Media, Inbox), typing-guard safety, focus-visible rings,
 *   and live computed WCAG AA contrast in Light + Dark modes
 * - Layer 4: Effect UI DevTools MCP (`http://127.0.0.1:4774/mcp`) behavioral budgets:
 *   zero-blast-radius render isolation on `<main>` screens during shell chrome actions,
 *   zero idle churn, and bounded live instance counts across full route cycles
 * - Layer 5: Console, network, duplicate-request, image/asset integrity, and CLS/LCP budgets
 *
 * Usage:
 *   bun nx run peal-web:verify-ui
 *   bun scripts/verify-ui.ts --base-url=http://localhost:3001 --out=/tmp/peal-verify-ui
 */

interface RouteCheck {
  readonly id: string;
  readonly path: string;
  readonly checkMobile: boolean;
}

interface ViewportSpec {
  readonly width: number;
  readonly height: number;
  readonly tag: string;
}

interface CheckStep {
  readonly route: RouteCheck;
  readonly theme: "dark" | "light";
  readonly viewport: ViewportSpec;
}

interface DevToolsToolArgs {
  readonly session?: string;
  readonly after?: number;
  readonly limit?: number;
}

type AssertContract = (label: string, ok: boolean, detail: string) => void;

const DEFAULT_ROUTES: readonly RouteCheck[] = [
  { id: "home", path: "/north-studio", checkMobile: true },
  { id: "posts", path: "/north-studio/posts", checkMobile: true },
  { id: "blogs", path: "/north-studio/blogs", checkMobile: true },
  { id: "connections", path: "/north-studio/channels", checkMobile: false },
  { id: "media", path: "/north-studio/media", checkMobile: false },
  { id: "inbox", path: "/north-studio/inbox", checkMobile: false },
  { id: "analytics", path: "/north-studio/analytics", checkMobile: true },
  {
    id: "analytics-audience",
    path: "/north-studio/analytics?view=audience",
    checkMobile: false,
  },
  {
    id: "analytics-inbox",
    path: "/north-studio/analytics?view=inbox",
    checkMobile: false,
  },
  {
    id: "analytics-short-links",
    path: "/north-studio/analytics?view=short-links",
    checkMobile: false,
  },
  { id: "settings-general", path: "/north-studio/settings", checkMobile: true },
  {
    id: "settings-publishing",
    path: "/north-studio/settings?view=publishing",
    checkMobile: false,
  },
  {
    id: "settings-members",
    path: "/north-studio/settings?view=members",
    checkMobile: false,
  },
  {
    id: "settings-api",
    path: "/north-studio/settings?view=api",
    checkMobile: false,
  },
  {
    id: "settings-audit-log",
    path: "/north-studio/settings?view=auditLog",
    checkMobile: false,
  },
];

const McpCallResultSchema = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.optionalKey(
      Schema.Struct({
        content: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              text: Schema.optionalKey(Schema.String),
            })
          )
        ),
      })
    ),
  })
);

const DevToolsSessionItemSchema = Schema.Struct({
  session: Schema.String,
  connected: Schema.Boolean,
  instances: Schema.optionalKey(Schema.Finite),
  entries: Schema.optionalKey(Schema.Finite),
  last: Schema.optionalKey(Schema.Finite),
});

type DevToolsSessionItem = typeof DevToolsSessionItemSchema.Type;

const DevToolsSessionsPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.Array(DevToolsSessionItemSchema),
  })
);

const DevToolsInstanceItemSchema = Schema.Struct({
  instance: Schema.Finite,
  path: Schema.String,
  component: Schema.String,
  mounted: Schema.optionalKey(Schema.Finite),
  unmounted: Schema.optionalKey(Schema.Finite),
});

const DevToolsInstancesPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.Array(DevToolsInstanceItemSchema),
  })
);

const DevToolsEntryRowSchema = Schema.Struct({
  seq: Schema.Finite,
  tag: Schema.String,
  instance: Schema.optionalKey(Schema.Finite),
  path: Schema.optionalKey(Schema.String),
  label: Schema.optionalKey(Schema.String),
  changed: Schema.optionalKey(Schema.Boolean),
});

const DevToolsEntriesPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.Struct({
      total: Schema.Finite,
      rows: Schema.Array(DevToolsEntryRowSchema),
    }),
  })
);

const parseArgs = () => {
  let baseUrl = process.env["PEAL_WEB_URL"] ?? "http://localhost:3001";
  let outDir = "/tmp/peal-verify-ui";

  let devtoolsUrl =
    process.env["EFFECT_UI_DEVTOOLS_URL"] ?? "http://127.0.0.1:4774/mcp";

  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith("--base-url=")) {
      baseUrl = arg.slice("--base-url=".length);
    } else if (arg.startsWith("--out=")) {
      outDir = arg.slice("--out=".length);
    } else if (arg.startsWith("--devtools-url=")) {
      devtoolsUrl = arg.slice("--devtools-url=".length);
    }
  }

  return {
    baseUrl: baseUrl.replace(/\/+$/u, ""),
    outDir: path.resolve(outDir),
    devtoolsUrl,
  };
};

const SESSION_ID = "0ea10000-0000-4000-8000-000000000001";

const runCdt = (args: readonly string[]): string => {
  const proc = Bun.spawnSync(
    ["chrome-devtools", ...args, `--sessionId=${SESSION_ID}`],
    {
      stdout: "pipe",
      stderr: "pipe",
    }
  );

  const stdout = proc.stdout.toString("utf-8").trim();
  const stderr = proc.stderr.toString("utf-8").trim();

  if (proc.exitCode !== 0) {
    throw new Error(
      `chrome-devtools ${args.join(" ")} failed (${proc.exitCode}): ${stderr || stdout}`
    );
  }

  return stdout;
};

const extractPageId = (output: string): number => {
  const matches = [...output.matchAll(/^(?<pageId>\d+):/gmu)];
  const last = matches.at(-1);

  if (last?.groups?.["pageId"] === undefined) {
    throw new Error(
      `Unable to determine pageId from chrome-devtools output:\n${output}`
    );
  }

  return Number(last.groups["pageId"]);
};

const evalPage = (pageId: number, fn: string): string =>
  runCdt([
    "evaluate_script",
    fn,
    `--pageId=${pageId}`,
    "--waitForStableDom=true",
  ]);

const extractJsonBlock = (output: string): string => {
  const match = /```json\s*(?<json>[\s\S]*?)\s*```/u.exec(output);

  return match?.groups?.["json"]?.trim() ?? output.trim();
};

const parseEval = <A>(
  output: string,
  schema: Schema.Codec<A, unknown>
): A | null => {
  const jsonStr = extractJsonBlock(output);

  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(schema))(
    jsonStr
  );

  return Option.isSome(decoded) ? decoded.value : null;
};

interface DevToolsClient {
  readonly listSessions: () => Promise<readonly DevToolsSessionItem[]>;
  readonly listInstances: (
    session: string
  ) => Promise<readonly (typeof DevToolsInstanceItemSchema.Type)[]>;
  readonly listEntries: (
    session: string,
    after: number,
    limit?: number
  ) => Promise<readonly (typeof DevToolsEntryRowSchema.Type)[]>;
}

const createDevToolsClient = async (
  devtoolsUrl: string
): Promise<DevToolsClient | null> => {
  try {
    const initRes = await fetch(devtoolsUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "peal-verify-ui", version: "2.0.0" },
        },
      }),
    });

    if (!initRes.ok) {
      return null;
    }

    const sessionHeader = initRes.headers.get("mcp-session-id");

    const headers = new Headers({
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    });

    if (sessionHeader !== null) {
      headers.set("mcp-session-id", sessionHeader);
    }

    let nextId = 2;

    const callTool = async (
      name: string,
      args: DevToolsToolArgs
    ): Promise<string> => {
      const id = nextId;
      nextId += 1;

      const res = await fetch(devtoolsUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });

      const text = await res.text();

      const dataLine = text
        .split("\n")
        .find((line) => line.startsWith("data:"))
        ?.slice("data:".length)
        .trim();

      const decoded = Schema.decodeUnknownOption(McpCallResultSchema)(
        dataLine ?? text
      );

      return Option.isSome(decoded)
        ? (decoded.value.result?.content?.[0]?.text ?? "")
        : "";
    };

    return {
      listSessions: async () => {
        const text = await callTool("list_sessions", {});

        return Option.getOrElse(
          Schema.decodeUnknownOption(DevToolsSessionsPayloadSchema)(text),
          () => ({ result: [] })
        ).result;
      },
      listInstances: async (session) => {
        const text = await callTool("list_instances", { session });

        return Option.getOrElse(
          Schema.decodeUnknownOption(DevToolsInstancesPayloadSchema)(text),
          () => ({ result: [] })
        ).result;
      },
      listEntries: async (session, after, limit = 500) => {
        const text = await callTool("list_entries", { session, after, limit });

        return Option.getOrElse(
          Schema.decodeUnknownOption(DevToolsEntriesPayloadSchema)(text),
          () => ({ result: { total: 0, rows: [] } })
        ).result.rows;
      },
    };
  } catch {
    return null;
  }
};

const runSequential = async <T>(
  items: readonly T[],
  fn: (item: T) => Promise<void>
): Promise<void> => {
  const [first, ...rest] = items;

  if (first === undefined) {
    return;
  }

  await fn(first);
  await runSequential(rest, fn);
};

const spaNavigate = async (
  pageId: number,
  targetPath: string,
  settleMs = 550
) => {
  evalPage(
    pageId,
    `() => {
      window.history.pushState({}, '', ${JSON.stringify(targetPath)});
      window.dispatchEvent(new PopStateEvent('popstate'));
      return location.pathname + location.search;
    }`
  );
  await Bun.sleep(settleMs);
};

const setTheme = async (pageId: number, theme: "dark" | "light") => {
  evalPage(
    pageId,
    `() => {
      localStorage.setItem('peal.theme', '${theme}');
      document.documentElement.classList.toggle('dark', ${theme === "dark"});
      document.documentElement.dataset.theme = '${theme}';
      return true;
    }`
  );
  await Bun.sleep(180);
};

const runLayer1Geometry = (pageId: number, assertContract: AssertContract) => {
  console.log("\n-- Layer 1: Geometry & Alignment Contracts --");

  const geomRaw = evalPage(
    pageId,
    `() => {
      const vis = (els) => [...els].find((e) => e.getBoundingClientRect().width > 0);
      const main = document.querySelector('main');
      const rail = document.querySelector('nav[aria-label="Main navigation"]');
      const sidebar = document.querySelector('nav[aria-label="Workspace navigation"]');
      const sidebarLink = sidebar?.querySelector('a');
      const header = main?.querySelector('header');
      const row1 = header?.children[0];
      const row2 = header?.children[1];
      const firstTab = row2 ? vis(row2.querySelectorAll('button')) : null;
      const newBtn = row1 ? vis([...row1.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === 'New post')) : null;
      const groupBtn = main
        ? vis([...main.querySelectorAll('button[aria-expanded]')].filter((b) => b.closest('header') === null))
        : null;
      const groupHdr = groupBtn?.closest('div') ?? null;
      const firstRow = main?.querySelector('[role="checkbox"]')?.closest('div.group');
      const checkbox = firstRow?.querySelector('[role="checkbox"]');
      const hasBottomSettingsLink = sidebar ? [...sidebar.querySelectorAll('a')].some((a) => a.textContent?.trim() === 'Settings') : false;
      const wsBtn = document.querySelector('button[aria-label="Workspace menu"]');
      const wsChevron = wsBtn?.querySelector('svg');
      const chevronHidden = wsChevron ? Number(getComputedStyle(wsChevron).opacity) === 0 : true;

      const rect = (el) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom, radius: cs.borderRadius };
      };
      const m = rect(main);
      const r = rect(rail);
      const s = rect(sidebar);
      const sl = rect(sidebarLink);
      const r1 = rect(row1);
      const r2 = rect(row2);
      const ft = rect(firstTab);
      const nb = rect(newBtn);
      const gh = rect(groupHdr);
      const fr = rect(firstRow);
      const cb = rect(checkbox);

      return {
        railOk: r !== null && Math.abs(r.w - 48) <= 0.5 && r.x === 0,
        sidebarOk: s !== null && Math.abs(s.x - 48) <= 0.5 && s.w >= 180 && s.w <= 420 && sl !== null && Math.abs(sl.h - 28) <= 0.5 && sl.radius === '8px',
        mainInsetOk: m !== null && Math.abs(m.y - 8) <= 0.5 && Math.abs(window.innerWidth - m.right - 8) <= 1 && m.radius === '12px',
        headerHeightOk: r1 !== null && r2 !== null && Math.abs(r1.h - 44) <= 0.5 && Math.abs(r1.h + r2.h - 87.5) <= 1,
        leftAxisAligned: ft !== null && fr !== null && Math.abs(ft.x - fr.x) <= 1 && (gh === null || Math.abs(gh.x - fr.x) <= 1),
        rightAxisAligned: nb !== null && fr !== null && Math.abs(nb.right - fr.right) <= 1.5,
        rowGeometryOk: fr !== null && Math.abs(fr.h - 44) <= 0.5 && (gh === null || Math.abs(gh.h - 36) <= 0.5),
        checkboxCentered: fr !== null && cb !== null && Math.abs((cb.y + cb.h / 2) - (fr.y + fr.h / 2)) <= 1,
        newPostHasLabel: newBtn ? newBtn.textContent?.includes('New post') === true : false,
        hasBottomSettingsLink,
        chevronHidden,
      };
    }`
  );

  const geom = parseEval(
    geomRaw,
    Schema.Struct({
      railOk: Schema.Boolean,
      sidebarOk: Schema.Boolean,
      mainInsetOk: Schema.Boolean,
      headerHeightOk: Schema.Boolean,
      leftAxisAligned: Schema.Boolean,
      rightAxisAligned: Schema.Boolean,
      rowGeometryOk: Schema.Boolean,
      checkboxCentered: Schema.Boolean,
      newPostHasLabel: Schema.Boolean,
      hasBottomSettingsLink: Schema.Boolean,
      chevronHidden: Schema.Boolean,
    })
  );

  assertContract(
    "L1:shell-frame-geometry",
    geom !== null &&
      geom.railOk &&
      geom.sidebarOk &&
      geom.mainInsetOk &&
      geom.headerHeightOk,
    geomRaw
  );

  assertContract(
    "L1:header-to-list-alignment",
    geom !== null &&
      geom.leftAxisAligned &&
      geom.rightAxisAligned &&
      geom.rowGeometryOk &&
      geom.checkboxCentered,
    geomRaw
  );

  assertContract(
    "L1:chrome-cta-and-sidebar-invariants",
    geom !== null &&
      geom.newPostHasLabel &&
      !geom.hasBottomSettingsLink &&
      geom.chevronHidden,
    geomRaw
  );
};

const runLayer2PopoversAndMenus = async (
  pageId: number,
  assertContract: AssertContract
) => {
  console.log("\n-- Layer 2: Interactive Overlays, Anchors & Modals --");

  const filterOpenRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const btn = document.querySelector('main button[aria-label="Filter"]');
      const tr = btn?.getBoundingClientRect();
      btn?.click();
      await wait(200);
      const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getBoundingClientRect().width > 0);
      const pr = dialog?.getBoundingClientRect();
      const anchoredBelow = Boolean(
        tr && pr &&
        pr.top >= tr.bottom - 2 &&
        pr.top <= tr.bottom + 16 &&
        Math.abs(pr.right - tr.right) <= 4 &&
        pr.left > 100
      );
      const statusBtn = dialog ? [...dialog.querySelectorAll('button')].find((b) => b.textContent?.includes('Status')) : null;
      statusBtn?.click();
      await wait(150);
      const opt = dialog?.querySelector('[role="checkbox"]');
      opt?.click();
      await wait(200);
      const activeFilterCard = document.querySelector('main [role="region"][aria-label="Filter"]');
      const cardVisible = activeFilterCard !== null && activeFilterCard.getBoundingClientRect().height > 0;
      return { anchoredBelow, cardVisible };
    }`
  );

  runCdt(["press_key", String(pageId), "Escape"]);
  await Bun.sleep(160);

  const filterClearRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const card = document.querySelector('main [role="region"][aria-label="Filter"]');
      const clearBtn = card ? [...card.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Clear') : null;
      clearBtn?.click();
      await wait(200);
      const cleared = document.querySelector('main [role="region"][aria-label="Filter"]') === null;
      return { foundClearBtn: clearBtn !== null, cleared };
    }`
  );

  const filterOpen = parseEval(
    filterOpenRaw,
    Schema.Struct({
      anchoredBelow: Schema.Boolean,
      cardVisible: Schema.Boolean,
    })
  );

  const filterClear = parseEval(
    filterClearRaw,
    Schema.Struct({ foundClearBtn: Schema.Boolean, cleared: Schema.Boolean })
  );

  assertContract(
    "L2:filter-first-click-anchor-and-chip-flow",
    filterOpen !== null &&
      filterOpen.anchoredBelow &&
      filterOpen.cardVisible &&
      filterClear !== null &&
      filterClear.foundClearBtn &&
      filterClear.cleared,
    `open=${filterOpenRaw} | clear=${filterClearRaw}`
  );

  const displayAnchorRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const btn = document.querySelector('main button[aria-label="Display"]');
      const tr = btn?.getBoundingClientRect();
      btn?.click();
      await wait(200);
      const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getBoundingClientRect().width > 0);
      const pr = dialog?.getBoundingClientRect();
      const anchoredBelow = Boolean(
        tr && pr &&
        pr.top >= tr.bottom - 2 &&
        pr.top <= tr.bottom + 16 &&
        Math.abs(pr.right - tr.right) <= 4 &&
        pr.left > 100
      );
      const clickTab = async (name) => {
        const tab = dialog ? [...dialog.querySelectorAll('[role="tab"]')].find((t) => t.textContent?.includes(name)) : null;
        tab?.click();
        await wait(220);
        return document.documentElement.scrollWidth <= window.innerWidth + 1;
      };
      const boardOk = await clickTab('Board');
      const calendarOk = await clickTab('Calendar');
      const listOk = await clickTab('List');
      const groupSelectBtn = dialog?.querySelector('button[aria-label="Grouping"]');
      groupSelectBtn?.click();
      await wait(180);
      const listboxOpen = document.querySelector('[role="listbox"]') !== null;
      return { anchoredBelow, boardOk, calendarOk, listOk, listboxOpen };
    }`
  );

  runCdt(["press_key", String(pageId), "Escape"]);
  await Bun.sleep(180);

  const afterFirstEscRaw = evalPage(
    pageId,
    `() => ({
      listboxOpen: document.querySelector('[role="listbox"]') !== null,
      displayOpen: [...document.querySelectorAll('[role="dialog"]')].some((d) => d.getBoundingClientRect().width > 0),
    })`
  );

  runCdt(["press_key", String(pageId), "Escape"]);
  await Bun.sleep(180);

  const afterSecondEscRaw = evalPage(
    pageId,
    `() => ({
      displayOpen: [...document.querySelectorAll('[role="dialog"]')].some((d) => d.getBoundingClientRect().width > 0),
    })`
  );

  const displayAnchor = parseEval(
    displayAnchorRaw,
    Schema.Struct({
      anchoredBelow: Schema.Boolean,
      boardOk: Schema.Boolean,
      calendarOk: Schema.Boolean,
      listOk: Schema.Boolean,
      listboxOpen: Schema.Boolean,
    })
  );

  const afterFirstEsc = parseEval(
    afterFirstEscRaw,
    Schema.Struct({ listboxOpen: Schema.Boolean, displayOpen: Schema.Boolean })
  );

  const afterSecondEsc = parseEval(
    afterSecondEscRaw,
    Schema.Struct({ displayOpen: Schema.Boolean })
  );

  assertContract(
    "L2:display-first-click-anchor-layouts-and-two-step-escape",
    displayAnchor !== null &&
      displayAnchor.anchoredBelow &&
      displayAnchor.boardOk &&
      displayAnchor.calendarOk &&
      displayAnchor.listOk &&
      displayAnchor.listboxOpen &&
      afterFirstEsc !== null &&
      !afterFirstEsc.listboxOpen &&
      afterFirstEsc.displayOpen &&
      afterSecondEsc !== null &&
      !afterSecondEsc.displayOpen,
    `${displayAnchorRaw} | esc1=${afterFirstEscRaw} | esc2=${afterSecondEscRaw}`
  );

  const menusRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const checkMenu = async (name, selector, popupSel) => {
        const btn = document.querySelector(selector);
        if (!btn) return { name, ok: false, reason: 'missing-trigger' };
        const tr = btn.getBoundingClientRect();
        btn.click();
        await wait(200);
        const pop = [...document.querySelectorAll(popupSel)].find((e) => e.getBoundingClientRect().width > 0);
        if (!pop) return { name, ok: false, reason: 'popup-not-mounted' };
        const pr = pop.getBoundingClientRect();
        const inViewport = pr.left >= 0 && pr.top >= 0 && pr.right <= window.innerWidth + 1 && pr.bottom <= window.innerHeight + 1;
        const nearTrigger =
          Math.min(Math.abs(pr.top - tr.bottom), Math.abs(tr.top - pr.bottom)) <= 24 ||
          Math.min(Math.abs(pr.left - tr.right), Math.abs(tr.left - pr.right)) <= 24;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await wait(160);
        return { name, ok: inViewport && nearTrigger, inViewport, nearTrigger };
      };
      const results = [
        await checkMenu('workspace-menu', 'button[aria-label="Workspace menu"]', '[role="menu"]'),
        await checkMenu('account-menu', 'button[aria-label="Account menu"]', '[role="menu"]'),
        await checkMenu('help-menu', 'button[aria-label="Help and resources"]', '[role="menu"]'),
        await checkMenu('sidebar-options', 'button[aria-label="Sidebar options"]', '[role="menu"]'),
      ];
      // Verify global notifications live inside Account menu (no standalone Bell button in headers/rail)
      const noHeaderBell = document.querySelector('#header-notifications-trigger') === null;
      const accBtn = document.querySelector('button[aria-label="Account menu"]');
      accBtn?.click();
      await wait(180);
      const notifItem = [...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent?.includes('Notifications'));
      notifItem?.click();
      await wait(240);
      const notifDialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getBoundingClientRect().width > 0);
      const notifOk = noHeaderBell && notifDialog !== undefined;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(160);
      return { allOk: results.every((r) => r.ok) && notifOk, results, notifOk };
    }`
  );

  const menusRes = parseEval(
    menusRaw,
    Schema.Struct({ allOk: Schema.Boolean })
  );

  assertContract(
    "L2:shell-menus-and-bell-anchor-in-viewport",
    menusRes !== null && menusRes.allOk,
    menusRaw
  );

  const ctxMenuRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const row = document.querySelector('main [role="checkbox"]')?.closest('div.group');
      if (!row) return { ok: false, reason: 'no-row' };
      const rb = row.getBoundingClientRect();
      const cx = Math.round(rb.left + 120);
      const cy = Math.round(rb.top + rb.height / 2);
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 2 }));
      await wait(200);
      const menu = [...document.querySelectorAll('[role="menu"]')].find((e) => e.getBoundingClientRect().width > 0);
      const mr = menu?.getBoundingClientRect();
      const ok = Boolean(mr && mr.left >= 0 && mr.right <= window.innerWidth && mr.top >= 0 && mr.bottom <= window.innerHeight);
      return { ok, pointer: { cx, cy }, menu: mr ? { left: Math.round(mr.left), top: Math.round(mr.top) } : null };
    }`
  );

  runCdt(["press_key", String(pageId), "Escape"]);
  await Bun.sleep(150);

  const ctxMenu = parseEval(ctxMenuRaw, Schema.Struct({ ok: Schema.Boolean }));

  assertContract(
    "L2:row-context-menu-right-click",
    ctxMenu !== null && ctxMenu.ok,
    ctxMenuRaw
  );
};

const runLayer2PanelsAndDialogs = async (
  pageId: number,
  assertContract: AssertContract
) => {
  runCdt(["press_key", String(pageId), "["]);
  await Bun.sleep(250);

  const peekOpenRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const collapsed = document.querySelector('[data-collapsed="true"]') !== null;
      const expandBtn = document.getElementById('peal-expand-sidebar-trigger');
      const hotzone = document.querySelector('[data-sidebar-peek-hotzone="true"]');
      hotzone?.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
      await wait(220);
      const peekEl = document.querySelector('[data-sidebar-peek="open"]');
      const pr = peekEl?.getBoundingClientRect();
      return {
        collapsed,
        hasExpandBtn: expandBtn !== null && expandBtn.getBoundingClientRect().width > 0,
        peekOpened: peekEl !== null && pr !== undefined && Math.abs(pr.left - 48) <= 2,
      };
    }`
  );

  runCdt(["press_key", String(pageId), "Escape"]);
  await Bun.sleep(200);

  const peekClosedRaw = evalPage(
    pageId,
    `() => ({ peekClosed: document.querySelector('[data-sidebar-peek="open"]') === null })`
  );

  runCdt(["press_key", String(pageId), "["]);
  await Bun.sleep(250);

  const peekOpen = parseEval(
    peekOpenRaw,
    Schema.Struct({
      collapsed: Schema.Boolean,
      hasExpandBtn: Schema.Boolean,
      peekOpened: Schema.Boolean,
    })
  );

  const peekClosed = parseEval(
    peekClosedRaw,
    Schema.Struct({ peekClosed: Schema.Boolean })
  );

  assertContract(
    "L2:hover-to-peek-sidebar-lifecycle",
    peekOpen !== null &&
      peekOpen.collapsed &&
      peekOpen.hasExpandBtn &&
      peekOpen.peekOpened &&
      peekClosed !== null &&
      peekClosed.peekClosed,
    `${peekOpenRaw} | ${peekClosedRaw}`
  );

  runCdt(["press_key", String(pageId), "o"]);
  await Bun.sleep(250);

  const inspectorOpenRaw = evalPage(
    pageId,
    `() => {
      const aside = document.querySelector('main aside');
      const b = aside?.getBoundingClientRect();
      return {
        opened: b !== undefined && b.width >= 260,
        noOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
      };
    }`
  );

  runCdt(["press_key", String(pageId), "Meta+i"]);
  await Bun.sleep(250);

  const inspectorClosedRaw = evalPage(
    pageId,
    `() => {
      const aside = document.querySelector('main aside');
      const b = aside?.getBoundingClientRect();
      return { closed: b === undefined || b.width <= 1 };
    }`
  );

  const inspectorOpen = parseEval(
    inspectorOpenRaw,
    Schema.Struct({ opened: Schema.Boolean, noOverflow: Schema.Boolean })
  );

  const inspectorClosed = parseEval(
    inspectorClosedRaw,
    Schema.Struct({ closed: Schema.Boolean })
  );

  assertContract(
    "L2:split-inspector-toggle-and-layout",
    inspectorOpen !== null &&
      inspectorOpen.opened &&
      inspectorOpen.noOverflow &&
      inspectorClosed !== null &&
      inspectorClosed.closed,
    `${inspectorOpenRaw} | ${inspectorClosedRaw}`
  );

  runCdt(["press_key", String(pageId), "Meta+/"]);
  await Bun.sleep(250);

  const shortcutsRaw = evalPage(
    pageId,
    `() => {
      const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getBoundingClientRect().width > 0);
      const rect = dialog?.getBoundingClientRect();
      const search = dialog?.querySelector('input[type="search"]');
      return {
        rightAnchored: rect !== undefined && rect.right >= window.innerWidth - 16 && rect.width <= 380,
        hasSearch: search !== null,
      };
    }`
  );

  runCdt(["press_key", String(pageId), "Escape"]);
  await Bun.sleep(180);

  const shortcutsRes = parseEval(
    shortcutsRaw,
    Schema.Struct({ rightAnchored: Schema.Boolean, hasSearch: Schema.Boolean })
  );

  assertContract(
    "L2:floating-right-shortcuts-sheet",
    shortcutsRes !== null &&
      shortcutsRes.rightAnchored &&
      shortcutsRes.hasSearch,
    shortcutsRaw
  );

  runCdt(["press_key", String(pageId), "?"]);
  await Bun.sleep(250);

  const helpRaw = evalPage(
    pageId,
    `() => {
      const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getBoundingClientRect().width > 0);
      const text = dialog?.textContent ?? '';
      return { isHelpMenu: text.includes('Help & resources') && text.includes('Docs') && text.includes('Keyboard shortcuts') };
    }`
  );

  runCdt(["press_key", String(pageId), "Escape"]);
  await Bun.sleep(180);

  const helpRes = parseEval(
    helpRaw,
    Schema.Struct({ isHelpMenu: Schema.Boolean })
  );

  assertContract(
    "L2:question-mark-help-menu",
    helpRes !== null && helpRes.isHelpMenu,
    helpRaw
  );

  const prefsRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const accBtn = document.querySelector('button[aria-label="Account menu"]');
      accBtn?.click();
      await wait(180);
      const prefItem = [...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent?.includes('Preferences'));
      prefItem?.click();
      await wait(250);
      const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getBoundingClientRect().width > 0);
      const text = dialog?.textContent ?? '';
      const hasTabs = text.includes('Appearance') && text.includes('Notifications') && text.includes('Interface');
      const notifTab = dialog ? [...dialog.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Notifications') : null;
      notifTab?.click();
      await wait(250);
      const switchesCount = dialog ? dialog.querySelectorAll('[role="switch"]').length : 0;
      return { hasTabs, switchesCount };
    }`
  );

  runCdt(["press_key", String(pageId), "Escape"]);
  await Bun.sleep(200);

  const prefsRes = parseEval(
    prefsRaw,
    Schema.Struct({ hasTabs: Schema.Boolean, switchesCount: Schema.Finite })
  );

  assertContract(
    "L2:two-pane-preferences-modal",
    prefsRes !== null && prefsRes.hasTabs && prefsRes.switchesCount > 0,
    prefsRaw
  );
};

const runLayer2HomeScreen = async (
  pageId: number,
  assertContract: AssertContract
) => {
  await spaNavigate(pageId, "/north-studio", 600);

  const homeRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const hasGreeting = document.querySelector('#main-content header h2')?.textContent?.includes('Good ') ?? false;
      const hasImpressions = document.querySelector('section[aria-label="Impressions"]') !== null;
      const hasQuickstart = document.querySelector('section[aria-label="Quickstart"]') !== null;
      const skillTab = document.querySelector('section[aria-label="Quickstart"] [role="tab"]:nth-child(2)');
      skillTab?.click();
      await wait(160);
      const hasSkillCmd = document.querySelector('section[aria-label="Quickstart"]')?.textContent?.includes('npx skills add peal-social/peal') ?? false;
      const mcpTab = document.querySelector('section[aria-label="Quickstart"] [role="tab"]:nth-child(1)');
      mcpTab?.click();
      await wait(160);
      const exploreBtn = [...document.querySelectorAll('section[aria-label="Quickstart"] button')].find(
        (b) => b.textContent?.includes('All 15 clients')
      );
      exploreBtn?.click();
      await wait(240);
      const hasDirectory =
        (document.querySelector('[role="dialog"]')?.textContent?.includes('OpenClaw') ?? false) &&
        (document.querySelector('[role="dialog"]')?.textContent?.includes('Grok Bot') ?? false);
      const claudeBtn = [...document.querySelectorAll('[role="dialog"] button')].find(
        (b) => b.textContent?.trim() === 'Claude'
      );
      claudeBtn?.click();
      await wait(200);
      const hasSnippet = document.querySelector('[role="dialog"]')?.textContent?.includes('claude mcp add --transport http peal') ?? false;
      const backBtn = document.querySelector('[role="dialog"] button[aria-label="Back to all integrations"]');
      backBtn?.click();
      await wait(180);
      const closeBtn = document.querySelector('[role="dialog"] button[aria-label="Close"]');
      closeBtn?.click();
      await wait(240);
      const closed = document.querySelector('[role="dialog"]') === null;
      return {
        hasSections: hasGreeting && hasImpressions && hasQuickstart && hasSkillCmd,
        hasSnippet,
        hasDirectory,
        closed,
      };
    }`
  );

  const homeRes = parseEval(
    homeRaw,
    Schema.Struct({
      hasSections: Schema.Boolean,
      hasSnippet: Schema.Boolean,
      hasDirectory: Schema.Boolean,
      closed: Schema.Boolean,
    })
  );

  assertContract(
    "L2:home-command-center-and-integrations",
    homeRes !== null &&
      homeRes.hasSections &&
      homeRes.hasSnippet &&
      homeRes.hasDirectory &&
      homeRes.closed,
    homeRaw
  );
};

const runLayer2AnalyticsAndShortLinks = async (
  pageId: number,
  assertContract: AssertContract
) => {
  // First verify pervasive Posts Insights lens reuses the shared SplitInspector shell (desktop + below-laptop drawer)
  await spaNavigate(pageId, "/north-studio/posts", 550);

  const postsLensRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const toggleBtn = document.querySelector('button[aria-label="Toggle Insights"]');
      toggleBtn?.click();
      await wait(260);
      const asides = [...document.querySelectorAll('aside')];
      const aside = asides[0] ?? null;
      const lens = document.querySelector('[data-posts-insights-lens="true"]');
      const sharedShell = asides.length === 1 && aside !== null && aside.contains(lens);
      const hasExpand = aside?.querySelector('button[aria-label="Open full Insights"]') !== null;
      const hasChart = lens?.querySelector('svg[role="img"]') !== null;
      const hasTable = lens?.querySelector('table') !== null;
      return { opened: sharedShell && hasExpand && hasChart && hasTable };
    }`
  );

  // Resize below laptop (1080x800) while open -> SplitInspector must switch to modal Drawer with working nested Select
  runCdt(["resize_page", String(pageId), "1080", "800"]);
  await Bun.sleep(360);

  const postsLensDrawerRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const dialog = document.querySelector('[role="dialog"]');
      const lens = document.querySelector('[data-posts-insights-lens="true"]');
      const noInlineAside = document.querySelectorAll('main aside').length === 0;
      const inDrawer = dialog !== null && dialog.contains(lens) && noInlineAside;
      const sliceBtn = dialog?.querySelector('button[aria-label="Slice"]');
      sliceBtn?.click();
      await wait(200);
      const platformOpt = [...document.querySelectorAll('[role="option"]')].find(
        (el) => el.textContent?.trim() === 'Platform'
      );
      platformOpt?.click();
      await wait(200);
      const selectWorked =
        document.querySelector('[role="dialog"]') !== null &&
        document.querySelector('[role="dialog"] button[aria-label="Slice"]')?.textContent?.trim() === 'Platform';
      const closeBtn = document.querySelector('[role="dialog"] button[aria-label="Close details"]');
      closeBtn?.click();
      await wait(360);
      const closed =
        document.querySelector('[data-posts-insights-lens="true"]') === null &&
        document.querySelector('[role="dialog"]') === null;
      return { inDrawer, selectWorked, closed };
    }`
  );

  runCdt(["resize_page", String(pageId), "1440", "900"]);
  await Bun.sleep(240);

  const postsLensRes = parseEval(
    postsLensRaw,
    Schema.Struct({ opened: Schema.Boolean })
  );

  const postsLensDrawerRes = parseEval(
    postsLensDrawerRaw,
    Schema.Struct({
      inDrawer: Schema.Boolean,
      selectWorked: Schema.Boolean,
      closed: Schema.Boolean,
    })
  );

  assertContract(
    "L2:posts-pervasive-insights-sidebar-lens",
    postsLensRes !== null &&
      postsLensRes.opened &&
      postsLensDrawerRes !== null &&
      postsLensDrawerRes.inDrawer &&
      postsLensDrawerRes.selectWorked &&
      postsLensDrawerRes.closed,
    `${postsLensRaw} | ${postsLensDrawerRaw}`
  );

  await spaNavigate(pageId, "/north-studio/analytics", 700);

  const analyticsRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const hasFilterBtn = document.querySelector('button[aria-label="Filter"]') !== null;
      const hasExportMenuBtn = document.querySelector('button[aria-label="Insights options"]') !== null;
      const noHeaderBell = document.querySelector('main header button[aria-label*="notification"]') === null;
      const noShortLinksDefaultSwitch = document.querySelector('button[role="switch"][aria-label*="Shorten"]') === null;
      const tabTexts = [...document.querySelectorAll('main header button')].map((b) => b.textContent?.trim());
      const hasFourViews =
        tabTexts.includes('Posts') &&
        tabTexts.includes('Audience') &&
        tabTexts.includes('Inbox') &&
        tabTexts.includes('Short links');
      const heroVal = document.querySelector('[data-insights-hero-value="true"]')?.textContent?.trim() ?? '';
      const chartSvg = document.querySelector('svg[role="img"][aria-label*="Impressions by Platform"]');
      const stackedRects = chartSvg ? chartSvg.querySelectorAll('rect[data-slice-key]').length : 0;
      const hasConfigRail = document.querySelector('[data-insights-rail="config"]') !== null;
      const hasSummaryRow = [...document.querySelectorAll('table td')].some((td) => td.textContent?.includes('Across all platforms'));
      // Verify Date (5 presets, zero custom date inputs), Platform, Account inside Filter popover
      document.querySelector('button[aria-label="Filter"]')?.click();
      await wait(180);
      const facetBtns = [...document.querySelectorAll('button')];
      const dateFacetBtn = facetBtns.find((b) => b.textContent?.trim().startsWith('Date'));
      const hasPlatformFacet = facetBtns.some((b) => b.textContent?.trim().startsWith('Platform'));
      const hasAccountFacet = facetBtns.some((b) => b.textContent?.trim().startsWith('Account'));
      dateFacetBtn?.click();
      await wait(160);
      const checkboxes = [...document.querySelectorAll('[role="checkbox"]')];
      const hasAllFiveRanges =
        checkboxes.length === 5 &&
        checkboxes.some((c) => c.textContent?.includes('6 months')) &&
        checkboxes.some((c) => c.textContent?.includes('1 year'));
      const noCustomDateInputs = document.querySelectorAll('input[type="date"]').length === 0;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(160);
      // Verify clickable sortable pivot header toggles aria-pressed
      const platformSortBtn = [...document.querySelectorAll('table th button')].find((b) => b.textContent?.includes('Platform'));
      platformSortBtn?.click();
      await wait(140);
      const sortedByPlatform = platformSortBtn?.getAttribute('aria-pressed') === 'true';
      // Click first data row to morph right rail into Drill-down list, then close back to Config
      const firstRowBtn = document.querySelector('table tbody tr:nth-child(2) td button');
      firstRowBtn?.click();
      await wait(200);
      const morphedToDrilldown = document.querySelector('[data-insights-rail="drilldown"]') !== null;
      const drillHeroVal = document.querySelector('[data-insights-hero-value="true"]')?.textContent?.trim() ?? '';
      document.querySelector('button[aria-label="Close drill-down"]')?.click();
      await wait(160);
      const backToConfig = document.querySelector('[data-insights-rail="config"]') !== null;
      // Check overflow menu has Copy link, Copy as Markdown, Export CSV
      document.querySelector('button[aria-label="Insights options"]')?.click();
      await wait(180);
      const menuTexts = [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent?.trim() ?? '');
      const hasExportOptions =
        menuTexts.some((t) => t.includes('Copy link')) &&
        menuTexts.some((t) => t.includes('Copy as Markdown')) &&
        menuTexts.some((t) => t.includes('Export CSV'));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(140);
      // Switch to Short links view, click first short link to morph right rail into Daily clicks inspector
      const shortLinksTab = [...document.querySelectorAll('main header button')].find((b) => b.textContent?.trim() === 'Short links');
      shortLinksTab?.click();
      await wait(550);
      const shortLinksNoSwitch = document.querySelector('button[role="switch"][aria-label*="Shorten"]') === null;
      const linkBtn = [...document.querySelectorAll('table tbody button')].find((b) => b.textContent?.includes('/l/Lnch42a'));
      linkBtn?.click();
      await wait(450);
      const clicksSvg = document.querySelector('svg[role="img"][aria-label="Daily clicks for Lnch42a"]');
      const barRects = clicksSvg ? [...clicksSvg.querySelectorAll('rect')].filter((r) => r.getAttribute('fill') !== 'transparent').length : 0;
      document.querySelector('button[aria-label="Close drill-down"]')?.click();
      await wait(160);
      // Switch back to Posts
      const postsTab = [...document.querySelectorAll('main header button')].find((b) => b.textContent?.trim() === 'Posts');
      postsTab?.click();
      await wait(200);
      return {
        hasShellHeader: hasFilterBtn && hasExportMenuBtn && noHeaderBell && noShortLinksDefaultSwitch && shortLinksNoSwitch && hasFourViews,
        filterHasDatePlatformAccount: dateFacetBtn !== undefined && hasPlatformFacet && hasAccountFacet && hasAllFiveRanges && noCustomDateInputs,
        hasInsightsCanvas: heroVal.length > 0 && chartSvg !== null && stackedRects > 0 && hasConfigRail && hasSummaryRow,
        sortedByPlatform,
        morphingDrilldown: morphedToDrilldown && drillHeroVal.length > 0 && drillHeroVal !== heroVal && backToConfig,
        hasExportOptions,
        openedShortLinksInspector: clicksSvg !== null && barRects >= 3,
      };
    }`
  );

  const analyticsRes = parseEval(
    analyticsRaw,
    Schema.Struct({
      hasShellHeader: Schema.Boolean,
      filterHasDatePlatformAccount: Schema.Boolean,
      hasInsightsCanvas: Schema.Boolean,
      sortedByPlatform: Schema.Boolean,
      morphingDrilldown: Schema.Boolean,
      hasExportOptions: Schema.Boolean,
      openedShortLinksInspector: Schema.Boolean,
    })
  );

  assertContract(
    "L2:analytics-peal-insights-workbench",
    analyticsRes !== null &&
      analyticsRes.hasShellHeader &&
      analyticsRes.filterHasDatePlatformAccount &&
      analyticsRes.hasInsightsCanvas &&
      analyticsRes.sortedByPlatform &&
      analyticsRes.morphingDrilldown &&
      analyticsRes.hasExportOptions &&
      analyticsRes.openedShortLinksInspector,
    analyticsRaw
  );
};

const runLayer2SettingsModals = async (
  pageId: number,
  assertContract: AssertContract
) => {
  await spaNavigate(pageId, "/north-studio/settings?view=publishing", 500);

  const settingsPubRaw = evalPage(
    pageId,
    `() => ({
      mainForms: document.querySelectorAll('main form').length,
      hasAccountTab: [...document.querySelectorAll('nav[aria-label="Settings"] button')].some((b) => b.textContent?.trim() === 'Notifications'),
    })`
  );

  await spaNavigate(pageId, "/north-studio/settings?view=api", 500);

  const settingsApiRaw = evalPage(
    pageId,
    `async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const mainForms = document.querySelectorAll('main form').length;
      const createBtn = [...document.querySelectorAll('main button')].find((b) => b.textContent?.includes('New API key') || b.textContent?.includes('Create API key'));
      createBtn?.click();
      await wait(220);
      const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getBoundingClientRect().width > 0);
      const focusedInside = dialog !== undefined && dialog.contains(document.activeElement);
      return { mainForms, modalOpened: dialog !== undefined, focusedInside };
    }`
  );

  runCdt(["press_key", String(pageId), "Escape"]);
  await Bun.sleep(180);

  const settingsPub = parseEval(
    settingsPubRaw,
    Schema.Struct({ mainForms: Schema.Finite, hasAccountTab: Schema.Boolean })
  );

  const settingsApi = parseEval(
    settingsApiRaw,
    Schema.Struct({
      mainForms: Schema.Finite,
      modalOpened: Schema.Boolean,
      focusedInside: Schema.Boolean,
    })
  );

  assertContract(
    "L2:calm-settings-no-inline-forms-and-modal-autofocus",
    settingsPub !== null &&
      settingsPub.mainForms === 0 &&
      !settingsPub.hasAccountTab &&
      settingsApi !== null &&
      settingsApi.mainForms === 0 &&
      settingsApi.modalOpened &&
      settingsApi.focusedInside,
    `pub=${settingsPubRaw} | api=${settingsApiRaw}`
  );
};

const runLayer3KeyboardAndContrast = async (
  pageId: number,
  outDir: string,
  assertContract: AssertContract
) => {
  console.log(
    "\n-- Layer 3: Cross-Screen Keyboard, Selection & Live Contrast --"
  );

  const collectionScreens = [
    { id: "posts", path: "/north-studio/posts", groupPattern: "\\d+ posts" },
    {
      id: "connections",
      path: "/north-studio/channels",
      groupPattern: "\\d+ channels",
    },
    { id: "media", path: "/north-studio/media", groupPattern: "\\d+ files" },
    { id: "inbox", path: "/north-studio/inbox", groupPattern: "\\d+ items" },
  ] as const;

  await runSequential(collectionScreens, async (screen) => {
    await spaNavigate(pageId, screen.path, 600);
    runCdt(["press_key", String(pageId), "j"]);
    await Bun.sleep(120);
    runCdt(["press_key", String(pageId), "x"]);
    await Bun.sleep(150);

    const afterXRaw = evalPage(
      pageId,
      `() => ({
        rowCount: document.querySelectorAll('main [role="checkbox"]').length,
        selectedAfterX: document.querySelectorAll('main [data-selected="true"]').length,
      })`
    );

    runCdt(["press_key", String(pageId), "Meta+a"]);
    await Bun.sleep(250);

    const selRaw = evalPage(
      pageId,
      `() => {
        const region = document.querySelector('[role="region"][aria-label*="selected"]');
        const buttons = region ? [...region.querySelectorAll('button')].map((b) => b.textContent?.trim() || b.getAttribute('aria-label')) : [];
        const selectedRows = [...document.querySelectorAll('[data-selected="true"]')];
        const firstRadius = selectedRows[0] ? getComputedStyle(selectedRows[0]).borderRadius : '';
        const secondRadius = selectedRows[1] ? getComputedStyle(selectedRows[1]).borderRadius : '';
        return {
          selectedCount: selectedRows.length,
          hasRegion: region !== null,
          hasActionsPill: buttons.some((t) => t === 'Actions'),
          hasRawDeleteOnBar: buttons.some((t) => t === 'Delete'),
          connectedRadii: selectedRows.length < 2 || (firstRadius.endsWith('0px 0px') && (secondRadius === '0px' || secondRadius.startsWith('0px 0px'))),
        };
      }`
    );

    if (screen.id === "posts") {
      runCdt([
        "take_screenshot",
        String(pageId),
        `--filePath=${path.resolve(outDir, "parity-cmd-a-bar.png")}`,
      ]);
    }

    evalPage(
      pageId,
      `() => {
        const region = document.querySelector('[role="region"][aria-label*="selected"]');
        const btn = region && [...region.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Actions');
        btn?.click();
        return btn !== null;
      }`
    );
    await Bun.sleep(250);

    const paletteRaw = evalPage(
      pageId,
      `() => {
        const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getBoundingClientRect().width > 0);
        const text = dialog?.textContent ?? '';
        const hasGroup = new RegExp(${JSON.stringify(screen.groupPattern)}).test(text);
        const hasNoisyEscBadge = dialog?.querySelector('input')?.parentElement?.querySelector('kbd') !== null;
        return { hasDialog: dialog !== undefined, hasGroup, hasNoisyEscBadge };
      }`
    );

    if (screen.id === "posts") {
      runCdt([
        "take_screenshot",
        String(pageId),
        `--filePath=${path.resolve(outDir, "parity-cmd-actions-palette.png")}`,
      ]);
    }

    runCdt(["press_key", String(pageId), "Escape"]);
    await Bun.sleep(150);
    runCdt(["press_key", String(pageId), "Escape"]);
    await Bun.sleep(150);

    const clearedRaw = evalPage(
      pageId,
      `() => ({ remainingSelected: document.querySelectorAll('[data-selected="true"]').length })`
    );

    const afterX = parseEval(
      afterXRaw,
      Schema.Struct({ rowCount: Schema.Finite, selectedAfterX: Schema.Finite })
    );

    const sel = parseEval(
      selRaw,
      Schema.Struct({
        selectedCount: Schema.Finite,
        hasRegion: Schema.Boolean,
        hasActionsPill: Schema.Boolean,
        hasRawDeleteOnBar: Schema.Boolean,
        connectedRadii: Schema.Boolean,
      })
    );

    const pal = parseEval(
      paletteRaw,
      Schema.Struct({
        hasDialog: Schema.Boolean,
        hasGroup: Schema.Boolean,
        hasNoisyEscBadge: Schema.Boolean,
      })
    );

    const clr = parseEval(
      clearedRaw,
      Schema.Struct({ remainingSelected: Schema.Finite })
    );

    const hasRows = afterX !== null && afterX.rowCount > 0;

    const ok = hasRows
      ? afterX.selectedAfterX === 1 &&
        sel !== null &&
        sel.hasRegion &&
        sel.hasActionsPill &&
        !sel.hasRawDeleteOnBar &&
        sel.connectedRadii &&
        pal !== null &&
        pal.hasDialog &&
        pal.hasGroup &&
        !pal.hasNoisyEscBadge &&
        clr !== null &&
        clr.remainingSelected === 0
      : true;

    assertContract(
      `L3:collection-selection-parity:${screen.id}`,
      ok,
      `rows=${afterXRaw} | sel=${selRaw} | pal=${paletteRaw} | clr=${clearedRaw}`
    );
  });

  await spaNavigate(pageId, "/north-studio/posts", 500);
  runCdt(["press_key", String(pageId), "Meta+k"]);
  await Bun.sleep(200);
  runCdt(["type_text", String(pageId), "fc"]);
  await Bun.sleep(180);

  const typingGuardRaw = evalPage(
    pageId,
    `() => {
      const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter((d) => d.getBoundingClientRect().width > 0);
      const inputVal = document.activeElement instanceof HTMLInputElement ? document.activeElement.value : '';
      return { openDialogs: dialogs.length, inputVal };
    }`
  );

  runCdt(["press_key", String(pageId), "Escape"]);
  await Bun.sleep(180);

  const typingGuard = parseEval(
    typingGuardRaw,
    Schema.Struct({ openDialogs: Schema.Finite, inputVal: Schema.String })
  );

  assertContract(
    "L3:typing-guard-blocks-single-key-shortcuts",
    typingGuard !== null &&
      typingGuard.openDialogs === 1 &&
      typingGuard.inputVal === "fc",
    typingGuardRaw
  );

  // Native canvas sRGB resolver handles oklab/oklch/color-mix/rgb/rgba accurately
  const contrastScript = `() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const parseColor = (css) => {
      if (!ctx || !css || css === 'transparent' || css === 'rgba(0, 0, 0, 0)') return [0, 0, 0, 0];
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#00000000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const blend = (fg, bg) => {
      const a = fg[3];
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
        1,
      ];
    };
    const effectiveBg = (el) => {
      const chain = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const c = parseColor(getComputedStyle(cur).backgroundColor);
        if (c[3] > 0) chain.unshift(c);
        cur = cur.parentElement;
      }
      return chain.reduce((acc, c) => blend(c, acc), [255, 255, 255, 1]);
    };
    const lum = ([r, g, b]) => {
      const ch = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
    };
    const ratio = (c1, c2) => {
      const l1 = lum(c1);
      const l2 = lum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const candidates = [...document.querySelectorAll('main h1, main button, nav a')];
    const failing = [];
    let checked = 0;
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (el.closest('[inert]') || el.closest('[aria-hidden="true"]')) continue;
      const text = (el.textContent || '').trim();
      if (text.length === 0) continue;
      const cs = getComputedStyle(el);
      if (Number(cs.opacity) < 0.9) continue;
      const bg = effectiveBg(el);
      const fg = blend(parseColor(cs.color), bg);
      const cr = ratio(fg, bg);
      checked += 1;
      if (cr < 4.5) {
        failing.push({ tag: el.tagName, text: text.slice(0, 32), ratio: Math.round(cr * 100) / 100 });
      }
    }
    return { checked, failingCount: failing.length, failing: failing.slice(0, 10) };
  }`;

  await runSequential(["dark", "light"] as const, async (theme) => {
    await setTheme(pageId, theme);
    const contrastRaw = evalPage(pageId, contrastScript);

    const contrast = parseEval(
      contrastRaw,
      Schema.Struct({
        checked: Schema.Finite,
        failingCount: Schema.Finite,
      })
    );

    assertContract(
      `L3:live-wcag-aa-contrast:${theme}`,
      contrast !== null && contrast.checked > 5 && contrast.failingCount === 0,
      contrastRaw
    );
  });

  await setTheme(pageId, "dark");

  runCdt(["press_key", String(pageId), "Tab"]);
  await Bun.sleep(120);
  runCdt(["press_key", String(pageId), "Tab"]);
  await Bun.sleep(120);

  const focusRingRaw = evalPage(
    pageId,
    `() => {
      const el = document.activeElement;
      if (!el || el === document.body) return { focused: false, hasOutline: false };
      const cs = getComputedStyle(el);
      const hasOutline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
      const hasBoxShadow = cs.boxShadow !== 'none';
      return { focused: true, tag: el.tagName, hasOutline: hasOutline || hasBoxShadow };
    }`
  );

  const focusRing = parseEval(
    focusRingRaw,
    Schema.Struct({ focused: Schema.Boolean, hasOutline: Schema.Boolean })
  );

  assertContract(
    "L3:keyboard-focus-visible-indicator",
    focusRing !== null && focusRing.focused && focusRing.hasOutline,
    focusRingRaw
  );
};

const runLayer4DevTools = async (
  pageId: number,
  devtools: DevToolsClient | null,
  appSession: DevToolsSessionItem | undefined,
  devtoolsUrl: string,
  assertContract: AssertContract
) => {
  console.log("\n-- Layer 4: Effect UI DevTools Isolation & Leak Budgets --");

  if (devtools === null || appSession === undefined) {
    assertContract(
      "L4:effect-ui-devtools-connected",
      false,
      `Effect UI DevTools unreachable or session missing at ${devtoolsUrl}`
    );

    return;
  }

  // Clear residual Tab focus from Layer 3 so modal focus restoration doesn't blur a header tooltip trigger
  evalPage(
    pageId,
    `() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      return true;
    }`
  );
  await Bun.sleep(200);

  const measureMainHits = async (
    label: string,
    action: () => Promise<void>
  ) => {
    const sessions = await devtools.listSessions();
    const curSession = sessions.find((s) => s.session === appSession.session);
    const seqBefore = curSession?.last ?? 0;

    await action();
    await Bun.sleep(250);

    const rows = await devtools.listEntries(appSession.session, seqBefore);
    const mainHits = rows.filter((r) => r.path?.includes("/[main]/") === true);

    const screenRootHits = mainHits.filter(
      (r) => r.path !== undefined && /\/\[main\]\/[^/]+$/u.test(r.path)
    );

    return { label, totalEntries: rows.length, mainHits, screenRootHits };
  };

  const isoPalette = await measureMainHits("cmd-k", async () => {
    runCdt(["press_key", String(pageId), "Meta+k"]);
    await Bun.sleep(180);
    runCdt(["type_text", String(pageId), "settings"]);
    await Bun.sleep(150);
    runCdt(["press_key", String(pageId), "Escape"]);
  });

  const isoShortcuts = await measureMainHits("cmd-slash", async () => {
    runCdt(["press_key", String(pageId), "Meta+/"]);
    await Bun.sleep(180);
    runCdt(["press_key", String(pageId), "Escape"]);
  });

  const isoHelp = await measureMainHits("question-mark", async () => {
    runCdt(["press_key", String(pageId), "?"]);
    await Bun.sleep(180);
    runCdt(["press_key", String(pageId), "Escape"]);
  });

  const isoSidebar = await measureMainHits("sidebar-collapse", async () => {
    runCdt(["press_key", String(pageId), "["]);
    await Bun.sleep(200);
    runCdt(["press_key", String(pageId), "["]);
  });

  const modalMainHits =
    isoPalette.mainHits.length +
    isoShortcuts.mainHits.length +
    isoHelp.mainHits.length;

  assertContract(
    "L4:effect-ui-zero-main-rerenders-on-shell-modals",
    modalMainHits === 0,
    JSON.stringify({
      palette: isoPalette.mainHits.length,
      shortcuts: isoShortcuts.mainHits.length,
      help: isoHelp.mainHits.length,
      sample: [
        ...isoPalette.mainHits,
        ...isoShortcuts.mainHits,
        ...isoHelp.mainHits,
      ].slice(0, 5),
    })
  );

  assertContract(
    "L4:effect-ui-zero-screen-rerender-on-sidebar-toggle",
    isoSidebar.screenRootHits.length === 0,
    JSON.stringify({
      screenRootHits: isoSidebar.screenRootHits.length,
      sample: isoSidebar.screenRootHits.slice(0, 5),
    })
  );

  const sessionsForIdle = await devtools.listSessions();

  const curForIdle = sessionsForIdle.find(
    (s) => s.session === appSession.session
  );

  const idleSeqBefore = curForIdle?.last ?? 0;

  await Bun.sleep(1000);

  const idleRows = await devtools.listEntries(
    appSession.session,
    idleSeqBefore
  );

  assertContract(
    "L4:effect-ui-zero-idle-churn",
    idleRows.length === 0,
    `unexpected ${idleRows.length} idle entries: ${JSON.stringify(idleRows.slice(0, 5))}`
  );

  const liveCount = async () => {
    const instances = await devtools.listInstances(appSession.session);

    return instances.filter((i) => i.unmounted === undefined).length;
  };

  const baselineLive = await liveCount();
  await spaNavigate(pageId, "/north-studio/channels", 450);
  await spaNavigate(pageId, "/north-studio/media", 450);
  await spaNavigate(pageId, "/north-studio/settings?view=api", 450);
  await spaNavigate(pageId, "/north-studio/posts", 550);

  const afterCycleLive = await liveCount();
  const leakDelta = afterCycleLive - baselineLive;

  assertContract(
    "L4:effect-ui-bounded-live-instances",
    Math.abs(leakDelta) <= 15,
    `baseline=${baselineLive}, afterCycle=${afterCycleLive}, delta=${leakDelta}`
  );

  console.log(
    `  Effect UI DevTools session=${appSession.session} | baselineLive=${baselineLive} | afterCycleLive=${afterCycleLive} | modalMainHits=${modalMainHits} | sidebarScreenHits=${isoSidebar.screenRootHits.length} | idleEntries=${idleRows.length}`
  );
};

const runLayer5Hygiene = (
  pageId: number,
  totalBrokenImages: number,
  initialVitalsRaw: string,
  assertContract: AssertContract
) => {
  console.log("\n-- Layer 5: Console, Network, Assets & Core Web Vitals --");

  const consoleOut = runCdt([
    "list_console_messages",
    String(pageId),
    "--types=error",
  ]);

  const consoleHasErrors =
    consoleOut.includes("[error]") || consoleOut.includes("error (");

  assertContract("L5:console-zero-errors", !consoleHasErrors, consoleOut);

  const networkOut = runCdt([
    "list_network_requests",
    String(pageId),
    "--resourceTypes=fetch",
    "--resourceTypes=xhr",
  ]);

  const netLines = networkOut.split("\n");

  const badApiLines = netLines.filter(
    (line) => line.includes("/api/") && /\[(?:4\d\d|5\d\d)\]/u.test(line)
  );

  const getSessionCount = netLines.filter((line) =>
    line.includes("/api/auth/get-session")
  ).length;

  assertContract(
    "L5:network-zero-failed-api",
    badApiLines.length === 0,
    badApiLines.join("\n")
  );

  assertContract(
    "L5:network-no-redundant-session-fetches",
    getSessionCount <= 2,
    `get-session count=${getSessionCount}`
  );

  const vitals = parseEval(
    initialVitalsRaw,
    Schema.Struct({ cls: Schema.Finite, lcp: Schema.Finite })
  );

  assertContract(
    "L5:zero-broken-images-and-cls-budget",
    totalBrokenImages === 0 &&
      vitals !== null &&
      vitals.cls <= 0.01 &&
      vitals.lcp < 3000,
    `brokenImages=${totalBrokenImages}, initialVitals=${initialVitalsRaw}`
  );
};

const main = async () => {
  const { baseUrl, outDir, devtoolsUrl } = parseArgs();

  mkdirSync(outDir, { recursive: true });
  console.log(`Verifying Peal Web (5-layer deep parity) at ${baseUrl}`);
  console.log(`Screenshots -> ${outDir}`);

  const devtools = await createDevToolsClient(devtoolsUrl);

  runCdt(["start", "--headless=true", "--isolated=true"]);
  let failures = 0;

  const assertContract: AssertContract = (label, ok, detail) => {
    if (ok) {
      console.log(`  PASS [${label}]`);
    } else {
      failures += 1;
      console.error(`  FAIL [${label}]: ${detail}`);
    }
  };

  try {
    const newPageOut = runCdt(["new_page", `${baseUrl}/login`]);
    const pageId = extractPageId(newPageOut);
    await Bun.sleep(700);

    const signInOut = evalPage(
      pageId,
      `async () => {
        const res = await fetch('/api/auth/sign-in/email', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ email: 'demo@peal.test', password: 'demo-password-1234' }),
        });
        return { ok: res.ok, status: res.status };
      }`
    );

    if (!signInOut.includes('"ok": true') && !signInOut.includes('"ok":true')) {
      throw new Error(
        `Demo sign-in failed (ensure peal-server is running & seeded):\n${signInOut}`
      );
    }

    const desktopViewport: ViewportSpec = {
      width: 1440,
      height: 900,
      tag: "desktop",
    };

    const mobileViewport: ViewportSpec = {
      width: 390,
      height: 844,
      tag: "mobile",
    };

    const steps: CheckStep[] = [];

    for (const route of DEFAULT_ROUTES) {
      steps.push(
        { route, theme: "dark", viewport: desktopViewport },
        { route, theme: "light", viewport: desktopViewport }
      );

      if (route.checkMobile) {
        steps.push({ route, theme: "dark", viewport: mobileViewport });
      }
    }

    const priorSessions =
      devtools === null ? [] : await devtools.listSessions();

    const sessionsBeforeAppNav = new Set(priorSessions.map((s) => s.session));

    let currentPath = "";
    let currentViewportTag = "";
    let totalBrokenImages = 0;
    let initialVitalsRaw = '{"cls":0,"lcp":0}';

    console.log("\n-- Route Matrix (Desktop Dark/Light + Mobile) --");

    await runSequential(steps, async ({ route, theme, viewport }) => {
      if (currentViewportTag !== viewport.tag) {
        runCdt([
          "resize_page",
          String(pageId),
          String(viewport.width),
          String(viewport.height),
        ]);
        currentViewportTag = viewport.tag;
        await Bun.sleep(150);
      }

      if (currentPath !== route.path) {
        if (currentPath === "") {
          runCdt([
            "navigate_page",
            String(pageId),
            "--type=url",
            `--url=${baseUrl}${route.path}`,
          ]);
          await Bun.sleep(1000);

          // Capture true initial page-load CLS & LCP before programmatic mobile resizes / SPA route hops
          initialVitalsRaw = evalPage(
            pageId,
            `async () => {
              let cls = 0;
              let lcp = 0;
              try {
                new PerformanceObserver((list) => {
                  for (const entry of list.getEntries()) {
                    if (!entry.hadRecentInput) cls += entry.value;
                  }
                }).observe({ type: 'layout-shift', buffered: true });
                new PerformanceObserver((list) => {
                  const entries = list.getEntries();
                  const last = entries[entries.length - 1];
                  if (last) lcp = last.startTime;
                }).observe({ type: 'largest-contentful-paint', buffered: true });
              } catch {}
              await new Promise((r) => setTimeout(r, 150));
              return { cls: Math.round(cls * 10000) / 10000, lcp: Math.round(lcp) };
            }`
          );
        } else {
          await spaNavigate(pageId, route.path, 500);
        }

        currentPath = route.path;
      }

      await setTheme(pageId, theme);

      const metricsRaw = evalPage(
        pageId,
        `() => {
          const imgs = [...document.querySelectorAll('img')];
          const brokenImages = imgs
            .filter((img) => img.getBoundingClientRect().width > 0 && (!img.complete || img.naturalWidth === 0))
            .map((img) => img.src);
          return {
            url: location.pathname + location.search,
            overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            brokenImages,
          };
        }`
      );

      const metrics = parseEval(
        metricsRaw,
        Schema.Struct({
          url: Schema.String,
          overflowX: Schema.Boolean,
          scrollWidth: Schema.Finite,
          innerWidth: Schema.Finite,
          brokenImages: Schema.Array(Schema.String),
        })
      );

      const shotPath = path.resolve(
        outDir,
        `${route.id}-${viewport.tag}-${theme}.png`
      );

      runCdt(["take_screenshot", String(pageId), `--filePath=${shotPath}`]);

      if (metrics === null || metrics.overflowX) {
        failures += 1;
        console.error(
          `  FAIL [overflowX] ${route.id} (${viewport.tag}/${theme}): ${metricsRaw}`
        );
      } else {
        console.log(
          `  PASS ${route.id} (${viewport.tag}/${theme}) -> ${shotPath}`
        );
      }

      if (metrics !== null && metrics.brokenImages.length > 0) {
        totalBrokenImages += metrics.brokenImages.length;
        console.error(
          `  FAIL [broken-images] ${route.id}: ${metrics.brokenImages.join(", ")}`
        );
      }
    });

    const latestSessions =
      devtools === null ? [] : await devtools.listSessions();

    const appSession = latestSessions.findLast(
      (s) => s.connected && !sessionsBeforeAppNav.has(s.session)
    );

    runCdt(["resize_page", String(pageId), "1440", "900"]);
    await setTheme(pageId, "dark");
    await spaNavigate(pageId, "/north-studio/posts", 650);

    runLayer1Geometry(pageId, assertContract);
    await runLayer2PopoversAndMenus(pageId, assertContract);
    await runLayer2PanelsAndDialogs(pageId, assertContract);
    await runLayer2HomeScreen(pageId, assertContract);
    await runLayer2AnalyticsAndShortLinks(pageId, assertContract);
    await runLayer2SettingsModals(pageId, assertContract);
    await runLayer3KeyboardAndContrast(pageId, outDir, assertContract);
    await runLayer4DevTools(
      pageId,
      devtools,
      appSession,
      devtoolsUrl,
      assertContract
    );
    runLayer5Hygiene(
      pageId,
      totalBrokenImages,
      initialVitalsRaw,
      assertContract
    );
  } finally {
    try {
      runCdt(["stop"]);
    } catch {
      // Ignore cleanup errors if daemon already stopped.
    }
  }

  if (failures > 0) {
    console.error(`\nverify-ui completed with ${failures} failure(s).`);
    process.exit(1);
  }

  console.log("\nverify-ui (all 5 layers) passed with 0 failures.");
};

await main();

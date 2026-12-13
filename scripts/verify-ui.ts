import { mkdirSync } from "node:fs";
import path from "node:path";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * Automated live UI verification harness for `packages/peal-web` combining:
 * 1. `chrome-devtools` CLI (isolated headless session `--sessionId peal-verify-ui`)
 *    - Signs into the seeded demo workspace (`demo@peal.test` / `demo-password-1234`)
 *    - Visits every key workspace & Settings route in Light + Dark modes at Desktop (`1440x900`) and Mobile (`390x844`)
 *    - Asserts zero console errors, zero failed `/api/*` requests (`>= 400`), and zero horizontal overflow
 *    - Captures screenshots for visual review (`--out=<dir>`)
 * 2. Effect UI DevTools MCP (`http://127.0.0.1:4774/mcp`)
 *    - Reports active sessions, live component instance count, and total event entries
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

const DEFAULT_ROUTES: readonly RouteCheck[] = [
  { id: "posts", path: "/north-studio/posts", checkMobile: true },
  { id: "connections", path: "/north-studio/channels", checkMobile: false },
  { id: "media", path: "/north-studio/media", checkMobile: false },
  { id: "inbox", path: "/north-studio/inbox", checkMobile: false },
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

const DevToolsSessionsSchema = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      connected: Schema.Boolean,
    })
  )
);

const DevToolsInstancesSchema = Schema.fromJsonString(
  Schema.Array(Schema.Unknown)
);

const DevToolsCountSchema = Schema.fromJsonString(
  Schema.Struct({
    count: Schema.optionalKey(Schema.Finite),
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

const queryEffectUiDevTools = async (devtoolsUrl: string) => {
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
          clientInfo: { name: "peal-verify-ui", version: "1.0.0" },
        },
      }),
    });

    const sessionHeader = initRes.headers.get("mcp-session-id");

    const headers = new Headers({
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    });

    if (sessionHeader !== null) {
      headers.set("mcp-session-id", sessionHeader);
    }

    const callTool = async (
      id: number,
      name: string,
      args: { readonly session?: string }
    ): Promise<string> => {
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

    const sessionsText = await callTool(2, "list_sessions", {});

    const parsedSessions = Option.getOrElse(
      Schema.decodeUnknownOption(DevToolsSessionsSchema)(sessionsText),
      () => []
    );

    const activeSession =
      parsedSessions.find((s) => s.connected) ?? parsedSessions[0];

    if (activeSession === undefined) {
      return { reachable: true, sessions: 0, instances: 0, entries: 0 };
    }

    const instancesText = await callTool(3, "list_instances", {
      session: activeSession.id,
    });

    const countText = await callTool(4, "count_entries", {
      session: activeSession.id,
    });

    const instances = Option.getOrElse(
      Schema.decodeUnknownOption(DevToolsInstancesSchema)(instancesText),
      () => []
    );

    const countObj = Option.getOrElse(
      Schema.decodeUnknownOption(DevToolsCountSchema)(countText),
      () => ({ count: 0 })
    );

    return {
      reachable: true,
      sessions: parsedSessions.length,
      instances: instances.length,
      entries: countObj.count ?? 0,
    };
  } catch {
    return { reachable: false, sessions: 0, instances: 0, entries: 0 };
  }
};

const runSequentialChecks = async (
  steps: readonly CheckStep[],
  runStep: (step: CheckStep) => Promise<void>
): Promise<void> => {
  const [first, ...rest] = steps;

  if (first === undefined) {
    return;
  }

  await runStep(first);
  await runSequentialChecks(rest, runStep);
};

const main = async () => {
  const { baseUrl, outDir, devtoolsUrl } = parseArgs();

  mkdirSync(outDir, { recursive: true });
  console.log(`Verifying Peal Web at ${baseUrl}`);
  console.log(`Screenshots -> ${outDir}`);

  runCdt(["start", "--headless=true", "--isolated=true"]);
  let failures = 0;

  try {
    const newPageOut = runCdt(["new_page", `${baseUrl}/login`]);
    const pageId = extractPageId(newPageOut);

    await Bun.sleep(800);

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

    let currentPath = "";
    let currentViewportTag = "";

    await runSequentialChecks(steps, async ({ route, theme, viewport }) => {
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
          await Bun.sleep(900);
        } else {
          evalPage(
            pageId,
            `() => {
              window.history.pushState({}, '', '${route.path}');
              window.dispatchEvent(new PopStateEvent('popstate'));
              return location.pathname + location.search;
            }`
          );
          await Bun.sleep(500);
        }

        currentPath = route.path;
      }

      evalPage(
        pageId,
        `() => {
          localStorage.setItem('peal.theme', '${theme}');
          document.documentElement.classList.toggle('dark', ${theme === "dark"});
          document.documentElement.dataset.theme = '${theme}';
          return true;
        }`
      );
      await Bun.sleep(200);

      const metricsOut = evalPage(
        pageId,
        `() => ({
          url: location.pathname + location.search,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          h1: document.querySelector('h1')?.textContent?.trim() ?? '',
        })`
      );

      const shotPath = path.resolve(
        outDir,
        `${route.id}-${viewport.tag}-${theme}.png`
      );

      runCdt(["take_screenshot", String(pageId), `--filePath=${shotPath}`]);

      const hasOverflow =
        metricsOut.includes('"overflowX": true') ||
        metricsOut.includes('"overflowX":true');

      if (hasOverflow) {
        failures += 1;
        console.error(
          `  FAIL [overflowX] ${route.id} (${viewport.tag}/${theme}): ${metricsOut}`
        );
      } else {
        console.log(
          `  PASS ${route.id} (${viewport.tag}/${theme}) -> ${shotPath}`
        );
      }
    });

    const assertContract = (label: string, ok: boolean, detail: string) => {
      if (ok) {
        console.log(`  PASS contract [${label}]`);
      } else {
        failures += 1;
        console.error(`  FAIL contract [${label}]: ${detail}`);
      }
    };

    // Navigate back to desktop Dark Posts to run automated interaction & layout parity contracts
    runCdt(["resize_page", String(pageId), "1440", "900"]);
    evalPage(
      pageId,
      `() => {
        localStorage.setItem('peal.theme', 'dark');
        document.documentElement.classList.add('dark');
        document.documentElement.dataset.theme = 'dark';
        window.history.pushState({}, '', '/north-studio/posts');
        window.dispatchEvent(new PopStateEvent('popstate'));
        return true;
      }`
    );
    await Bun.sleep(600);

    // Contract 1: Cmd+A -> `⌘ Actions` selection bar (no red Delete button on bar) + connected selected row radii + contextual Command Palette bulk actions
    runCdt(["press_key", String(pageId), "Meta+a"]);
    await Bun.sleep(300);

    const selAudit = evalPage(
      pageId,
      `() => {
        const region = document.querySelector('[role="region"][aria-label*="selected"]');
        const buttons = region ? [...region.querySelectorAll('button')].map((b) => b.textContent?.trim() || b.getAttribute('aria-label')) : [];
        const selectedRows = [...document.querySelectorAll('[data-selected="true"]')];
        const firstRadius = selectedRows[0] ? getComputedStyle(selectedRows[0]).borderRadius : '';
        const secondRadius = selectedRows[1] ? getComputedStyle(selectedRows[1]).borderRadius : '';
        return {
          hasRegion: region !== null,
          hasActionsPill: buttons.some((t) => t === 'Actions'),
          hasRawDeleteOnBar: buttons.some((t) => t === 'Delete'),
          connectedRadii: selectedRows.length < 2 || (firstRadius.endsWith('0px 0px') && (secondRadius === '0px' || secondRadius.startsWith('0px 0px'))),
          firstRadius,
          secondRadius,
        };
      }`
    );

    assertContract(
      "cmd-a-selection-bar",
      selAudit.includes('"hasRegion":true') &&
        selAudit.includes('"hasActionsPill":true') &&
        selAudit.includes('"hasRawDeleteOnBar":false'),
      selAudit
    );
    assertContract(
      "connected-selected-row-radii",
      selAudit.includes('"connectedRadii":true'),
      selAudit
    );

    runCdt([
      "take_screenshot",
      String(pageId),
      `--filePath=${path.resolve(outDir, "parity-cmd-a-bar.png")}`,
    ]);

    evalPage(
      pageId,
      `() => {
        const region = document.querySelector('[role="region"][aria-label*="selected"]');
        const actionsBtn = region && [...region.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Actions');
        actionsBtn?.click();
        return actionsBtn !== null;
      }`
    );
    await Bun.sleep(300);

    const paletteAudit = evalPage(
      pageId,
      `() => {
        const dialog = document.querySelector('[role="dialog"]');
        const text = dialog?.textContent ?? '';
        const hasPostsGroup = /\\d+ posts/.test(text);
        const hasDeleteOption = text.includes('Delete post');
        const hasNoisyEscBadge = dialog?.querySelector('input')?.parentElement?.querySelector('kbd') !== null;
        return { hasDialog: dialog !== null, hasPostsGroup, hasDeleteOption, hasNoisyEscBadge };
      }`
    );

    assertContract(
      "cmd-actions-contextual-palette",
      paletteAudit.includes('"hasDialog":true') &&
        paletteAudit.includes('"hasPostsGroup":true') &&
        paletteAudit.includes('"hasDeleteOption":true') &&
        paletteAudit.includes('"hasNoisyEscBadge":false'),
      paletteAudit
    );

    runCdt([
      "take_screenshot",
      String(pageId),
      `--filePath=${path.resolve(outDir, "parity-cmd-actions-palette.png")}`,
    ]);
    runCdt(["press_key", String(pageId), "Escape"]);
    await Bun.sleep(200);
    runCdt(["press_key", String(pageId), "Escape"]);
    await Bun.sleep(200);

    // Contract 2: Header CTA shows `+ New post` label on desktop, sidebar omits bottom Settings link, workspace chevron hidden at rest
    const chromeAudit = evalPage(
      pageId,
      `() => {
        const newBtn = [...document.querySelectorAll('main header button')].find((b) => b.getAttribute('aria-label') === 'New post');
        const sidebarNav = document.querySelector('nav[aria-label="Workspace navigation"]');
        const hasBottomSettingsLink = sidebarNav ? [...sidebarNav.querySelectorAll('a')].some((a) => a.textContent?.trim() === 'Settings') : false;
        const wsBtn = document.querySelector('button[aria-label="Workspace menu"]');
        const wsChevron = wsBtn?.querySelector('svg');
        const chevronHidden = wsChevron ? Number(getComputedStyle(wsChevron).opacity) === 0 : true;
        return {
          newPostHasLabel: newBtn ? newBtn.textContent?.includes('New post') === true : false,
          hasBottomSettingsLink,
          chevronHidden,
        };
      }`
    );

    assertContract(
      "chrome-header-cta-and-sidebar",
      chromeAudit.includes('"newPostHasLabel":true') &&
        chromeAudit.includes('"hasBottomSettingsLink":false') &&
        chromeAudit.includes('"chevronHidden":true'),
      chromeAudit
    );

    // Contract 3: Cmd+/ opens right-anchored searchable Shortcuts sheet
    runCdt(["press_key", String(pageId), "Meta+/"]);
    await Bun.sleep(300);

    const shortcutsAudit = evalPage(
      pageId,
      `() => {
        const dialog = document.querySelector('[role="dialog"]');
        const rect = dialog?.getBoundingClientRect();
        const search = dialog?.querySelector('input[type="search"]');
        return {
          rightAnchored: rect !== undefined && rect.right >= window.innerWidth - 16 && rect.width <= 380,
          hasSearch: search !== null,
        };
      }`
    );

    assertContract(
      "floating-right-shortcuts-sheet",
      shortcutsAudit.includes('"rightAnchored":true') &&
        shortcutsAudit.includes('"hasSearch":true'),
      shortcutsAudit
    );
    runCdt(["press_key", String(pageId), "Escape"]);
    await Bun.sleep(200);

    // Contract 4: `?` opens Help & resources dialog (not Shortcuts directly)
    runCdt(["press_key", String(pageId), "?"]);
    await Bun.sleep(300);

    const helpAudit = evalPage(
      pageId,
      `() => {
        const dialog = document.querySelector('[role="dialog"]');
        const text = dialog?.textContent ?? '';
        return { isHelpMenu: text.includes('Help & resources') && text.includes('Docs') && text.includes('Keyboard shortcuts') };
      }`
    );

    assertContract(
      "question-mark-help-menu",
      helpAudit.includes('"isHelpMenu":true'),
      helpAudit
    );
    runCdt(["press_key", String(pageId), "Escape"]);
    await Bun.sleep(200);

    // Contract 5: Two-pane Preferences modal + zero permanent inline forms on Settings Publishing
    evalPage(
      pageId,
      `() => {
        window.history.pushState({}, '', '/north-studio/settings?view=publishing');
        window.dispatchEvent(new PopStateEvent('popstate'));
        return true;
      }`
    );
    await Bun.sleep(500);

    const settingsAudit = evalPage(
      pageId,
      `() => {
        const mainForms = document.querySelectorAll('main form').length;
        const hasAccountTab = [...document.querySelectorAll('nav[aria-label="Settings"] button')].some((b) => b.textContent?.trim() === 'Notifications');
        return { mainForms, hasAccountTab };
      }`
    );

    assertContract(
      "calm-settings-no-inline-forms",
      settingsAudit.includes('"mainForms":0') &&
        settingsAudit.includes('"hasAccountTab":false'),
      settingsAudit
    );

    const consoleOut = runCdt([
      "list_console_messages",
      String(pageId),
      "--types=error",
    ]);

    const consoleHasErrors =
      consoleOut.includes("[error]") || consoleOut.includes("error (");

    if (consoleHasErrors) {
      failures += 1;
      console.error(`FAIL console errors detected:\n${consoleOut}`);
    } else {
      console.log("PASS console: 0 errors");
    }

    const networkOut = runCdt([
      "list_network_requests",
      String(pageId),
      "--resourceTypes=fetch",
      "--resourceTypes=xhr",
    ]);

    const badApiLines = networkOut
      .split("\n")
      .filter(
        (line) => line.includes("/api/") && /\[(?:4\d\d|5\d\d)\]/u.test(line)
      );

    if (badApiLines.length > 0) {
      failures += 1;
      console.error(`FAIL failed API requests:\n${badApiLines.join("\n")}`);
    } else {
      console.log("PASS network: 0 failed /api/* requests");
    }

    const devtools = await queryEffectUiDevTools(devtoolsUrl);

    if (devtools.reachable) {
      console.log(
        `Effect UI DevTools: sessions=${devtools.sessions}, liveInstances=${devtools.instances}, entries=${devtools.entries}`
      );
    } else {
      console.log(`Effect UI DevTools: not reachable at ${devtoolsUrl}`);
    }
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

  console.log("\nverify-ui passed with 0 failures.");
};

await main();

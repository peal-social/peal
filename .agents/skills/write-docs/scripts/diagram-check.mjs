#!/usr/bin/env node
/**
 * Inspect every rendered <blume-mermaid> and custom SVG <Diagram> element across
 * desktop (1440x900) and mobile (390x844) in both light and dark themes.
 *
 * Asserts:
 *  - Every diagram container renders a non-zero <svg> (width >= 80, height >= 40)
 *  - Zero horizontal overflow beyond its container or viewport
 *  - Zero SVG <text> clipping outside the SVG box and zero overlapping sibling text
 *  - Valid Peal token colors (non-transparent ink != background; dark mode not stuck on #ffffff)
 *
 * Also writes per-diagram PNGs and a combined diagram-sheet.png contact sheet.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

/**
 * @typedef {object} ModeSpec
 * @property {"light" | "dark"} colorScheme - Theme color scheme for the mode.
 * @property {number} height - Viewport height in CSS pixels.
 * @property {number} width - Viewport width in CSS pixels.
 */

/**
 * @typedef {object} CliOptions
 * @property {boolean} all - Discover all EN pages containing diagrams automatically.
 * @property {string} baseUrl - Local docs server origin URL.
 * @property {string[]} modes - Mode names to capture and check.
 * @property {string} outDir - Directory for PNG captures and contact sheet.
 * @property {string[]} routes - Explicit route list to inspect.
 */

/**
 * @typedef {object} ShotEntry
 * @property {string} filename - Output PNG file name relative to outDir.
 * @property {string} modeName - Viewport and theme mode label.
 * @property {string} route - Normalized route inspected.
 */

/**
 * @typedef {object} DiagramReport
 * @property {number} count - Number of diagram containers found on the page.
 * @property {string[]} issues - List of detected geometry or theme issues.
 */

/**
 * @typedef {object} ElementHandleLike
 * @property {(opts: { path: string }) => Promise<void>} screenshot - Captures the element.
 */

/**
 * @typedef {object} PageLike
 * @property {(url: string, opts: { waitUntil: string }) => Promise<void>} goto - Navigates to a URL.
 * @property {(ms: number) => Promise<void>} waitForTimeout - Waits for rendering to settle.
 * @property {<TResult>(fn: (arg: string) => TResult, arg: string) => Promise<TResult>} evaluate - Runs a browser callback.
 * @property {(selector: string) => Promise<ElementHandleLike[]>} $$ - Queries matching elements.
 * @property {(opts: { fullPage?: boolean; path: string }) => Promise<void>} screenshot - Captures the page.
 */

/**
 * @typedef {object} ContextLike
 * @property {(fn: (scheme: string) => void, scheme: string) => Promise<void>} addInitScript - Injects init script.
 * @property {() => Promise<PageLike>} newPage - Opens a new page in the context.
 * @property {() => Promise<void>} close - Closes the browser context.
 */

/**
 * @typedef {object} BrowserLike
 * @property {(opts: { colorScheme: string; deviceScaleFactor: number; viewport: { height: number; width: number } }) => Promise<ContextLike>} newContext - Creates an isolated context.
 * @property {(opts: { deviceScaleFactor: number; viewport: { height: number; width: number } }) => Promise<PageLike>} newPage - Opens a default page.
 * @property {() => Promise<void>} close - Shuts down the browser.
 */

/**
 * @typedef {object} ChromiumLauncher
 * @property {(opts: { executablePath?: string }) => Promise<BrowserLike>} launch - Launches headless Chromium.
 */

const USAGE = `Usage: diagram-check.mjs [options] [<route>... | --all]

Inspects rendered <blume-mermaid> and custom SVG <Diagram> figures across
light/dark themes and desktop/mobile viewports.

Options:
  --base-url <url>   Running docs server origin (default: http://localhost:4322)
  --out <dir>        Output directory for PNGs & contact sheet (default: /tmp/peal-docs-diagrams)
  --modes <csv>      Modes (default: desktop-light,desktop-dark,mobile-light,mobile-dark)
  --all              Auto-discover every EN MDX page containing <Diagram or \`\`\`mermaid
  -h, --help         Show this help message and exit
`;

/** @type {Record<string, ModeSpec>} */
const MODE_MAP = {
  "desktop-dark": { colorScheme: "dark", height: 900, width: 1440 },
  "desktop-light": { colorScheme: "light", height: 900, width: 1440 },
  "mobile-dark": { colorScheme: "dark", height: 844, width: 390 },
  "mobile-light": { colorScheme: "light", height: 844, width: 390 },
};

const DIAGRAM_SELECTOR =
  "blume-mermaid, [data-peal-diagram], .peal-diagram, figure:has(svg)";

/**
 * Parse CLI arguments into diagram-check options.
 * @param {string[]} argv - Raw CLI argument list.
 * @returns {CliOptions} Parsed options.
 */
const parseArgs = (argv) => {
  /** @type {CliOptions} */
  const opts = {
    all: false,
    baseUrl: "http://localhost:4322",
    modes: ["desktop-light", "desktop-dark", "mobile-light", "mobile-dark"],
    outDir: "/tmp/peal-docs-diagrams",
    routes: [],
  };

  let index = 0;

  while (index < argv.length) {
    const arg = argv[index] ?? "";

    if (arg === "-h" || arg === "--help") {
      process.stdout.write(USAGE);
      process.exit(0);
    } else if (arg === "--base-url") {
      index += 1;
      opts.baseUrl = (argv[index] ?? "").replace(/\/+$/u, "");
    } else if (arg === "--out") {
      index += 1;
      opts.outDir = argv[index] ?? opts.outDir;
    } else if (arg === "--modes") {
      index += 1;
      opts.modes = (argv[index] ?? "")
        .split(",")
        .filter((mode) => mode.length > 0);
    } else if (arg === "--all") {
      opts.all = true;
    } else if (arg.startsWith("-")) {
      process.stderr.write(`Unknown option: ${arg}\n\n${USAGE}`);
      process.exit(2);
    } else {
      opts.routes.push(arg);
    }

    index += 1;
  }

  return opts;
};

/**
 * Recursively scan EN MDX pages for diagram components or Mermaid blocks.
 * @param {string} docsRoot - Root path of packages/peal-docs/docs.
 * @param {string} dir - Current directory being traversed.
 * @param {string[]} found - Accumulator for discovered routes.
 * @returns {void}
 */
const walkMdx = (docsRoot, dir, found) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (entry.name === "fr" && dir === docsRoot) {
        continue;
      }

      walkMdx(docsRoot, full, found);
    } else if (/\.mdx?$/u.test(entry.name)) {
      const text = fs.readFileSync(full, "utf-8");

      if (text.includes("<Diagram") || text.includes("```mermaid")) {
        const rel = path
          .relative(docsRoot, full)
          .replace(/\.mdx?$/u, "")
          .replace(/(?:^|\/)index$/u, "");

        found.push(rel === "" ? "/" : `/${rel}`);
      }
    }
  }
};

/**
 * Discover all EN routes that contain a diagram.
 * @returns {string[]} Sorted route paths.
 */
const discoverDiagramRoutes = () => {
  const docsRoot = path.resolve("packages/peal-docs/docs");

  if (!fs.existsSync(docsRoot)) {
    throw new Error(`Docs root not found at ${docsRoot}`);
  }

  /** @type {string[]} */
  const found = [];

  walkMdx(docsRoot, docsRoot, found);

  return found.toSorted((a, b) => a.localeCompare(b));
};

/**
 * Locate candidate Playwright module entrypoints in node_modules or Bun cache.
 * @returns {string[]} Existing file paths to try importing.
 */
const playwrightCandidates = () => {
  const candidates = [
    path.resolve("node_modules/playwright-core/index.mjs"),
    path.resolve("node_modules/playwright-core/index.js"),
    path.resolve("node_modules/.bun/node_modules/playwright-core/index.mjs"),
    path.resolve("node_modules/.bun/node_modules/playwright-core/index.js"),
    path.resolve("node_modules/playwright/index.mjs"),
    path.resolve("node_modules/.bun/node_modules/playwright/index.mjs"),
  ];

  const bunCache = path.join(os.homedir(), ".bun/install/cache");

  if (fs.existsSync(bunCache)) {
    const allEntries = fs.readdirSync(bunCache);

    const coreEntries = allEntries
      .filter((entry) => /^playwright-core@\d/u.test(entry))
      .toSorted()
      .toReversed();

    const fullEntries = allEntries
      .filter((entry) => /^playwright@\d/u.test(entry))
      .toSorted()
      .toReversed();

    for (const entry of [...coreEntries, ...fullEntries]) {
      candidates.push(
        path.join(bunCache, entry, "index.mjs"),
        path.join(bunCache, entry, "index.js")
      );
    }
  }

  return candidates.filter((candidate) => fs.existsSync(candidate));
};

/**
 * Check whether an unknown value is a non-null object (including null-prototype
 * ESM module namespace objects in Node 26).
 * @param {unknown} value - Candidate value to inspect.
 * @returns {value is Record<string, unknown>} True when value is a non-null object.
 */
const isObjectLike = (value) =>
  value !== null && value !== undefined && Object(value) === value;

/**
 * Check whether an unknown value exposes a Playwright Chromium launcher.
 * @param {unknown} value - Candidate value to inspect.
 * @returns {value is ChromiumLauncher} True when value has a launch method.
 */
const isChromiumLauncher = (value) => isObjectLike(value) && "launch" in value;

/**
 * Import Playwright from the first available local candidate.
 * @returns {Promise<ChromiumLauncher>} Resolved Chromium launcher.
 */
const loadPlaywright = async () => {
  const candidates = playwrightCandidates();

  const loaded = await Promise.all(
    candidates.map(async (candidate) => {
      try {
        /** @type {unknown} */
        const raw = await import(pathToFileURL(candidate).href);

        if (isObjectLike(raw)) {
          if ("chromium" in raw && isChromiumLauncher(raw.chromium)) {
            return raw.chromium;
          }

          if (
            "default" in raw &&
            isObjectLike(raw.default) &&
            "chromium" in raw.default &&
            isChromiumLauncher(raw.default.chromium)
          ) {
            return raw.default.chromium;
          }
        }

        return null;
      } catch {
        return null;
      }
    })
  );

  const launcher = loaded.find((item) => item !== null);

  if (launcher === undefined) {
    throw new Error(
      "Could not locate playwright-core/playwright in node_modules or ~/.bun/install/cache"
    );
  }

  return launcher;
};

/**
 * Locate a cached Playwright Chromium or system Chrome binary.
 * @returns {string | undefined} Executable path if found.
 */
const findChromiumExecutable = () => {
  const roots = [
    path.join(os.homedir(), "Library/Caches/ms-playwright"),
    path.join(os.homedir(), ".cache/ms-playwright"),
  ];

  for (const root of roots) {
    if (!fs.existsSync(root)) {
      continue;
    }

    const dirs = fs
      .readdirSync(root)
      .filter((dir) => /^chromium(?:_headless_shell)?-\d+/u.test(dir))
      .toSorted()
      .toReversed();

    for (const dir of dirs) {
      const probes = [
        path.join(
          root,
          dir,
          "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
        ),
        path.join(root, dir, "chrome-mac/Chromium.app/Contents/MacOS/Chromium"),
        path.join(
          root,
          dir,
          "chrome-headless-shell-mac-arm64/chrome-headless-shell"
        ),
        path.join(root, dir, "chrome-linux/chrome"),
        path.join(root, dir, "chrome-linux64/chrome"),
        path.join(
          root,
          dir,
          "chrome-headless-shell-linux64/chrome-headless-shell"
        ),
      ];

      for (const probe of probes) {
        if (fs.existsSync(probe)) {
          return probe;
        }
      }
    }
  }

  const systemBins = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];

  return systemBins.find((bin) => fs.existsSync(bin));
};

/**
 * Convert a route path into a filesystem-safe slug.
 * @param {string} route - Leading-slash route string.
 * @returns {string} Filename slug.
 */
const slugFor = (route) => {
  const cleaned = route.replaceAll(/^\/+|\/+$/gu, "");

  return cleaned === "" ? "home" : cleaned.replaceAll("/", "_");
};

/**
 * Browser-side diagram inspection callback passed to page.evaluate().
 * Nested helpers stay inside this function so Playwright serializes them together.
 * @param {string} scheme - Active color scheme ("light" or "dark").
 * @returns {DiagramReport} Diagram count and list of detected issues.
 */
const inspectDiagramsInPage = (scheme) => {
  /** @type {string[]} */
  const issues = [];

  /**
   * Check SVG bounding box and viewport/container overflow.
   * @param {number} index - Diagram index on the page.
   * @param {DOMRect} cRect - Container bounding rect.
   * @param {DOMRect} sRect - SVG bounding rect.
   * @returns {void}
   */
  const checkBounds = (index, cRect, sRect) => {
    if (sRect.width < 80 || sRect.height < 40) {
      issues.push(
        `diagram #${index}: SVG too small (${Math.round(sRect.width)}x${Math.round(sRect.height)})`
      );
    }

    if (sRect.right > cRect.right + 2 || sRect.left < cRect.left - 2) {
      issues.push(
        `diagram #${index}: SVG overflows container horizontally (svg=${Math.round(sRect.left)}..${Math.round(sRect.right)}, box=${Math.round(cRect.left)}..${Math.round(cRect.right)})`
      );
    }

    if (sRect.right > window.innerWidth + 2) {
      issues.push(
        `diagram #${index}: SVG overflows viewport right edge (${Math.round(sRect.right)} > ${window.innerWidth})`
      );
    }
  };

  /**
   * Check pairwise overlaps between SVG text boxes.
   * @param {number} index - Diagram index on the page.
   * @param {Array<{ label: string; rect: DOMRect }>} textBoxes - Measured labels.
   * @returns {void}
   */
  const checkOverlaps = (index, textBoxes) => {
    for (let a = 0; a < textBoxes.length; a += 1) {
      const boxA = textBoxes[a];

      if (boxA === undefined) {
        continue;
      }

      for (let b = a + 1; b < textBoxes.length; b += 1) {
        const boxB = textBoxes[b];

        if (boxB === undefined) {
          continue;
        }

        const overlapX =
          Math.min(boxA.rect.right, boxB.rect.right) -
          Math.max(boxA.rect.left, boxB.rect.left);

        const overlapY =
          Math.min(boxA.rect.bottom, boxB.rect.bottom) -
          Math.max(boxA.rect.top, boxB.rect.top);

        if (overlapX > 3 && overlapY > 3) {
          issues.push(
            `diagram #${index}: overlapping labels "${boxA.label.slice(0, 24)}" and "${boxB.label.slice(0, 24)}"`
          );
        }
      }
    }
  };

  /**
   * Check text clipping and ink contrast inside one SVG.
   * @param {number} index - Diagram index on the page.
   * @param {SVGSVGElement} svg - Rendered SVG element.
   * @param {DOMRect} sRect - SVG bounding rect.
   * @param {string} containerBg - Computed container background color.
   * @param {string} pageBg - Computed page body background color.
   * @returns {void}
   */
  const checkSvgTexts = (index, svg, sRect, containerBg, pageBg) => {
    /** @type {Array<{ label: string; rect: DOMRect }>} */
    const textBoxes = [];

    for (const node of svg.querySelectorAll("text, foreignObject")) {
      const label = (node.textContent ?? "").trim();

      if (label.length === 0) {
        continue;
      }

      const rect = node.getBoundingClientRect();

      if (rect.width === 0 || rect.height === 0) {
        continue;
      }

      if (
        rect.left < sRect.left - 3 ||
        rect.right > sRect.right + 3 ||
        rect.top < sRect.top - 3 ||
        rect.bottom > sRect.bottom + 3
      ) {
        issues.push(
          `diagram #${index}: text "${label.slice(0, 32)}" clipped outside SVG`
        );
      }

      const nodeStyle = getComputedStyle(node);

      const ink =
        node.tagName.toLowerCase() === "text"
          ? nodeStyle.fill
          : nodeStyle.color;

      if (
        ink.length > 0 &&
        (ink === containerBg ||
          (containerBg === "rgba(0, 0, 0, 0)" && ink === pageBg))
      ) {
        issues.push(
          `diagram #${index}: text "${label.slice(0, 32)}" matches background (${ink})`
        );
      }

      textBoxes.push({ label, rect });
    }

    checkOverlaps(index, textBoxes);
  };

  const allContainers = [
    ...document.querySelectorAll(
      "blume-mermaid, [data-peal-diagram], .peal-diagram, figure:has(svg)"
    ),
  ];

  const containers = allContainers.filter(
    (el, idx) =>
      !allContainers.some((other, oi) => oi !== idx && other.contains(el))
  );

  const pageBg = getComputedStyle(document.body).backgroundColor;

  if (document.documentElement.scrollWidth > window.innerWidth + 2) {
    issues.push(
      `page horizontal overflow: scrollWidth=${document.documentElement.scrollWidth} > innerWidth=${window.innerWidth}`
    );
  }

  for (const [index, container] of containers.entries()) {
    const svg = container.querySelector("svg");

    if (svg === null) {
      issues.push(`diagram #${index}: missing rendered <svg>`);
      continue;
    }

    const cRect = container.getBoundingClientRect();
    const sRect = svg.getBoundingClientRect();
    const containerBg = getComputedStyle(container).backgroundColor;

    checkBounds(index, cRect, sRect);

    if (scheme === "dark" && containerBg === "rgb(255, 255, 255)") {
      issues.push(
        `diagram #${index}: dark mode panel stuck on pure white #ffffff`
      );
    }

    checkSvgTexts(index, svg, sRect, containerBg, pageBg);
  }

  return { count: containers.length, issues };
};

/**
 * Enforce active theme attributes on the document root in the browser.
 * @param {string} scheme - Active color scheme ("light" or "dark").
 * @returns {void}
 */
const applyThemeInPage = (scheme) => {
  const root = document.documentElement;

  root.dataset.theme = scheme;
  root.classList.toggle("dark", scheme === "dark");
  root.style.colorScheme = scheme;
};

/**
 * Pre-seed Blume and Peal theme localStorage keys before first paint.
 * @param {string} scheme - Active color scheme ("light" or "dark").
 * @returns {void}
 */
const seedThemeStorage = (scheme) => {
  localStorage.setItem("blume-theme", scheme);
  localStorage.setItem("peal-theme", scheme);
};

/**
 * Execute an async callback sequentially across an array.
 * @template TItem
 * @param {TItem[]} items - Input items.
 * @param {(item: TItem, index: number) => Promise<void>} runner - Async handler per item.
 * @param {number} [index] - Current recursion index.
 * @returns {Promise<void>} Resolves once all items finish.
 */
const runSequentially = async (items, runner, index = 0) => {
  if (index >= items.length) {
    return;
  }

  const item = items[index];

  if (item !== undefined) {
    await runner(item, index);
  }

  await runSequentially(items, runner, index + 1);
};

/**
 * Navigate to one route, run diagram assertions, and capture per-diagram PNGs.
 * @param {PageLike} page - Active Playwright page.
 * @param {string} baseUrl - Docs server origin URL.
 * @param {string} modeName - Active mode label.
 * @param {ModeSpec} spec - Active mode viewport & theme spec.
 * @param {string} rawRoute - Route to inspect.
 * @param {string} outDir - Output directory for screenshots.
 * @param {string[]} problems - Accumulator for assertion failures.
 * @param {ShotEntry[]} shots - Accumulator for captured screenshots.
 * @returns {Promise<void>} Resolves after route checks complete.
 */
const inspectRoute = async (
  page,
  baseUrl,
  modeName,
  spec,
  rawRoute,
  outDir,
  problems,
  shots
) => {
  const route = rawRoute.startsWith("/") ? rawRoute : `/${rawRoute}`;

  await page.goto(`${baseUrl}${route}`, { waitUntil: "networkidle" });
  await page.evaluate(applyThemeInPage, spec.colorScheme);
  await page.waitForTimeout(450);

  const report = await page.evaluate(inspectDiagramsInPage, spec.colorScheme);

  if (report.count === 0) {
    problems.push(`${modeName} ${route}: expected at least 1 diagram, found 0`);
  }

  for (const issue of new Set(report.issues)) {
    problems.push(`${modeName} ${route}: ${issue}`);
  }

  const handles = await page.$$(DIAGRAM_SELECTOR);

  await runSequentially(handles, async (handle, idx) => {
    const filename = `${modeName}-${slugFor(route)}-${idx}.png`;
    const filePath = path.join(outDir, filename);

    try {
      await handle.screenshot({ path: filePath });
      shots.push({ filename, modeName, route });
    } catch {
      // Zero-height elements are already captured in problems above.
    }
  });
};

/**
 * Render an HTML and PNG contact sheet containing all captured diagrams.
 * @param {BrowserLike} browser - Running Playwright browser.
 * @param {string} outDir - Output directory path.
 * @param {ShotEntry[]} shots - Captured diagram entries.
 * @returns {Promise<void>} Resolves once diagram-sheet.png is written.
 */
const renderContactSheet = async (browser, outDir, shots) => {
  if (shots.length === 0) {
    return;
  }

  const sheetHtml = path.join(outDir, "diagram-sheet.html");
  const sheetPng = path.join(outDir, "diagram-sheet.png");

  const figures = shots
    .map(
      (shot) => `<figure>
  <figcaption>${shot.modeName} — ${shot.route}</figcaption>
  <img src="./${shot.filename}" alt="${shot.route} ${shot.modeName}" />
</figure>`
    )
    .join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Peal Docs Diagram Sheet</title>
<style>
  body { margin: 0; padding: 24px; background: #0f1117; color: #f5f5f4; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
  h1 { margin: 0 0 20px; font-size: 18px; font-weight: 600; }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
  figure { margin: 0; background: #161923; border: 1px solid #252836; border-radius: 8px; overflow: hidden; }
  figcaption { padding: 6px 10px; font-size: 12px; color: #c2c6d6; border-bottom: 1px solid #252836; font-family: ui-monospace, monospace; }
  img { display: block; max-width: 100%; height: auto; margin: 0 auto; }
</style>
</head>
<body>
<h1>Peal Docs Diagram Verification Sheet (${shots.length} captures)</h1>
<div class="grid">
${figures}
</div>
</body>
</html>
`;

  fs.writeFileSync(sheetHtml, html, "utf-8");

  const sheetPage = await browser.newPage({
    deviceScaleFactor: 2,
    viewport: { height: 1000, width: 1400 },
  });

  await sheetPage.goto(pathToFileURL(sheetHtml).href, {
    waitUntil: "networkidle",
  });
  await sheetPage.screenshot({ fullPage: true, path: sheetPng });
  process.stdout.write(`Diagram sheet PNG: ${sheetPng}\n`);
};

const main = async () => {
  const opts = parseArgs(process.argv.slice(2));
  const routes = opts.all ? discoverDiagramRoutes() : opts.routes;

  if (routes.length === 0) {
    process.stdout.write("No diagram routes specified or discovered.\n");
    process.exit(0);
  }

  const outDir = path.resolve(opts.outDir);

  fs.mkdirSync(outDir, { recursive: true });

  const chromium = await loadPlaywright();
  const executablePath = findChromiumExecutable();

  const browser = await chromium.launch(
    executablePath === undefined ? {} : { executablePath }
  );

  /** @type {string[]} */
  const problems = [];
  /** @type {ShotEntry[]} */
  const shots = [];

  await runSequentially(opts.modes, async (modeName) => {
    const spec = MODE_MAP[modeName];

    if (spec === undefined) {
      throw new Error(
        `Unknown mode "${modeName}". Valid: ${Object.keys(MODE_MAP).join(", ")}`
      );
    }

    const context = await browser.newContext({
      colorScheme: spec.colorScheme,
      deviceScaleFactor: 2,
      viewport: { height: spec.height, width: spec.width },
    });

    await context.addInitScript(seedThemeStorage, spec.colorScheme);

    const page = await context.newPage();

    await runSequentially(routes, async (rawRoute) => {
      await inspectRoute(
        page,
        opts.baseUrl,
        modeName,
        spec,
        rawRoute,
        outDir,
        problems,
        shots
      );
    });
    await context.close();
  });

  await renderContactSheet(browser, outDir, shots);
  await browser.close();

  if (problems.length > 0) {
    process.stderr.write(`Found ${problems.length} diagram issue(s):\n`);

    for (const problem of problems) {
      process.stderr.write(`  - ${problem}\n`);
    }

    process.exit(1);
  }

  process.stdout.write(`All ${shots.length} diagram captures passed.\n`);
};

try {
  await main();
} catch (error) {
  process.stderr.write(
    `Error: ${error instanceof Error ? error.message : String(error)}\n`
  );
  process.exit(1);
}

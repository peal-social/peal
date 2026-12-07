#!/usr/bin/env bash
# Capture 4-mode screenshots (desktop 1440x900 & mobile 390x844 x light & dark)
# of Peal docs routes against a running local docs server, plus a contact sheet
# (contact-sheet.html and contact-sheet.png) for fast visual inspection.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: screenshot.sh [options] <route>...

Captures 4-mode (1440x900 desktop & 390x844 mobile x light & dark) screenshots
against a running Peal docs server and renders a visual contact sheet.

Options:
  --base-url <url>   Running docs server origin (default: http://localhost:4322)
  --out <dir>        Output directory (default: /tmp/peal-docs-shots)
  --modes <csv>      Modes to capture (default: desktop-light,desktop-dark,mobile-light,mobile-dark)
  --full-page        Capture full scrollable page height (default: viewport + top fold, 1600px max)
  -h, --help         Show this help message and exit

Example:
  DOCS_SITE_URL=http://localhost:4322 bun nx run peal-docs:dev
  .agents/skills/write-docs/scripts/screenshot.sh --out /tmp/shots / /peal-api /changelog
EOF
}

base_url="http://localhost:4322"
out_dir="/tmp/peal-docs-shots"
modes="desktop-light,desktop-dark,mobile-light,mobile-dark"
full_page="0"
routes=()

while [ "$#" -gt 0 ]; do
  case "$1" in
    --base-url)
      base_url="$2"
      shift 2
      ;;
    --out)
      out_dir="$2"
      shift 2
      ;;
    --modes)
      modes="$2"
      shift 2
      ;;
    --full-page)
      full_page="1"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      routes+=("$1")
      shift
      ;;
  esac
done

if [ "${#routes[@]}" -eq 0 ]; then
  routes=("/")
fi

mkdir -p "$out_dir"

if ! curl -sf -o /dev/null "${base_url%/}/"; then
  echo "Docs server not reachable at ${base_url}. Start it with:" >&2
  echo "  DOCS_SITE_URL=${base_url} bun nx run peal-docs:dev" >&2
  exit 1
fi

PEAL_SHOT_BASE_URL="${base_url%/}" \
PEAL_SHOT_OUT_DIR="$out_dir" \
PEAL_SHOT_MODES="$modes" \
PEAL_SHOT_FULL_PAGE="$full_page" \
node --input-type=module - "${routes[@]}" <<'NODE'
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const baseUrl = process.env.PEAL_SHOT_BASE_URL;
const outDir = path.resolve(process.env.PEAL_SHOT_OUT_DIR);
const fullPage = process.env.PEAL_SHOT_FULL_PAGE === "1";
const requestedModes = (process.env.PEAL_SHOT_MODES || "").split(",").filter(Boolean);
const routes = process.argv.slice(2);

const MODE_MAP = {
  "desktop-light": { colorScheme: "light", height: 900, width: 1440 },
  "desktop-dark": { colorScheme: "dark", height: 900, width: 1440 },
  "mobile-light": { colorScheme: "light", height: 844, width: 390 },
  "mobile-dark": { colorScheme: "dark", height: 844, width: 390 },
};

async function loadPlaywright() {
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
      .filter((d) => /^playwright-core@\d/u.test(d))
      .sort()
      .reverse();
    const fullEntries = allEntries
      .filter((d) => /^playwright@\d/u.test(d))
      .sort()
      .reverse();
    for (const entry of [...coreEntries, ...fullEntries]) {
      candidates.push(path.join(bunCache, entry, "index.mjs"));
      candidates.push(path.join(bunCache, entry, "index.js"));
    }
  }
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const mod = await import(pathToFileURL(candidate).href);
      if (typeof mod === "object" && mod !== null) {
        if (typeof mod.chromium === "object" && mod.chromium !== null) {
          return mod.chromium;
        }
        if (
          typeof mod.default === "object" &&
          mod.default !== null &&
          typeof mod.default.chromium === "object" &&
          mod.default.chromium !== null
        ) {
          return mod.default.chromium;
        }
      }
    } catch {
      continue;
    }
  }
  throw new Error(
    "Could not locate playwright-core/playwright in node_modules or ~/.bun/install/cache",
  );
}

function findChromiumExecutable() {
  const roots = [
    path.join(os.homedir(), "Library/Caches/ms-playwright"),
    path.join(os.homedir(), ".cache/ms-playwright"),
  ];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const dirs = fs
      .readdirSync(root)
      .filter((d) => /^chromium(?:_headless_shell)?-\d+/u.test(d))
      .sort()
      .reverse();
    for (const dir of dirs) {
      const probes = [
        path.join(root, dir, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
        path.join(root, dir, "chrome-mac/Chromium.app/Contents/MacOS/Chromium"),
        path.join(root, dir, "chrome-headless-shell-mac-arm64/chrome-headless-shell"),
        path.join(root, dir, "chrome-linux/chrome"),
        path.join(root, dir, "chrome-linux64/chrome"),
        path.join(root, dir, "chrome-headless-shell-linux64/chrome-headless-shell"),
      ];
      for (const probe of probes) {
        if (fs.existsSync(probe)) return probe;
      }
    }
  }
  const systemBins = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  return systemBins.find((p) => fs.existsSync(p));
}

function slugFor(route) {
  const cleaned = route.replace(/^\/+|\/+$/gu, "");
  return cleaned === "" ? "home" : cleaned.replaceAll("/", "_");
}

const chromium = await loadPlaywright();
const executablePath = findChromiumExecutable();
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const cards = [];

for (const modeName of requestedModes) {
  const spec = MODE_MAP[modeName];
  if (!spec) {
    throw new Error(`Unknown mode "${modeName}". Valid: ${Object.keys(MODE_MAP).join(", ")}`);
  }
  const context = await browser.newContext({
    colorScheme: spec.colorScheme,
    deviceScaleFactor: 2,
    viewport: { height: spec.height, width: spec.width },
  });
  await context.addInitScript((scheme) => {
    localStorage.setItem("blume-theme", scheme);
    localStorage.setItem("peal-theme", scheme);
  }, spec.colorScheme);

  const page = await context.newPage();
  for (const route of routes) {
    const normalized = route.startsWith("/") ? route : `/${route}`;
    const targetUrl = `${baseUrl}${normalized}`;
    await page.goto(targetUrl, { waitUntil: "networkidle" });
    await page.evaluate((scheme) => {
      const root = document.documentElement;
      root.dataset.theme = scheme;
      root.classList.toggle("dark", scheme === "dark");
      root.style.colorScheme = scheme;
    }, spec.colorScheme);
    await page.waitForTimeout(250);

    const filename = `${slugFor(normalized)}-${modeName}.png`;
    const filePath = path.join(outDir, filename);
    await page.screenshot({ fullPage, path: filePath });
    cards.push({ filename, modeName, route: normalized });
    process.stdout.write(`Captured ${filePath}\n`);
  }
  await context.close();
}

const grouped = new Map();
for (const card of cards) {
  const list = grouped.get(card.route) ?? [];
  list.push(card);
  grouped.set(card.route, list);
}

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Peal Docs Contact Sheet</title>
<style>
  body { margin: 0; padding: 24px; background: #0f1117; color: #f5f5f4; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
  h1 { margin: 0 0 20px; font-size: 18px; font-weight: 600; }
  section { margin-bottom: 28px; }
  h2 { margin: 0 0 10px; font-size: 14px; font-weight: 600; color: #8da4ff; font-family: ui-monospace, monospace; }
  .grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; align-items: start; }
  figure { margin: 0; background: #161923; border: 1px solid #252836; border-radius: 8px; overflow: hidden; }
  figcaption { padding: 6px 10px; font-size: 12px; color: #c2c6d6; border-bottom: 1px solid #252836; font-family: ui-monospace, monospace; }
  img { display: block; width: 100%; height: auto; }
</style>
</head>
<body>
<h1>Peal Docs 4-Mode Contact Sheet (${baseUrl})</h1>
${[...grouped.entries()]
  .map(
    ([route, items]) => `<section>
  <h2>${route}</h2>
  <div class="grid">
    ${items
      .map(
        (item) => `<figure>
      <figcaption>${item.modeName}</figcaption>
      <img src="./${item.filename}" alt="${route} ${item.modeName}" />
    </figure>`,
      )
      .join("\n")}
  </div>
</section>`,
  )
  .join("\n")}
</body>
</html>
`;

const sheetHtml = path.join(outDir, "contact-sheet.html");
const sheetPng = path.join(outDir, "contact-sheet.png");
fs.writeFileSync(sheetHtml, html, "utf8");

const sheetPage = await browser.newPage({
  deviceScaleFactor: 2,
  viewport: { height: 1000, width: 1600 },
});
await sheetPage.goto(pathToFileURL(sheetHtml).href, { waitUntil: "networkidle" });
await sheetPage.screenshot({ fullPage: true, path: sheetPng });
await browser.close();

process.stdout.write(`Contact sheet HTML: ${sheetHtml}\n`);
process.stdout.write(`Contact sheet PNG:  ${sheetPng}\n`);
NODE

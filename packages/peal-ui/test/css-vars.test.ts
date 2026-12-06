// Every CSS custom property referenced via `var(--...)` across Peal's CSS
// stylesheets (`peal-ui`, `peal-web`, `peal-site`, `peal-blog`, `peal-docs`)
// must resolve to a defined property (or an allowlisted external runtime var).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.join(import.meta.dirname, "../../..");

const collectCssFiles = (dir: string): readonly string[] => {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".astro" ||
      entry.name === ".blume"
    ) {
      continue;
    }

    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...collectCssFiles(full));
    } else if (entry.name.endsWith(".css")) {
      files.push(full);
    }
  }

  return files;
};

const cssRoots = [
  "packages/peal-ui/src/styles",
  "packages/peal-web/src",
  "packages/peal-site/src/styles",
  "packages/peal-blog/src/styles",
  "packages/peal-docs",
].map((rel) => path.join(repoRoot, rel));

const externalVarPrefixes = [
  "--tw-",
  "--blume-",
  "--studio-",
  "--font-geist-",
  "--anchor-",
  "--available-",
  "--active-tab-",
  "--toast-",
  "--drawer-",
  "--popup-",
  "--positioner-",
  "--transform-origin",
  "--keyboard-inset",
  "--nested-dialogs",
  "--peal-consent-height",
];

const isExternalVar = (name: string): boolean =>
  externalVarPrefixes.some((prefix) => name.startsWith(prefix));

describe("CSS custom property integrity across surfaces", () => {
  it("resolves every var(--...) reference in Peal stylesheets to a defined token", () => {
    const files = cssRoots.flatMap(collectCssFiles);
    const defined = new Set<string>();

    for (const file of files) {
      const css = readFileSync(file, "utf-8");

      for (const match of css.matchAll(/(?<name>--[a-z0-9-]+)\s*:/gu)) {
        if (match.groups?.["name"] !== undefined) {
          defined.add(match.groups["name"]);
        }
      }

      for (const match of css.matchAll(/@property\s+(?<name>--[a-z0-9-]+)/gu)) {
        if (match.groups?.["name"] !== undefined) {
          defined.add(match.groups["name"]);
        }
      }
    }

    const missing: string[] = [];

    for (const file of files) {
      const css = readFileSync(file, "utf-8");
      const rel = path.relative(repoRoot, file);

      for (const match of css.matchAll(/var\(\s*(?<name>--[a-z0-9-]+)\s*(?:,|\))/gu)) {
        const name = match.groups?.["name"];

        if (name !== undefined && !defined.has(name) && !isExternalVar(name)) {
          missing.push(`${rel}: ${name}`);
        }
      }
    }

    expect(missing).toEqual([]);
  });
});

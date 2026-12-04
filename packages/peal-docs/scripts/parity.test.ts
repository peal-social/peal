// Keeps EN (docs/) and FR (docs/fr/) page trees in parity and keeps theme.css
// referencing tokens.css variables instead of duplicating palette hex values.
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const docsPkgRoot = path.join(import.meta.dirname, "..");
const docsRoot = path.join(docsPkgRoot, "docs");

const walkMdx = (dir: string, skipFr: boolean): string[] => {
  const out: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (skipFr && entry.isDirectory() && entry.name === "fr") {
      continue;
    }

    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      out.push(...walkMdx(full, false));
    } else if (entry.isFile() && entry.name.endsWith(".mdx")) {
      out.push(full);
    }
  }

  return out;
};

describe("peal-docs EN/FR parity and theme hygiene", () => {
  it("keeps identical relative .mdx paths across docs/ (EN) and docs/fr/ (FR)", () => {
    const enPages = walkMdx(docsRoot, true)
      .map((file) => path.relative(docsRoot, file))
      .toSorted();

    const frRoot = path.join(docsRoot, "fr");

    const frPages = walkMdx(frRoot, false)
      .map((file) => path.relative(frRoot, file))
      .toSorted();

    expect(frPages).toStrictEqual(enPages);
  });

  it("keeps theme.css free of raw palette hex colors (only #ffffff allowed)", () => {
    const css = readFileSync(path.join(docsPkgRoot, "theme.css"), "utf-8");

    const rawHex = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b/gu)].flatMap(
      (match) => {
        const hex = match[0].toLowerCase();

        return hex === "#ffffff" ? [] : [hex];
      }
    );

    expect(rawHex).toStrictEqual([]);
  });
});

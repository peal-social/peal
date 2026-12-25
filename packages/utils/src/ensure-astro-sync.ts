// Runs `astro sync` for `packages/site` only when its config, content schema,
// installed Astro version, authors list, or content frontmatter have changed
// since the last successful generation of `.astro/{types,content,fonts}.d.ts`.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { REPO_ROOT } from "./lib/repo.ts";

const STATIC_INPUTS = [
  "packages/site/package.json",
  "packages/site/astro.config.mjs",
  "packages/site/src/content.config.ts",
  "packages/site/src/content/authors.json",
] as const;

const ASTRO_MANIFEST_CANDIDATES = [
  "packages/site/node_modules/astro/package.json",
  "node_modules/astro/package.json",
] as const;

const REQUIRED_OUTPUTS = [
  "packages/site/.astro/types.d.ts",
  "packages/site/.astro/content.d.ts",
  "packages/site/.astro/fonts.d.ts",
] as const;

const FRONTMATTER_PATTERN = /^---\r?\n[\s\S]*?\r?\n---/u;

const collectMarkdownFiles = (dir: string, out: string[]): void => {
  if (!existsSync(dir)) {
    return;
  }

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      collectMarkdownFiles(fullPath, out);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".md") || entry.name.endsWith(".mdx"))
    ) {
      out.push(fullPath);
    }
  }
};

const hashFile = (
  hash: ReturnType<typeof createHash>,
  rootDir: string,
  relPath: string
): void => {
  const fullPath = path.join(rootDir, relPath);
  hash.update(`${relPath}\0`);

  if (!existsSync(fullPath)) {
    hash.update("missing\n");

    return;
  }

  hash.update(readFileSync(fullPath));
  hash.update("\n");
};

const hashContentFrontmatter = (
  hash: ReturnType<typeof createHash>,
  rootDir: string
): void => {
  const files: string[] = [];

  collectMarkdownFiles(
    path.join(rootDir, "packages", "site", "src", "content"),
    files
  );

  files.sort((a, b) => a.localeCompare(b));

  for (const fullPath of files) {
    const rel = path.relative(rootDir, fullPath).replaceAll("\\", "/");
    const raw = readFileSync(fullPath, "utf-8");
    const match = FRONTMATTER_PATTERN.exec(raw);
    hash.update(`${rel}\0`);
    // Fail closed when a file has no YAML frontmatter block by hashing the whole file.
    hash.update(match === null ? raw : match[0]);
    hash.update("\n");
  }
};

/**
 * Computes a SHA-256 hash over every input that shapes `packages/site/.astro/*.d.ts`.
 */
export const computeAstroSyncHash = (rootDir: string): string => {
  const hash = createHash("sha256");

  for (const relPath of STATIC_INPUTS) {
    hashFile(hash, rootDir, relPath);
  }

  for (const manifestPath of ASTRO_MANIFEST_CANDIDATES) {
    const fullPath = path.join(rootDir, manifestPath);

    if (existsSync(fullPath)) {
      hashFile(hash, rootDir, manifestPath);
      break;
    }
  }

  hashContentFrontmatter(hash, rootDir);

  return hash.digest("hex");
};

const stampPathFor = (rootDir: string): string =>
  path.join(rootDir, "packages", "site", ".astro", ".peal-sync-hash");

const outputsExist = (rootDir: string): boolean =>
  REQUIRED_OUTPUTS.every((relPath) => existsSync(path.join(rootDir, relPath)));

const writeStampAtomic = (stampPath: string, expectedHash: string): void => {
  mkdirSync(path.dirname(stampPath), { recursive: true });
  const tempPath = `${stampPath}.${String(process.pid)}.tmp`;
  writeFileSync(tempPath, `${expectedHash}\n`);
  renameSync(tempPath, stampPath);
};

const main = (): void => {
  const force = process.argv.includes("--force");

  if (!force && process.env["PEAL_SKIP_STATIC_PRELUDE"] === "1") {
    return;
  }

  const expectedHash = computeAstroSyncHash(REPO_ROOT);
  const stampPath = stampPathFor(REPO_ROOT);

  if (
    !force &&
    outputsExist(REPO_ROOT) &&
    existsSync(stampPath) &&
    readFileSync(stampPath, "utf-8").trim() === expectedHash
  ) {
    return;
  }

  const proc = Bun.spawnSync(
    ["bun", "--cwd", "packages/site", "astro", "sync"],
    {
      cwd: REPO_ROOT,
      stderr: "inherit",
      stdout: "inherit",
    }
  );

  const exitCode = proc.exitCode ?? 1;

  if (exitCode !== 0) {
    process.exitCode = exitCode;

    return;
  }

  writeStampAtomic(stampPath, expectedHash);
};

if (import.meta.main) {
  main();
}

// Patches the workspace's TypeScript, tsrs and Oxlint with Effect's language
// service (effect-tsgo patch), so tsrs, tsc and the editor report Effect's
// diagnostics, and Oxlint runs the `effecttsgo` rules of oxlint.config.ts.
//
// @effect/tsgo ships a build for each TypeScript, tsrs, Oxlint and tsgolint
// version it supports, and refuses any other. On install (the root package's
// prepare) a refusal is a warning, so `bun install` still works; with
// --strict (bun run typecheck, bun run check) it fails, so no check passes
// without the diagnostics.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { Option, Schema } from "effect";

import { REPO_ROOT } from "./lib/repo.ts";

const PatchStampSchema = Schema.Struct({
  fingerprint: Schema.String,
});

const decodePatchStamp = Schema.decodeUnknownOption(
  Schema.fromJsonString(PatchStampSchema)
);

const PackageVersionSchema = Schema.Struct({
  version: Schema.optional(Schema.String),
});

const decodePackageVersion = Schema.decodeUnknownOption(
  Schema.fromJsonString(PackageVersionSchema)
);

const TRACKED_PATHS = [
  "node_modules/@effect/tsgo/package.json",
  "node_modules/@effect/tsgo/dist/effect-tsgo.cjs",
  "node_modules/typescript/package.json",
  "node_modules/typescript/lib/tsc.js",
  "node_modules/typescript/lib/getExePath.js",
  "node_modules/.bin/tsc",
  "node_modules/tsrs/package.json",
  "node_modules/.bin/tsrs",
  "node_modules/oxlint/package.json",
  "node_modules/.bin/oxlint",
  "node_modules/oxlint-tsgolint/package.json",
  "node_modules/.bin/tsgolint",
] as const;

const readArtifactSignature = (rootDir: string, relPath: string): string => {
  const fullPath = path.join(rootDir, relPath);

  if (!existsSync(fullPath)) {
    return `${relPath}:missing`;
  }

  const resolved = realpathSync(fullPath);
  const stats = statSync(resolved);
  const base = `${relPath}:${resolved}:${String(stats.size)}:${String(stats.mtimeMs)}`;

  if (!relPath.endsWith("package.json")) {
    return base;
  }

  const parsed = decodePackageVersion(readFileSync(resolved, "utf-8"));

  const version = Option.isSome(parsed)
    ? (parsed.value.version ?? "none")
    : "unparsed";

  return `${base}:v=${version}`;
};

/**
 * Computes a deterministic SHA-256 fingerprint over installed `@effect/tsgo`,
 * `typescript`, `tsrs`, `oxlint`, and `oxlint-tsgolint` versions and artifact metadata.
 */
export const computePatchFingerprint = (rootDir: string): string => {
  const hash = createHash("sha256");

  for (const relPath of TRACKED_PATHS) {
    hash.update(readArtifactSignature(rootDir, relPath));
    hash.update("\n");
  }

  return hash.digest("hex");
};

const stampPathFor = (rootDir: string): string =>
  path.join(rootDir, "node_modules", ".cache", "peal-effect-tsgo-patch.json");

const hasMatchingStamp = (rootDir: string): boolean => {
  const stampPath = stampPathFor(rootDir);

  if (!existsSync(stampPath)) {
    return false;
  }

  const decoded = decodePatchStamp(readFileSync(stampPath, "utf-8"));

  return (
    Option.isSome(decoded) &&
    decoded.value.fingerprint === computePatchFingerprint(rootDir)
  );
};

const writeStamp = (rootDir: string): void => {
  const stampPath = stampPathFor(rootDir);
  mkdirSync(path.dirname(stampPath), { recursive: true });
  const tempPath = `${stampPath}.${String(process.pid)}.tmp`;

  const payload = JSON.stringify({
    fingerprint: computePatchFingerprint(rootDir),
  });

  writeFileSync(tempPath, `${payload}\n`);
  renameSync(tempPath, stampPath);
};

const reportPatchFailure = (strict: boolean): void => {
  const message = [
    "Effect's language service could not patch TypeScript, tsrs or Oxlint: the installed @effect/tsgo has no build for this TypeScript, tsrs, oxlint or oxlint-tsgolint version.",
    "Move typescript, tsrs, oxlint, oxlint-tsgolint and @effect/tsgo together, to versions @effect/tsgo's README lists as supported (Dependabot's typescript group does), then run bun install.",
    strict
      ? "bun run typecheck and bun run check fail until then."
      : "Until then tsrs, tsc and the editor run without Effect's diagnostics, and bun run typecheck and bun run check fail.",
  ].join("\n");

  process.stderr.write(`\n${strict ? "error" : "warning"}: ${message}\n\n`);
  process.exitCode = strict ? 1 : 0;
};

const installGitHooks = (): void => {
  const hk = Bun.which("hk");

  if (hk === null) {
    process.stderr.write(
      "note: install `hk` (https://hk.jdx.dev) and run `hk install` to enable local pre-commit and pre-push hooks.\n"
    );

    return;
  }

  Bun.spawnSync([hk, "install"], {
    cwd: REPO_ROOT,
    stderr: "pipe",
    stdout: "pipe",
  });
};

const main = (): void => {
  const strict = process.argv.includes("--strict");
  const force = process.argv.includes("--force");
  const skipPrelude = process.env["PEAL_SKIP_STATIC_PRELUDE"] === "1";

  if (strict && !force && (skipPrelude || hasMatchingStamp(REPO_ROOT))) {
    return;
  }

  const patcher = path.join(REPO_ROOT, "node_modules", ".bin", "effect-tsgo");

  const { exitCode } = Bun.spawnSync(
    [patcher, "patch", "--typescript", "--tsrs", "--oxlint"],
    {
      stderr: "inherit",
      stdout: "inherit",
    }
  );

  if (exitCode === 0) {
    writeStamp(REPO_ROOT);
  } else {
    reportPatchFailure(strict);
  }

  // Install git hooks automatically on local `bun install` so both contributors
  // and coding agents run the `hk.pkl` pre-commit and pre-push checks without
  // relying on manual instructions.
  if (!strict && process.env["CI"] === undefined) {
    installGitHooks();
  }
};

if (import.meta.main) {
  main();
}

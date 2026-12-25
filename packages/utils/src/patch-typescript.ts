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
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { Option, Schema } from "effect";

import { REPO_ROOT } from "./lib/repo.ts";

const PatchStampSchema = Schema.Struct({
  fingerprint: Schema.String,
});

const decodePatchStamp = Schema.decodeUnknownOption(
  Schema.fromJsonString(PatchStampSchema)
);

const PackageManifestSchema = Schema.Struct({
  optionalDependencies: Schema.optional(
    Schema.Record(Schema.String, Schema.String)
  ),
  version: Schema.optional(Schema.String),
});

const decodePackageManifest = Schema.decodeUnknownOption(
  Schema.fromJsonString(PackageManifestSchema)
);

const BASE_MANIFEST_PATHS = [
  "node_modules/@effect/tsgo/package.json",
  "node_modules/@effect/tsgo/dist/effect-tsgo.cjs",
  "node_modules/typescript/package.json",
  "node_modules/tsrs/package.json",
  "node_modules/oxlint/package.json",
  "node_modules/oxlint-tsgolint/package.json",
] as const;

const resolveInstalledOptionalDir = (
  rootDir: string,
  parentPkg: string
): string | undefined => {
  const manifestPath = path.join(
    rootDir,
    "node_modules",
    parentPkg,
    "package.json"
  );

  if (!existsSync(manifestPath)) {
    return undefined;
  }

  const resolvedManifest = realpathSync(manifestPath);
  const parsed = decodePackageManifest(readFileSync(resolvedManifest, "utf-8"));

  if (Option.isNone(parsed)) {
    return undefined;
  }

  const req = createRequire(resolvedManifest);

  for (const depName of Object.keys(parsed.value.optionalDependencies ?? {})) {
    try {
      const targetJson = req.resolve(`${depName}/package.json`);

      return path.dirname(realpathSync(targetJson));
    } catch {
      continue;
    }
  }

  return undefined;
};

const findNodeAddon = (dir: string): string | undefined => {
  if (!existsSync(dir)) {
    return undefined;
  }

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".node")) {
      return path.join(dir, entry.name);
    }
  }

  return undefined;
};

const resolvePatchedTargets = (
  rootDir: string
): readonly string[] | undefined => {
  const exe = process.platform === "win32" ? ".exe" : "";
  const tsDir = resolveInstalledOptionalDir(rootDir, "typescript");
  const tsrsDir = resolveInstalledOptionalDir(rootDir, "tsrs");
  const tsgolintDir = resolveInstalledOptionalDir(rootDir, "oxlint-tsgolint");
  const oxlintBindingDir = resolveInstalledOptionalDir(rootDir, "oxlint");

  const oxlintManifest = path.join(
    rootDir,
    "node_modules",
    "oxlint",
    "package.json"
  );

  if (
    tsDir === undefined ||
    tsrsDir === undefined ||
    tsgolintDir === undefined ||
    oxlintBindingDir === undefined ||
    !existsSync(oxlintManifest)
  ) {
    return undefined;
  }

  const oxlintNode = findNodeAddon(oxlintBindingDir);

  if (oxlintNode === undefined) {
    return undefined;
  }

  const oxlintDts = path.join(
    path.dirname(realpathSync(oxlintManifest)),
    "dist",
    "index.d.ts"
  );

  return [
    path.join(tsDir, "lib", `tsc${exe}`),
    path.join(tsrsDir, `tsrs${exe}`),
    path.join(tsgolintDir, `tsgolint${exe}`),
    oxlintNode,
    oxlintDts,
  ];
};

const hashFileMetadata = (
  hash: ReturnType<typeof createHash>,
  filePath: string
): boolean => {
  if (!existsSync(filePath)) {
    return false;
  }

  const resolved = realpathSync(filePath);
  const stats = statSync(resolved);
  hash.update(`${resolved}:${String(stats.size)}:${String(stats.mtimeMs)}`);

  if (resolved.endsWith("package.json")) {
    const parsed = decodePackageManifest(readFileSync(resolved, "utf-8"));

    const version = Option.isSome(parsed)
      ? (parsed.value.version ?? "none")
      : "unparsed";

    hash.update(`:v=${version}`);
  }

  hash.update("\n");

  return true;
};

/**
 * Computes a deterministic SHA-256 fingerprint over the 5 real binaries/files
 * mutated by `effect-tsgo patch`, their `.original` backup sentinels, and the
 * installed package manifests. Returns `undefined` if any target or `.original`
 * backup sentinel is missing (failing closed).
 */
export const computePatchFingerprint = (
  rootDir: string
): string | undefined => {
  const targets = resolvePatchedTargets(rootDir);

  if (targets === undefined) {
    return undefined;
  }

  const hash = createHash("sha256");

  for (const relPath of BASE_MANIFEST_PATHS) {
    if (!hashFileMetadata(hash, path.join(rootDir, relPath))) {
      return undefined;
    }
  }

  const tsgoOptDir = resolveInstalledOptionalDir(rootDir, "@effect/tsgo");

  if (tsgoOptDir !== undefined) {
    hashFileMetadata(hash, path.join(tsgoOptDir, "package.json"));
  }

  for (const target of targets) {
    if (
      !hashFileMetadata(hash, target) ||
      !hashFileMetadata(hash, `${target}.original`)
    ) {
      return undefined;
    }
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

  const currentFingerprint = computePatchFingerprint(rootDir);

  if (currentFingerprint === undefined) {
    return false;
  }

  const decoded = decodePatchStamp(readFileSync(stampPath, "utf-8"));

  return (
    Option.isSome(decoded) && decoded.value.fingerprint === currentFingerprint
  );
};

const clearStamp = (rootDir: string): void => {
  rmSync(stampPathFor(rootDir), { force: true });
};

const writeStamp = (rootDir: string): void => {
  const fingerprint = computePatchFingerprint(rootDir);

  if (fingerprint === undefined) {
    clearStamp(rootDir);

    return;
  }

  const stampPath = stampPathFor(rootDir);
  mkdirSync(path.dirname(stampPath), { recursive: true });
  const tempPath = `${stampPath}.${String(process.pid)}.tmp`;

  const payload = JSON.stringify({ fingerprint });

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

  const proc = Bun.spawnSync(
    [patcher, "patch", "--typescript", "--tsrs", "--oxlint"],
    {
      stderr: "inherit",
      stdout: "inherit",
    }
  );

  const exitCode = proc.exitCode ?? 1;

  if (exitCode === 0) {
    writeStamp(REPO_ROOT);
  } else {
    clearStamp(REPO_ROOT);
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

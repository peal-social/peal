// Content-hashed local cache and direct npx-binary resolver for `fern:check`.
// Hashes every file under `packages/sdk/fern/**` plus the pinned `fern-api` version
// from `fern.config.json` so repeated local checks complete in ~50ms while CI and
// `--no-cache` always run Fern.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { Option, Schema } from "effect";

import { parseStrictFlags, readBooleanFlag } from "./lib/cli.ts";
import { runGit } from "./lib/git.ts";
import { REPO_ROOT } from "./lib/repo.ts";

const FernCacheSchema = Schema.Struct({
  hash: Schema.String,
  version: Schema.String,
});

const decodeFernCache = Schema.decodeUnknownOption(
  Schema.fromJsonString(FernCacheSchema)
);

const PackageVersionSchema = Schema.Struct({
  version: Schema.optional(Schema.String),
});

const decodePackageVersion = Schema.decodeUnknownOption(
  Schema.fromJsonString(PackageVersionSchema)
);

const FernConfigSchema = Schema.Struct({
  version: Schema.String,
});

const decodeFernConfig = Schema.decodeUnknownSync(
  Schema.fromJsonString(FernConfigSchema)
);

/**
 * Reads the exact pinned Fern CLI version from `packages/sdk/fern/fern.config.json`.
 */
export const readPinnedFernVersion = (fernDir: string): string => {
  const configPath = path.join(fernDir, "fern.config.json");
  const config = decodeFernConfig(readFileSync(configPath, "utf-8"));

  return config.version;
};

const collectFilesRecursive = (dir: string, out: string[]): void => {
  if (!existsSync(dir)) {
    return;
  }

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      collectFilesRecursive(fullPath, out);
    } else if (entry.isFile()) {
      out.push(fullPath);
    }
  }
};

/**
 * Computes a deterministic SHA-256 hash over every file under `fernDir` and the pinned Fern version.
 */
export const computeFernInputHash = (
  fernDir: string,
  version: string
): string => {
  const files: string[] = [];
  collectFilesRecursive(fernDir, files);
  files.sort((a, b) => a.localeCompare(b));

  const hash = createHash("sha256");
  hash.update(`fern-api@${version}\n`);

  for (const fullPath of files) {
    const rel = path.relative(fernDir, fullPath).replaceAll("\\", "/");
    hash.update(`${rel}\0`);
    hash.update(readFileSync(fullPath));
    hash.update("\n");
  }

  return hash.digest("hex");
};

/**
 * Locates a previously downloaded `fern-api` binary matching `version` inside npm's `_npx` cache,
 * avoiding redundant `npx` wrapper startup overhead on cache misses.
 */
export const findCachedFernBinary = (
  npxCacheDir: string,
  version: string
): string | undefined => {
  if (process.platform === "win32" || !existsSync(npxCacheDir)) {
    return undefined;
  }

  for (const entry of readdirSync(npxCacheDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }

    const baseDir = path.join(npxCacheDir, entry.name, "node_modules");
    const manifestPath = path.join(baseDir, "fern-api", "package.json");
    const binPath = path.join(baseDir, ".bin", "fern");

    if (!existsSync(manifestPath) || !existsSync(binPath)) {
      continue;
    }

    const parsed = decodePackageVersion(readFileSync(manifestPath, "utf-8"));

    if (Option.isSome(parsed) && parsed.value.version === version) {
      return binPath;
    }
  }

  return undefined;
};

const resolveNpxCacheDir = (): string => {
  const npmCache =
    process.env["npm_config_cache"] ?? process.env["NPM_CONFIG_CACHE"];

  if (npmCache !== undefined && npmCache.trim().length > 0) {
    return path.join(npmCache.trim(), "_npx");
  }

  return path.join(os.homedir(), ".npm", "_npx");
};

const resolveCachePath = (rootDir: string): string => {
  const gitPath = runGit(rootDir, [
    "rev-parse",
    "--git-path",
    "peal-fern-check-cache.json",
  ]);

  if (gitPath.exitCode === 0 && gitPath.stdout.length > 0) {
    return path.resolve(rootDir, gitPath.stdout);
  }

  return path.join(
    rootDir,
    "node_modules",
    ".cache",
    "peal-fern-check-cache.json"
  );
};

const hasMatchingCache = (
  cachePath: string,
  expectedHash: string,
  version: string
): boolean => {
  if (!existsSync(cachePath)) {
    return false;
  }

  const parsed = decodeFernCache(readFileSync(cachePath, "utf-8"));

  return (
    Option.isSome(parsed) &&
    parsed.value.hash === expectedHash &&
    parsed.value.version === version
  );
};

const writeCache = (cachePath: string, hash: string, version: string): void => {
  mkdirSync(path.dirname(cachePath), { recursive: true });
  const tempPath = `${cachePath}.${String(process.pid)}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify({ hash, version })}\n`);
  renameSync(tempPath, cachePath);
};

const main = (): void => {
  const flags = parseStrictFlags(process.argv.slice(2), {
    "no-cache": { default: false, type: "boolean" },
  });

  const noCache = readBooleanFlag(flags, "no-cache");
  const isCi = Boolean(process.env["CI"]);
  const sdkDir = path.join(REPO_ROOT, "packages", "sdk");
  const fernDir = path.join(sdkDir, "fern");
  const fernVersion = readPinnedFernVersion(fernDir);
  const cachePath = resolveCachePath(REPO_ROOT);
  const inputHash = computeFernInputHash(fernDir, fernVersion);

  if (
    !isCi &&
    !noCache &&
    hasMatchingCache(cachePath, inputHash, fernVersion)
  ) {
    process.stdout.write(
      `[fern:check] cache hit (${inputHash.slice(0, 12)}) — packages/sdk/fern unchanged\n`
    );

    return;
  }

  const cachedBin = findCachedFernBinary(resolveNpxCacheDir(), fernVersion);

  const cmd =
    cachedBin === undefined
      ? ["npx", "--yes", `fern-api@${fernVersion}`, "check"]
      : [cachedBin, "check"];

  const proc = Bun.spawnSync(cmd, {
    cwd: sdkDir,
    stderr: "inherit",
    stdout: "inherit",
  });

  const exitCode = proc.exitCode ?? 1;

  if (exitCode !== 0) {
    process.exitCode = exitCode;

    return;
  }

  if (!isCi) {
    writeCache(cachePath, inputHash, fernVersion);
  }
};

if (import.meta.main) {
  main();
}

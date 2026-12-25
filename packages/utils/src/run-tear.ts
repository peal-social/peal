// Static runtime import-closure runner for `packages/server/test/*.tear.ts`.
// Uses `oxc-parser`'s Rust module record to run only the Tear models whose runtime
// import graph touches a changed file, failing closed on dynamic imports, parse errors,
// unresolved local/workspace specifiers, or workspace/root manifest changes.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { Option, Schema } from "effect";
import { parseSync } from "oxc-parser";

import {
  parseStrictFlags,
  readBooleanFlag,
  readStringFlag,
} from "./lib/cli.ts";
import { normalizeRepoPath } from "./lib/git.ts";
import { REPO_ROOT } from "./lib/repo.ts";
import { collectChangedFiles, resolveDefaultBaseRef } from "./verify.ts";

const PackageExportsSchema = Schema.Struct({
  exports: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  name: Schema.String,
});

interface WorkspaceExportEntry {
  readonly dir: string;
  readonly exportsMap: ReadonlyMap<string, string>;
  readonly name: string;
}

interface ParsedModuleInfo {
  readonly dynamicImport: boolean;
  readonly parseError: boolean;
  readonly specifiers: readonly string[];
}

interface ModelClosure {
  readonly files: ReadonlySet<string>;
  readonly model: string;
  readonly unresolved: boolean;
}

export interface TearSelection {
  readonly affectedModels: readonly string[];
  readonly allModels: readonly string[];
  readonly changedFiles: readonly string[];
  readonly fallbackReason: string | undefined;
}

const SCOPED_PACKAGES = ["server", "domain", "shared", "emails"] as const;

const GLOBAL_FALLBACK_FILES: ReadonlySet<string> = new Set([
  "bun.lock",
  "bunfig.toml",
  "package.json",
  "packages/domain/package.json",
  "packages/domain/tsconfig.json",
  "packages/emails/package.json",
  "packages/emails/tsconfig.json",
  "packages/server/package.json",
  "packages/server/tsconfig.json",
  "packages/shared/package.json",
  "packages/shared/tsconfig.json",
  "packages/utils/src/run-tear.ts",
  "tsconfig.base.json",
  "tsconfig.json",
]);

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts"] as const;

const decodeManifest = Schema.decodeUnknownOption(
  Schema.fromJsonString(PackageExportsSchema)
);

interface WorkspaceExportsLoad {
  readonly exportsByPkg: ReadonlyMap<string, WorkspaceExportEntry>;
  readonly failedManifest: string | undefined;
}

const loadWorkspaceExports = (rootDir: string): WorkspaceExportsLoad => {
  const result = new Map<string, WorkspaceExportEntry>();

  for (const pkg of SCOPED_PACKAGES) {
    const manifestPath = path.join(rootDir, "packages", pkg, "package.json");

    if (!existsSync(manifestPath)) {
      continue;
    }

    const parsed = decodeManifest(readFileSync(manifestPath, "utf-8"));

    if (Option.isNone(parsed)) {
      return {
        exportsByPkg: result,
        failedManifest: `packages/${pkg}/package.json`,
      };
    }

    const exportsMap = new Map<string, string>();

    for (const [key, target] of Object.entries(parsed.value.exports ?? {})) {
      exportsMap.set(key, target);
    }

    result.set(parsed.value.name, {
      dir: pkg,
      exportsMap,
      name: parsed.value.name,
    });
  }

  return { exportsByPkg: result, failedManifest: undefined };
};

const listTearModels = (rootDir: string): readonly string[] => {
  const testDir = path.join(rootDir, "packages", "server", "test");

  if (!existsSync(testDir)) {
    return [];
  }

  const models: string[] = [];

  for (const entry of readdirSync(testDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".tear.ts")) {
      models.push(`packages/server/test/${entry.name}`);
    }
  }

  return models.toSorted();
};

const collectExportRequests = (
  staticExports: ReturnType<typeof parseSync>["module"]["staticExports"],
  seen: Set<string>
): void => {
  for (const exp of staticExports) {
    for (const entry of exp.entries) {
      if (entry.moduleRequest !== null && !entry.isType) {
        seen.add(entry.moduleRequest.value);
      }
    }
  }
};

const parseModuleInfo = (filePath: string): ParsedModuleInfo => {
  const source = readFileSync(filePath, "utf-8");
  const parsed = parseSync(filePath, source);

  if (parsed.errors.length > 0) {
    return { dynamicImport: false, parseError: true, specifiers: [] };
  }

  const seen = new Set<string>();

  for (const imp of parsed.module.staticImports) {
    const hasRuntimeEntry = imp.entries.some((entry) => !entry.isType);

    if (hasRuntimeEntry || imp.entries.length === 0) {
      seen.add(imp.moduleRequest.value);
    }
  }

  collectExportRequests(parsed.module.staticExports, seen);

  return {
    dynamicImport: parsed.module.dynamicImports.length > 0,
    parseError: false,
    specifiers: [...seen].toSorted(),
  };
};

const resolveExistingCandidate = (
  candidateBase: string
): string | undefined => {
  if (
    statSync(candidateBase).isFile() &&
    SOURCE_EXTENSIONS.some((ext) => candidateBase.endsWith(ext))
  ) {
    return candidateBase;
  }

  for (const ext of SOURCE_EXTENSIONS) {
    const indexCandidate = path.join(candidateBase, `index${ext}`);

    if (existsSync(indexCandidate)) {
      return indexCandidate;
    }
  }

  return undefined;
};

const resolveJsAsTsCandidate = (candidateBase: string): string | undefined => {
  if (!candidateBase.endsWith(".js") && !candidateBase.endsWith(".mjs")) {
    return undefined;
  }

  const stripped = candidateBase.slice(0, candidateBase.lastIndexOf("."));

  for (const ext of SOURCE_EXTENSIONS) {
    const tsCandidate = `${stripped}${ext}`;

    if (existsSync(tsCandidate)) {
      return tsCandidate;
    }
  }

  return undefined;
};

const resolveCandidateFile = (candidateBase: string): string | undefined => {
  if (existsSync(candidateBase)) {
    const existing = resolveExistingCandidate(candidateBase);

    if (existing !== undefined) {
      return existing;
    }
  }

  const jsResolved = resolveJsAsTsCandidate(candidateBase);

  if (jsResolved !== undefined) {
    return jsResolved;
  }

  for (const ext of SOURCE_EXTENSIONS) {
    const withExt = `${candidateBase}${ext}`;

    if (existsSync(withExt)) {
      return withExt;
    }
  }

  return undefined;
};

type SpecifierResolution =
  | { readonly kind: "external" }
  | { readonly file: string; readonly kind: "resolved" }
  | { readonly kind: "unresolved" };

const EXTERNAL_SPECIFIER: SpecifierResolution = { kind: "external" };
const UNRESOLVED_SPECIFIER: SpecifierResolution = { kind: "unresolved" };

const expandWildcardTarget = (
  wildcardTarget: string,
  subpath: string
): string => {
  const starIndex = wildcardTarget.indexOf("*");

  if (starIndex === -1) {
    return wildcardTarget;
  }

  return `${wildcardTarget.slice(0, starIndex)}${subpath}${wildcardTarget.slice(starIndex + 1)}`;
};

const resolvePackageSubpath = (
  specifier: string,
  rootDir: string,
  pkgName: string,
  info: WorkspaceExportEntry
): SpecifierResolution => {
  const subpath = specifier.slice(`${pkgName}/`.length);
  const exactTarget = info.exportsMap.get(`./${subpath}`);

  if (exactTarget !== undefined) {
    const candidate = resolveCandidateFile(
      path.resolve(rootDir, "packages", info.dir, exactTarget)
    );

    return candidate === undefined
      ? UNRESOLVED_SPECIFIER
      : { file: candidate, kind: "resolved" };
  }

  const wildcardTarget = info.exportsMap.get("./*");

  if (wildcardTarget === undefined) {
    return UNRESOLVED_SPECIFIER;
  }

  const expanded = expandWildcardTarget(wildcardTarget, subpath);

  const candidate = resolveCandidateFile(
    path.resolve(rootDir, "packages", info.dir, expanded)
  );

  return candidate === undefined
    ? UNRESOLVED_SPECIFIER
    : { file: candidate, kind: "resolved" };
};

const resolveWorkspaceSpecifier = (
  specifier: string,
  rootDir: string,
  workspaceExports: ReadonlyMap<string, WorkspaceExportEntry>
): SpecifierResolution => {
  for (const [pkgName, info] of workspaceExports) {
    if (specifier === pkgName) {
      const target = info.exportsMap.get(".");

      if (target === undefined) {
        return UNRESOLVED_SPECIFIER;
      }

      const candidate = resolveCandidateFile(
        path.resolve(rootDir, "packages", info.dir, target)
      );

      return candidate === undefined
        ? UNRESOLVED_SPECIFIER
        : { file: candidate, kind: "resolved" };
    }

    if (specifier.startsWith(`${pkgName}/`)) {
      return resolvePackageSubpath(specifier, rootDir, pkgName, info);
    }
  }

  return UNRESOLVED_SPECIFIER;
};

const resolveSpecifier = (
  fromFile: string,
  specifier: string,
  rootDir: string,
  workspaceExports: ReadonlyMap<string, WorkspaceExportEntry>
): SpecifierResolution => {
  if (specifier.startsWith(".")) {
    const candidate = resolveCandidateFile(
      path.resolve(path.dirname(fromFile), specifier)
    );

    return candidate === undefined
      ? UNRESOLVED_SPECIFIER
      : { file: candidate, kind: "resolved" };
  }

  if (specifier.startsWith("@peal/") || specifier.startsWith("@peal-social/")) {
    return resolveWorkspaceSpecifier(specifier, rootDir, workspaceExports);
  }

  return EXTERNAL_SPECIFIER;
};

const enqueueDependencies = (
  absolute: string,
  specifiers: readonly string[],
  rootDir: string,
  workspaceExports: ReadonlyMap<string, WorkspaceExportEntry>,
  visited: Set<string>,
  queue: string[]
): boolean => {
  let unresolved = false;

  for (const specifier of specifiers) {
    const resolved = resolveSpecifier(
      absolute,
      specifier,
      rootDir,
      workspaceExports
    );

    if (resolved.kind === "external") {
      continue;
    }

    if (resolved.kind === "unresolved") {
      unresolved = true;
      continue;
    }

    const rel = normalizeRepoPath(path.relative(rootDir, resolved.file));

    if (!visited.has(rel)) {
      visited.add(rel);
      queue.push(rel);
    }
  }

  return unresolved;
};

const readCachedModuleInfo = (
  current: string,
  absolute: string,
  moduleCache: Map<string, ParsedModuleInfo>
): ParsedModuleInfo => {
  const existing = moduleCache.get(current);

  if (existing !== undefined) {
    return existing;
  }

  const parsed = parseModuleInfo(absolute);
  moduleCache.set(current, parsed);

  return parsed;
};

const buildModelClosure = (
  rootDir: string,
  model: string,
  workspaceExports: ReadonlyMap<string, WorkspaceExportEntry>,
  moduleCache: Map<string, ParsedModuleInfo>
): ModelClosure => {
  const visited = new Set<string>([model]);
  const queue: string[] = [model];
  let unresolved = false;

  while (queue.length > 0) {
    const current = queue.shift();

    if (current === undefined) {
      break;
    }

    const absolute = path.join(rootDir, current);

    if (!existsSync(absolute)) {
      unresolved = true;
      continue;
    }

    const info = readCachedModuleInfo(current, absolute, moduleCache);

    if (info.parseError || info.dynamicImport) {
      unresolved = true;
    }

    if (
      enqueueDependencies(
        absolute,
        info.specifiers,
        rootDir,
        workspaceExports,
        visited,
        queue
      )
    ) {
      unresolved = true;
    }
  }

  return { files: visited, model, unresolved };
};

const isScopedPackageFile = (file: string): boolean =>
  SCOPED_PACKAGES.some((pkg) => file.startsWith(`packages/${pkg}/`));

const isNonSourceScopedFile = (file: string): boolean => {
  for (const pkg of SCOPED_PACKAGES) {
    const prefix = `packages/${pkg}/`;

    if (
      file.startsWith(prefix) &&
      !file.startsWith(`${prefix}src/`) &&
      !file.startsWith(`${prefix}test/`)
    ) {
      return true;
    }
  }

  return false;
};

const findFallbackReason = (
  changedFiles: readonly string[],
  forceAll: boolean
): string | undefined => {
  if (forceAll) {
    return "forced full Tear run (--all)";
  }

  for (const file of changedFiles) {
    if (GLOBAL_FALLBACK_FILES.has(file)) {
      return `global or package config changed (${file})`;
    }

    if (isNonSourceScopedFile(file)) {
      return `non-source scoped package file changed (${file})`;
    }
  }

  return undefined;
};

const normalizeChangedFiles = (
  rawFiles: readonly string[]
): ReadonlySet<string> => {
  const changedSet = new Set<string>();

  for (const rawFile of rawFiles) {
    const normalized = normalizeRepoPath(rawFile);

    if (normalized.length > 0) {
      changedSet.add(normalized);
    }
  }

  return changedSet;
};

const collectAffectedModels = (
  rootDir: string,
  allModels: readonly string[],
  changedFiles: readonly string[],
  changedSet: ReadonlySet<string>,
  workspaceExports: ReadonlyMap<string, WorkspaceExportEntry>
): readonly string[] => {
  const moduleCache = new Map<string, ParsedModuleInfo>();
  const affected: string[] = [];

  for (const model of allModels) {
    if (changedSet.has(model)) {
      affected.push(model);
      continue;
    }

    const closure = buildModelClosure(
      rootDir,
      model,
      workspaceExports,
      moduleCache
    );

    if (
      closure.unresolved ||
      changedFiles.some((file) => closure.files.has(file))
    ) {
      affected.push(model);
    }
  }

  return affected;
};

/**
 * Selects the exact `packages/server/test/*.tear.ts` models affected by changed files
 * via static runtime import-closure traversal, failing closed when unsure.
 */
export const selectTearModels = (options: {
  readonly baseRef?: string;
  readonly files?: readonly string[];
  readonly forceAll?: boolean;
  readonly rootDir?: string;
}): TearSelection => {
  const rootDir = options.rootDir ?? REPO_ROOT;
  const allModels = listTearModels(rootDir);

  const rawFiles =
    options.files ??
    collectChangedFiles(
      rootDir,
      options.baseRef ?? resolveDefaultBaseRef(rootDir)
    );

  const changedSet = normalizeChangedFiles(rawFiles);
  const changedFiles = [...changedSet].toSorted();

  const fallbackReason = findFallbackReason(
    changedFiles,
    options.forceAll === true
  );

  if (fallbackReason !== undefined) {
    return {
      affectedModels: allModels,
      allModels,
      changedFiles,
      fallbackReason,
    };
  }

  const hasScopedChange = changedFiles.some((file) =>
    isScopedPackageFile(file)
  );

  if (!hasScopedChange) {
    return {
      affectedModels: [],
      allModels,
      changedFiles,
      fallbackReason: undefined,
    };
  }

  const loadedExports = loadWorkspaceExports(rootDir);

  if (loadedExports.failedManifest !== undefined) {
    return {
      affectedModels: allModels,
      allModels,
      changedFiles,
      fallbackReason: `unparsed workspace manifest exports (${loadedExports.failedManifest})`,
    };
  }

  return {
    affectedModels: collectAffectedModels(
      rootDir,
      allModels,
      changedFiles,
      changedSet,
      loadedExports.exportsByPkg
    ),
    allModels,
    changedFiles,
    fallbackReason: undefined,
  };
};

interface ParsedTearCli {
  readonly baseRef?: string;
  readonly dryRun: boolean;
  readonly files?: readonly string[];
  readonly forceAll: boolean;
  readonly jsonOutput: boolean;
  readonly runs: string;
}

interface MutableTearCli {
  baseRef?: string;
  dryRun: boolean;
  files?: readonly string[];
  forceAll: boolean;
  jsonOutput: boolean;
  runs: string;
}

interface MutableSelectTearOptions {
  baseRef?: string;
  files?: readonly string[];
  forceAll: boolean;
  rootDir: string;
}

const parseTearCli = (argv: readonly string[]): ParsedTearCli => {
  const flags = parseStrictFlags(argv, {
    all: { default: false, type: "boolean" },
    base: { type: "string" },
    "dry-run": { default: false, type: "boolean" },
    files: { type: "string" },
    json: { default: false, type: "boolean" },
    runs: { default: "200", type: "string" },
  });

  const baseRef = readStringFlag(flags, "base");
  const filesArg = readStringFlag(flags, "files");
  const runs = readStringFlag(flags, "runs") ?? "200";

  if (!/^[1-9]\d*$/u.test(runs)) {
    throw new Error(`Invalid --runs value: ${runs}`);
  }

  const result: MutableTearCli = {
    dryRun: readBooleanFlag(flags, "dry-run"),
    forceAll: readBooleanFlag(flags, "all"),
    jsonOutput: readBooleanFlag(flags, "json"),
    runs,
  };

  if (baseRef !== undefined) {
    result.baseRef = baseRef;
  }

  if (filesArg !== undefined) {
    result.files = filesArg
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }

  return result;
};

const printDryRun = (selection: TearSelection): void => {
  const reasonText =
    selection.fallbackReason === undefined
      ? ""
      : ` (${selection.fallbackReason})`;

  process.stdout.write(
    `[tear] selected ${String(selection.affectedModels.length)}/${String(selection.allModels.length)} model(s)${reasonText}\n`
  );

  for (const model of selection.affectedModels) {
    process.stdout.write(`  - ${model}\n`);
  }
};

const runSelectedModels = (selection: TearSelection, runs: string): number => {
  const tearBin = path.join(REPO_ROOT, "node_modules", ".bin", "tear");
  const testDir = path.join(REPO_ROOT, "packages", "server", "test");
  const runAll = selection.affectedModels.length === selection.allModels.length;

  const modelArgs = runAll
    ? []
    : selection.affectedModels.map((model) => path.basename(model));

  process.stdout.write(
    `[tear] running ${String(selection.affectedModels.length)}/${String(selection.allModels.length)} model(s) (--runs ${runs})\n`
  );

  const proc = Bun.spawnSync(
    [
      tearBin,
      "test",
      ...modelArgs,
      "--runs",
      runs,
      "--fixed",
      "--schedule",
      "random",
    ],
    {
      cwd: testDir,
      stderr: "inherit",
      stdout: "inherit",
    }
  );

  return proc.exitCode ?? 1;
};

const main = (): void => {
  const parsed = parseTearCli(process.argv.slice(2));

  const options: MutableSelectTearOptions = {
    forceAll: parsed.forceAll,
    rootDir: REPO_ROOT,
  };

  if (parsed.baseRef !== undefined) {
    options.baseRef = parsed.baseRef;
  }

  if (parsed.files !== undefined) {
    options.files = parsed.files;
  }

  const selection = selectTearModels(options);

  if (parsed.jsonOutput) {
    process.stdout.write(`${JSON.stringify(selection, null, 2)}\n`);

    return;
  }

  if (parsed.dryRun) {
    printDryRun(selection);

    return;
  }

  if (selection.affectedModels.length === 0) {
    process.stdout.write(
      `[tear] 0 affected models for ${String(selection.changedFiles.length)} changed file(s) — skipped\n`
    );

    return;
  }

  const exitCode = runSelectedModels(selection, parsed.runs);

  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
};

if (import.meta.main) {
  main();
}

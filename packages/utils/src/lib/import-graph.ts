// Static TypeScript import-graph helper backed by `oxc-parser`'s Rust module record.
// Shared by diff-scoped mutation test targeting and fast dependency-closure runners.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { parseSync } from "oxc-parser";

import { normalizeRepoPath } from "./git.ts";

interface ModuleSpecifierInfo {
  readonly hasDynamicImport: boolean;
  readonly specifiers: readonly string[];
}

export interface ImportGraph {
  readonly fileSizes: ReadonlyMap<string, number>;
  readonly importersByFile: ReadonlyMap<string, readonly string[]>;
  readonly importsByFile: ReadonlyMap<string, readonly string[]>;
  readonly testFiles: readonly string[];
  readonly unresolvedFiles: ReadonlySet<string>;
}

interface RankedTestFile {
  readonly file: string;
  readonly hops: number;
  readonly size: number;
}

interface DependentTestResult {
  readonly exactTests: readonly RankedTestFile[];
  readonly unresolved: boolean;
}

interface ClosureResult {
  readonly files: readonly string[];
  readonly unresolved: boolean;
}

const SKIP_DIRS: ReadonlySet<string> = new Set([
  ".astro",
  ".cache",
  ".git",
  ".local",
  ".trail",
  ".vite",
  ".vp",
  "dist",
  "node_modules",
  "out",
]);

const WORKSPACE_PREFIXES: ReadonlyMap<string, string> = new Map([
  ["@peal/app", "app"],
  ["@peal/domain", "domain"],
  ["@peal/e2e", "e2e"],
  ["@peal/emails", "emails"],
  ["@peal/sdk", "sdk"],
  ["@peal/server", "server"],
  ["@peal/shared", "shared"],
  ["@peal/site", "site"],
  ["@peal/stacks", "stacks"],
  ["@peal/ui", "ui"],
  ["@peal/utils", "utils"],
  ["@peal-social/cli", "cli"],
]);

const candidateExtensions = [".ts", ".tsx", ".mts", ".cts"] as const;

const isSourceFile = (name: string): boolean =>
  candidateExtensions.some((ext) => name.endsWith(ext)) &&
  !name.endsWith(".d.ts");

const collectFilesRecursive = (dir: string, out: string[]): void => {
  if (!existsSync(dir)) {
    return;
  }

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }

    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      collectFilesRecursive(fullPath, out);
    } else if (entry.isFile() && isSourceFile(entry.name)) {
      out.push(fullPath);
    }
  }
};

const collectExportSpecifiers = (
  staticExports: ReturnType<typeof parseSync>["module"]["staticExports"],
  includeTypeOnly: boolean,
  seen: Set<string>
): void => {
  for (const exp of staticExports) {
    for (const entry of exp.entries) {
      if (entry.moduleRequest !== null && (includeTypeOnly || !entry.isType)) {
        seen.add(entry.moduleRequest.value);
      }
    }
  }
};

/**
 * Extracts static import/export module specifiers from TypeScript source using
 * `oxc-parser`'s `module` record. Dynamic imports and parse errors set `hasDynamicImport`
 * so callers can fail closed when static analysis cannot prove completeness.
 */
export const extractModuleSpecifiers = (
  filePath: string,
  source: string,
  includeTypeOnly = false
): ModuleSpecifierInfo => {
  const parsed = parseSync(filePath, source);

  if (parsed.errors.length > 0) {
    return { hasDynamicImport: true, specifiers: [] };
  }

  const seen = new Set<string>();

  for (const imp of parsed.module.staticImports) {
    const isRuntime =
      imp.entries.length === 0 || imp.entries.some((entry) => !entry.isType);

    if (includeTypeOnly || isRuntime) {
      seen.add(imp.moduleRequest.value);
    }
  }

  collectExportSpecifiers(parsed.module.staticExports, includeTypeOnly, seen);

  return {
    hasDynamicImport: parsed.module.dynamicImports.length > 0,
    specifiers: [...seen],
  };
};

const tryResolveFile = (
  rootDir: string,
  absoluteBase: string
): string | undefined => {
  const candidates: string[] = [absoluteBase];

  if (absoluteBase.endsWith(".js") || absoluteBase.endsWith(".mjs")) {
    candidates.push(absoluteBase.replace(/\.(?:m)?js$/u, ".ts"));
  }

  for (const ext of candidateExtensions) {
    candidates.push(`${absoluteBase}${ext}`);
  }

  for (const ext of candidateExtensions) {
    candidates.push(path.join(absoluteBase, `index${ext}`));
  }

  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return normalizeRepoPath(path.relative(rootDir, candidate));
    }
  }

  return undefined;
};

const resolveWorkspaceSpecifier = (
  rootDir: string,
  specifier: string
): string | undefined => {
  for (const [pkgName, pkgDir] of WORKSPACE_PREFIXES) {
    if (specifier === pkgName) {
      return tryResolveFile(
        rootDir,
        path.join(rootDir, "packages", pkgDir, "src", "index.ts")
      );
    }

    const prefix = `${pkgName}/`;

    if (specifier.startsWith(prefix)) {
      const subpath = specifier.slice(prefix.length);

      return tryResolveFile(
        rootDir,
        path.join(rootDir, "packages", pkgDir, "src", subpath)
      );
    }
  }

  return undefined;
};

/** Resolves relative and workspace `@peal/*` module specifiers to repo-relative paths. */
const resolveModuleSpecifier = (
  rootDir: string,
  fromRepoPath: string,
  specifier: string
): string | undefined => {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const fromDir = path.dirname(path.join(rootDir, fromRepoPath));

    return tryResolveFile(rootDir, path.resolve(fromDir, specifier));
  }

  if (specifier.startsWith("@peal/") || specifier.startsWith("@peal-social/")) {
    return resolveWorkspaceSpecifier(rootDir, specifier);
  }

  return undefined;
};

const isInternalSpecifier = (specifier: string): boolean =>
  specifier.startsWith("./") ||
  specifier.startsWith("../") ||
  specifier.startsWith("@peal/") ||
  specifier.startsWith("@peal-social/");

const indexFileImports = (input: {
  readonly absolutePath: string;
  readonly importersByFile: Map<string, string[]>;
  readonly importsByFile: Map<string, string[]>;
  readonly includeTypeOnly: boolean;
  readonly repoPath: string;
  readonly rootDir: string;
  readonly unresolvedFiles: Set<string>;
}): void => {
  const source = readFileSync(input.absolutePath, "utf-8");

  const { hasDynamicImport, specifiers } = extractModuleSpecifiers(
    input.absolutePath,
    source,
    input.includeTypeOnly
  );

  if (hasDynamicImport) {
    input.unresolvedFiles.add(input.repoPath);
  }

  const resolvedDeps: string[] = [];

  for (const specifier of specifiers) {
    if (!isInternalSpecifier(specifier)) {
      continue;
    }

    const target = resolveModuleSpecifier(
      input.rootDir,
      input.repoPath,
      specifier
    );

    if (target === undefined) {
      input.unresolvedFiles.add(input.repoPath);
      continue;
    }

    resolvedDeps.push(target);
    const existingImporters = input.importersByFile.get(target) ?? [];
    existingImporters.push(input.repoPath);
    input.importersByFile.set(target, existingImporters);
  }

  input.importsByFile.set(input.repoPath, resolvedDeps);
};

/**
 * Builds a static import graph for `packages/<packageDir>/{src,test}` and optional
 * sibling packages (for cross-package dependency tracing).
 */
export const buildPackageImportGraph = (
  rootDir: string,
  packageDir: string,
  options?: {
    readonly includeCrossPackageDirs?: readonly string[];
    readonly includeTypeOnly?: boolean;
  }
): ImportGraph => {
  const absoluteFiles: string[] = [];
  const pkgRoot = path.join(rootDir, "packages", packageDir);
  collectFilesRecursive(path.join(pkgRoot, "src"), absoluteFiles);
  collectFilesRecursive(path.join(pkgRoot, "test"), absoluteFiles);

  for (const extraDir of options?.includeCrossPackageDirs ?? []) {
    collectFilesRecursive(
      path.join(rootDir, "packages", extraDir, "src"),
      absoluteFiles
    );
  }

  const fileSizes = new Map<string, number>();
  const importsByFile = new Map<string, string[]>();
  const importersByFile = new Map<string, string[]>();
  const unresolvedFiles = new Set<string>();
  const testFiles: string[] = [];
  const testDirPrefix = `packages/${packageDir}/test/`;
  const includeTypeOnly = options?.includeTypeOnly ?? false;

  for (const absolutePath of absoluteFiles) {
    const repoPath = normalizeRepoPath(path.relative(rootDir, absolutePath));
    fileSizes.set(repoPath, statSync(absolutePath).size);

    if (repoPath.startsWith(testDirPrefix) && repoPath.endsWith(".test.ts")) {
      testFiles.push(repoPath);
    }

    indexFileImports({
      absolutePath,
      importersByFile,
      importsByFile,
      includeTypeOnly,
      repoPath,
      rootDir,
      unresolvedFiles,
    });
  }

  return {
    fileSizes,
    importersByFile,
    importsByFile,
    testFiles: testFiles.toSorted(),
    unresolvedFiles,
  };
};

const compareByHopsAndSize = (a: RankedTestFile, b: RankedTestFile): number => {
  if (a.hops !== b.hops) {
    return a.hops - b.hops;
  }

  if (a.size !== b.size) {
    return a.size - b.size;
  }

  return a.file.localeCompare(b.file);
};

const expandReverseQueue = (
  graph: ImportGraph,
  distances: Map<string, number>,
  queue: string[]
): boolean => {
  let unresolved = false;

  while (queue.length > 0) {
    const current = queue.shift();

    if (current === undefined) {
      break;
    }

    if (graph.unresolvedFiles.has(current)) {
      unresolved = true;
    }

    const hop = (distances.get(current) ?? 0) + 1;

    for (const importer of graph.importersByFile.get(current) ?? []) {
      if (!distances.has(importer)) {
        distances.set(importer, hop);
        queue.push(importer);
      }
    }
  }

  return unresolved;
};

/**
 * Finds all test files that transitively import any file in `targetFiles`,
 * ordered by shortest hop count then file size so `--bail=1` fails fastest.
 */
export const findDependentTests = (
  graph: ImportGraph,
  targetFiles: readonly string[]
): DependentTestResult => {
  const distances = new Map<string, number>();
  const queue: string[] = [];

  for (const rawTarget of targetFiles) {
    const target = normalizeRepoPath(rawTarget);

    if (!distances.has(target)) {
      distances.set(target, 0);
      queue.push(target);
    }
  }

  const unresolved = expandReverseQueue(graph, distances, queue);
  const testFileSet = new Set(graph.testFiles);
  const exactTests: RankedTestFile[] = [];

  for (const [file, hops] of distances) {
    if (testFileSet.has(file)) {
      exactTests.push({
        file,
        hops,
        size: graph.fileSizes.get(file) ?? 0,
      });
    }
  }

  exactTests.sort(compareByHopsAndSize);

  return { exactTests, unresolved };
};

/** Computes the forward transitive import closure starting from `entryFiles`. */
export const computeImportClosure = (
  graph: ImportGraph,
  entryFiles: readonly string[]
): ClosureResult => {
  const visited = new Set<string>();
  const queue: string[] = [];
  let unresolved = false;

  for (const rawEntry of entryFiles) {
    const entry = normalizeRepoPath(rawEntry);

    if (!visited.has(entry)) {
      visited.add(entry);
      queue.push(entry);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();

    if (current === undefined) {
      break;
    }

    if (graph.unresolvedFiles.has(current)) {
      unresolved = true;
    }

    for (const dep of graph.importsByFile.get(current) ?? []) {
      if (!visited.has(dep)) {
        visited.add(dep);
        queue.push(dep);
      }
    }
  }

  return {
    files: [...visited].toSorted(),
    unresolved,
  };
};

// AST-based, diff-scoped mutation testing gate powered by `oxc-parser` and `bun test`.
// Mutates only changed lines in high-risk Peal source files (authorization, aggregates, policies,
// auth, DomainSync, HTTP security middleware, outbound SSRF, workers, shared guardrails),
// runs 2-phase fast-kill package tests, never writes to the working tree, and gates on kill rate.
// A mutant whose tests run out of time is undecided: it says nothing about the tests, so it counts
// neither as killed nor as survived. When no mutant was decided, the gate fails.
//
// CI spreads the mutants over several machines: `--plan` prints one shard per few mutants, each
// machine runs `--shard <i>/<n> --report <file>`, and `--summarize <dir>` scores all of them at once.
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { Glob } from "bun";
import * as Schema from "effect/Schema";
import { parseSync, Visitor } from "oxc-parser";

import { runBounded } from "./lib/async.ts";
import {
  parseStrictFlags,
  readBooleanFlag,
  readStringFlag,
} from "./lib/cli.ts";
import { normalizeRepoPath, runGit } from "./lib/git.ts";
import { REPO_ROOT } from "./lib/repo.ts";
import { resolveDefaultBaseRef } from "./verify.ts";

export type MutantOperator =
  | "binary-equality"
  | "binary-relational"
  | "if-test-false"
  | "if-test-true"
  | "logical-nullish"
  | "logical-operator"
  | "return-boolean"
  | "unary-negation";

export interface GeneratedMutant {
  readonly afterSnippet: string;
  readonly beforeSnippet: string;
  readonly end: number;
  readonly file: string;
  readonly id: string;
  readonly line: number;
  readonly operator: MutantOperator;
  readonly replacement: string;
  readonly start: number;
}

export type MutantStatus = "killed" | "survived" | "undecided";

export interface MutantOutcome {
  readonly durationMs: number;
  readonly mutant: GeneratedMutant;
  readonly phase: 1 | 2;
  readonly status: MutantStatus;
}

export interface MutationSummary {
  readonly killed: number;
  readonly minScore: number;
  readonly outcomes: readonly MutantOutcome[];
  readonly passed: boolean;
  readonly score: number;
  readonly survived: number;
  readonly total: number;
  readonly undecided: number;
}

export const HIGH_RISK_PATTERNS: readonly string[] = [
  "packages/domain/src/**/Authorization*.ts",
  "packages/domain/src/**/*.aggregate.ts",
  "packages/domain/src/**/*.policy.ts",
  "packages/server/src/auth/**/*.ts",
  "packages/server/src/http/DomainSync.ts",
  "packages/server/src/http/PealHttpServer.ts",
  "packages/server/src/outbound/**/*.ts",
  "packages/server/src/workers/**/*.ts",
  "packages/shared/src/Ads.ts",
  "packages/shared/src/Platforms.ts",
  "packages/shared/src/PostText.ts",
  "packages/shared/src/Pricing.ts",
  "packages/shared/src/Roles.ts",
];

const EXCLUDED_FILE_PATTERNS: readonly string[] = [
  "**/*.d.ts",
  "**/*.prove.test.ts",
  "**/*.system.ts",
  "**/*.tear.ts",
  "**/*.test.ts",
];

const PACKAGES_WITH_PRELOAD: ReadonlySet<string> = new Set([
  "app",
  "cli",
  "domain",
  "e2e",
  "server",
  "stacks",
  "ui",
]);

/** Long enough for the slowest package suite. It runs once, and a failing suite ends sooner. */
const BASELINE_TIMEOUT_MS = 300_000;

/**
 * How long a mutant's tests get, as a multiple of what they take without a mutant. Several mutants
 * share the machine, so each runs slower than it would alone.
 */
const BASELINE_TIMEOUT_FACTOR = 2.5;

/** A quick suite still needs time to start on a busy machine. */
const MIN_TIMEOUT_MS = 25_000;

/** As many as run at once on one CI machine, so a shard takes about as long as its slowest mutant. */
const MUTANTS_PER_SHARD = 4;
const MAX_SHARDS = 10;

const highRiskGlobs = HIGH_RISK_PATTERNS.map((pattern) => new Glob(pattern));

const excludedGlobs = EXCLUDED_FILE_PATTERNS.map(
  (pattern) => new Glob(pattern)
);

const nonUnitTestGlobs = [
  "**/*.browser.ts",
  "**/*.d.ts",
  "**/*.prove.test.ts",
  "**/*.system.ts",
  "**/*.tear.ts",
].map((pattern) => new Glob(pattern));

export const isEligibleMutationFile = (
  filePath: string,
  allFiles: boolean
): boolean => {
  const normalized = normalizeRepoPath(filePath);

  if (!normalized.endsWith(".ts")) {
    return false;
  }

  if (excludedGlobs.some((glob) => glob.match(normalized))) {
    return false;
  }

  if (allFiles) {
    return /^packages\/[^/]+\/src\//u.test(normalized);
  }

  return highRiskGlobs.some((glob) => glob.match(normalized));
};

const parseHunkRange = (
  line: string
): { readonly count: number; readonly start: number } | undefined => {
  const match = /\+(?<start>\d+)(?:,(?<count>\d+))?/u.exec(line);
  const startRaw = match?.groups?.["start"];

  if (startRaw === undefined) {
    return undefined;
  }

  const countRaw = match?.groups?.["count"];
  const count = countRaw === undefined ? 1 : Math.trunc(Number(countRaw));

  if (count <= 0) {
    return undefined;
  }

  return { count, start: Math.trunc(Number(startRaw)) };
};

const addLineRange = (
  map: Map<string, Set<number>>,
  file: string,
  start: number,
  count: number
): void => {
  let lines = map.get(file);

  if (lines === undefined) {
    lines = new Set<number>();
    map.set(file, lines);
  }

  for (let offset = 0; offset < count; offset += 1) {
    lines.add(start + offset);
  }
};

/**
 * Parses `git diff --unified=0` output into a map of repo-relative file path -> set of
 * added/modified 1-indexed line numbers in the post-image.
 */
export const parseUnifiedDiffLines = (
  diffText: string
): ReadonlyMap<string, ReadonlySet<number>> => {
  const map = new Map<string, Set<number>>();
  let currentFile: string | undefined;

  for (const line of diffText.split("\n")) {
    if (line.startsWith("+++ b/")) {
      currentFile = normalizeRepoPath(line.slice("+++ b/".length));
      continue;
    }

    if (line.startsWith("+++ /dev/null")) {
      currentFile = undefined;
      continue;
    }

    if (currentFile === undefined || !line.startsWith("@@ ")) {
      continue;
    }

    const range = parseHunkRange(line);

    if (range !== undefined) {
      addLineRange(map, currentFile, range.start, range.count);
    }
  }

  return map;
};

const addUntrackedFileLines = (
  rootDir: string,
  merged: Map<string, Set<number>>
): void => {
  const untracked = runGit(rootDir, [
    "ls-files",
    "--others",
    "--exclude-standard",
  ]);

  if (untracked.exitCode !== 0) {
    return;
  }

  for (const rawFile of untracked.stdout.split("\n")) {
    const file = normalizeRepoPath(rawFile);

    if (file.length === 0) {
      continue;
    }

    const fullPath = path.join(rootDir, file);

    if (!existsSync(fullPath) || !lstatSync(fullPath).isFile()) {
      continue;
    }

    const lineCount = readFileSync(fullPath, "utf-8").split("\n").length;
    addLineRange(merged, file, 1, lineCount);
  }
};

const resolveMergeBase = (rootDir: string, baseRef: string): string => {
  if (baseRef === "HEAD") {
    return "HEAD";
  }

  const mergeBase = runGit(rootDir, ["merge-base", baseRef, "HEAD"]);

  return mergeBase.exitCode === 0 && mergeBase.stdout.trim().length > 0
    ? mergeBase.stdout.trim()
    : baseRef;
};

export const collectChangedLinesByFile = (
  rootDir: string,
  baseRef: string
): ReadonlyMap<string, ReadonlySet<number>> => {
  const diffBase = resolveMergeBase(rootDir, baseRef);
  const diffResult = runGit(rootDir, ["diff", "--unified=0", diffBase]);
  const merged = new Map<string, Set<number>>();

  if (diffResult.exitCode === 0) {
    for (const [file, lines] of parseUnifiedDiffLines(diffResult.stdout)) {
      merged.set(file, new Set(lines));
    }
  }

  addUntrackedFileLines(rootDir, merged);

  return merged;
};

const computeLineStarts = (source: string): readonly number[] => {
  const starts: number[] = [0];

  for (let idx = 0; idx < source.length; idx += 1) {
    if (source.codePointAt(idx) === 10) {
      starts.push(idx + 1);
    }
  }

  return starts;
};

const offsetToLine = (
  lineStarts: readonly number[],
  offset: number
): number => {
  let lo = 0;
  let hi = lineStarts.length - 1;

  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const start = lineStarts[mid] ?? 0;

    if (start <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return Math.max(1, hi + 1);
};

const isDiagnosticOnlyBranch = (branchSource: string): boolean => {
  const stripped = branchSource
    .replaceAll(/[{}();,\s]/gu, "")
    .replaceAll("yield*", "")
    .replaceAll("return", "");

  return (
    stripped.startsWith("Effect.log") ||
    stripped.startsWith("console.") ||
    stripped.startsWith("Metric.")
  );
};

const BINARY_MUTATION_MAP: ReadonlyMap<
  string,
  { readonly operator: MutantOperator; readonly replacement: string }
> = new Map([
  ["===", { operator: "binary-equality", replacement: "!==" }],
  ["!==", { operator: "binary-equality", replacement: "===" }],
  ["<", { operator: "binary-relational", replacement: "<=" }],
  ["<=", { operator: "binary-relational", replacement: "<" }],
  [">", { operator: "binary-relational", replacement: ">=" }],
  [">=", { operator: "binary-relational", replacement: ">" }],
]);

const LOGICAL_MUTATION_MAP: ReadonlyMap<string, string> = new Map([
  ["&&", "||"],
  ["||", "&&"],
]);

const compactSnippet = (text: string): string => {
  const compact = text.replaceAll(/\s+/gu, " ").trim();

  return compact.length > 72 ? `${compact.slice(0, 69)}...` : compact;
};

/**
 * Generates high-signal AST mutants for a TypeScript file, optionally restricted to
 * 1-indexed `changedLines`.
 */
export const generateMutantsForFile = (
  file: string,
  source: string,
  changedLines?: ReadonlySet<number>
): readonly GeneratedMutant[] => {
  const parsed = parseSync(file, source);

  if (parsed.errors.length > 0) {
    return [];
  }

  const lineStarts = computeLineStarts(source);
  const mutants: GeneratedMutant[] = [];
  const seen = new Set<string>();

  const diagnosticSpans: { readonly end: number; readonly start: number }[] =
    [];

  new Visitor({
    CallExpression(node) {
      const calleeText = source
        .slice(node.callee.start, node.callee.end)
        .trim();

      if (
        calleeText.startsWith("Effect.log") ||
        calleeText.startsWith("console.") ||
        calleeText.startsWith("Metric.")
      ) {
        diagnosticSpans.push({ end: node.end, start: node.start });
      }
    },
  }).visit(parsed.program);

  const isInsideDiagnosticCall = (start: number, end: number): boolean =>
    diagnosticSpans.some((span) => start >= span.start && end <= span.end);

  const shouldIncludeOffset = (start: number, end: number): boolean => {
    if (isInsideDiagnosticCall(start, end)) {
      return false;
    }

    if (changedLines === undefined) {
      return true;
    }

    const startLine = offsetToLine(lineStarts, start);
    const endLine = offsetToLine(lineStarts, Math.max(start, end - 1));

    for (let line = startLine; line <= endLine; line += 1) {
      if (changedLines.has(line)) {
        return true;
      }
    }

    return false;
  };

  const pushMutant = (input: {
    readonly afterSnippet: string;
    readonly beforeSnippet: string;
    readonly end: number;
    readonly operator: MutantOperator;
    readonly replacement: string;
    readonly start: number;
  }): void => {
    if (!shouldIncludeOffset(input.start, input.end)) {
      return;
    }

    const dedupeKey = `${String(input.start)}:${String(input.end)}:${input.replacement}`;

    if (seen.has(dedupeKey)) {
      return;
    }

    seen.add(dedupeKey);

    const line = offsetToLine(lineStarts, input.start);

    mutants.push({
      afterSnippet: compactSnippet(input.afterSnippet),
      beforeSnippet: compactSnippet(input.beforeSnippet),
      end: input.end,
      file,
      id: `${file}:${String(line)}:${input.operator}:${String(input.start)}`,
      line,
      operator: input.operator,
      replacement: input.replacement,
      start: input.start,
    });
  };

  const pushInfixOperatorMutant = (
    node: {
      readonly end: number;
      readonly left: { readonly end: number };
      readonly operator: string;
      readonly right: { readonly start: number };
      readonly start: number;
    },
    replacement: string,
    operator: MutantOperator
  ): void => {
    const gap = source.slice(node.left.end, node.right.start);
    const opIndex = gap.indexOf(node.operator);

    if (opIndex === -1) {
      return;
    }

    const start = node.left.end + opIndex;
    const end = start + node.operator.length;
    const fullBefore = source.slice(node.start, node.end);

    const fullAfter = `${source.slice(node.start, start)}${replacement}${source.slice(end, node.end)}`;

    pushMutant({
      afterSnippet: fullAfter,
      beforeSnippet: fullBefore,
      end,
      operator,
      replacement,
      start,
    });
  };

  const visitor = new Visitor({
    BinaryExpression(node) {
      const mapping = BINARY_MUTATION_MAP.get(node.operator);

      if (mapping !== undefined) {
        pushInfixOperatorMutant(node, mapping.replacement, mapping.operator);
      }
    },
    IfStatement(node) {
      const branchSource = source.slice(
        node.consequent.start,
        node.consequent.end
      );

      if (isDiagnosticOnlyBranch(branchSource)) {
        return;
      }

      const testText = source.slice(node.test.start, node.test.end);

      if (testText !== "false") {
        pushMutant({
          afterSnippet: "if (false)",
          beforeSnippet: `if (${testText})`,
          end: node.test.end,
          operator: "if-test-false",
          replacement: "false",
          start: node.test.start,
        });
      }

      if (testText !== "true") {
        pushMutant({
          afterSnippet: "if (true)",
          beforeSnippet: `if (${testText})`,
          end: node.test.end,
          operator: "if-test-true",
          replacement: "true",
          start: node.test.start,
        });
      }
    },
    LogicalExpression(node) {
      const swapped = LOGICAL_MUTATION_MAP.get(node.operator);

      if (swapped !== undefined) {
        pushInfixOperatorMutant(node, swapped, "logical-operator");

        return;
      }

      if (node.operator === "??") {
        const leftText = source.slice(node.left.start, node.left.end);

        if (leftText === "null" || leftText === "undefined") {
          return;
        }

        pushMutant({
          afterSnippet: leftText,
          beforeSnippet: source.slice(node.start, node.end),
          end: node.end,
          operator: "logical-nullish",
          replacement: leftText,
          start: node.start,
        });
      }
    },
    ReturnStatement(node) {
      if (node.argument === null) {
        return;
      }

      if (node.argument.type === "Literal") {
        const raw = source.slice(node.argument.start, node.argument.end);

        if (raw === "true" || raw === "false") {
          const flipped = raw === "true" ? "false" : "true";

          pushMutant({
            afterSnippet: `return ${flipped}`,
            beforeSnippet: `return ${raw}`,
            end: node.argument.end,
            operator: "return-boolean",
            replacement: flipped,
            start: node.argument.start,
          });
        }
      }
    },
    UnaryExpression(node) {
      if (node.operator !== "!") {
        return;
      }

      const inner = source.slice(node.argument.start, node.argument.end);

      pushMutant({
        afterSnippet: inner,
        beforeSnippet: source.slice(node.start, node.end),
        end: node.end,
        operator: "unary-negation",
        replacement: inner,
        start: node.start,
      });
    },
  });

  visitor.visit(parsed.program);

  return mutants.toSorted((a, b) =>
    a.line === b.line ? a.start - b.start : a.line - b.line
  );
};

export const applyMutant = (source: string, mutant: GeneratedMutant): string =>
  `${source.slice(0, mutant.start)}${mutant.replacement}${source.slice(mutant.end)}`;

const normalizeStem = (name: string): string =>
  name
    .replace(/\.(?:aggregate|command|external|model|policy|test|view)$/u, "")
    .replaceAll(/[^a-zA-Z0-9]/gu, "")
    .toLowerCase();

export interface PackageTestPlan {
  readonly fastCmd: readonly string[] | undefined;
  readonly fullCmd: readonly string[];
  readonly packageDir: string;
  /** True when `fastCmd` already covers every transitively importing test file. */
  readonly skipPhase2WhenFastExhausted?: boolean;
}

export interface TransitiveTestReachability {
  readonly direct: readonly string[];
  readonly hasDynamicImport: boolean;
  readonly transitive: readonly string[];
}

export interface PackageImportGraph {
  readonly hasDynamicImport: boolean;
  readonly preloadTouchesPackage: boolean;
  readonly reverseEdges: ReadonlyMap<string, readonly string[]>;
  readonly testFiles: ReadonlySet<string>;
}

export const createImportGraphCache = (): Map<string, PackageImportGraph> =>
  new Map();

const stripSpecifierQuery = (specifier: string): string => {
  const queryIndex = specifier.indexOf("?");
  const hashIndex = specifier.indexOf("#");

  let end = specifier.length;

  if (queryIndex !== -1 && queryIndex < end) {
    end = queryIndex;
  }

  if (hashIndex !== -1 && hashIndex < end) {
    end = hashIndex;
  }

  return specifier.slice(0, end);
};

const resolveRelativeTsFile = (
  fromFile: string,
  specifier: string,
  knownFiles: ReadonlySet<string>
): string | undefined => {
  const clean = stripSpecifierQuery(specifier);

  if (!clean.startsWith(".")) {
    return undefined;
  }

  const base = path.resolve(path.dirname(fromFile), clean);

  const candidates = [base, `${base}.ts`, path.join(base, "index.ts")];

  if (base.endsWith(".js") || base.endsWith(".mjs")) {
    candidates.push(`${base.slice(0, base.lastIndexOf("."))}.ts`);
  }

  for (const candidate of candidates) {
    if (knownFiles.has(candidate)) {
      return candidate;
    }
  }

  return undefined;
};

const listTsFilesRecursive = (dir: string): string[] => {
  if (!existsSync(dir)) {
    return [];
  }

  const files: string[] = [];

  for (const entry of readdirSync(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts")) {
      continue;
    }

    const fullPath = path.join(entry.parentPath, entry.name);

    if (fullPath.includes(`${path.sep}node_modules${path.sep}`)) {
      continue;
    }

    if (nonUnitTestGlobs.some((glob) => glob.match(entry.name))) {
      continue;
    }

    files.push(fullPath);
  }

  return files.toSorted();
};

const addReverseEdge = (
  reverseMutable: Map<string, string[]>,
  knownFiles: ReadonlySet<string>,
  fromFile: string,
  targetSpecifier: string
): void => {
  const resolved = resolveRelativeTsFile(fromFile, targetSpecifier, knownFiles);

  if (resolved === undefined) {
    return;
  }

  let importers = reverseMutable.get(resolved);

  if (importers === undefined) {
    importers = [];
    reverseMutable.set(resolved, importers);
  }

  importers.push(fromFile);
};

const collectFileImports = (
  filePath: string,
  knownFiles: ReadonlySet<string>,
  reverseMutable: Map<string, string[]>
): boolean => {
  const source = readFileSync(filePath, "utf-8");
  const parsed = parseSync(filePath, source);

  if (parsed.errors.length > 0) {
    return true;
  }

  let hasDynamicImport = false;

  const recordEdge = (specifier: string): void => {
    addReverseEdge(reverseMutable, knownFiles, filePath, specifier);
  };

  new Visitor({
    ExportAllDeclaration(node) {
      recordEdge(node.source.value);
    },
    ExportNamedDeclaration(node) {
      if (node.source !== null) {
        recordEdge(node.source.value);
      }
    },
    ImportDeclaration(node) {
      recordEdge(node.source.value);
    },
    ImportExpression(node) {
      if (node.source.type === "Literal") {
        const raw = source.slice(node.source.start, node.source.end);
        const match = /^(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)')$/u.exec(raw);
        const specifier = match?.groups?.["dq"] ?? match?.groups?.["sq"];

        if (specifier !== undefined) {
          recordEdge(specifier);

          return;
        }
      }

      hasDynamicImport = true;
    },
  }).visit(parsed.program);

  return hasDynamicImport;
};

const buildPackageImportGraph = (
  rootDir: string,
  pkgName: string
): PackageImportGraph => {
  const pkgRoot = path.join(rootDir, "packages", pkgName);
  const srcFiles = listTsFilesRecursive(path.join(pkgRoot, "src"));
  const testFilesList = listTsFilesRecursive(path.join(pkgRoot, "test"));
  const allFiles = [...srcFiles, ...testFilesList];
  const knownFiles = new Set(allFiles);
  const testFiles = new Set(testFilesList);
  const reverseMutable = new Map<string, string[]>();
  let hasDynamicImport = false;

  for (const filePath of allFiles) {
    if (collectFileImports(filePath, knownFiles, reverseMutable)) {
      hasDynamicImport = true;
    }
  }

  const preloadPath = path.join(rootDir, "packages/utils/src/test-preload.ts");
  let preloadTouchesPackage = false;

  if (existsSync(preloadPath)) {
    const preloadSource = readFileSync(preloadPath, "utf-8");

    preloadTouchesPackage =
      preloadSource.includes(`packages/${pkgName}/`) ||
      preloadSource.includes(`@peal/${pkgName}`);
  }

  return {
    hasDynamicImport,
    preloadTouchesPackage,
    reverseEdges: reverseMutable,
    testFiles,
  };
};

const readCachedImportGraph = (
  rootDir: string,
  pkgName: string,
  graphCache?: Map<string, PackageImportGraph>
): PackageImportGraph => {
  const key = `${rootDir}:${pkgName}`;
  const cached = graphCache?.get(key);

  if (cached !== undefined) {
    return cached;
  }

  const built = buildPackageImportGraph(rootDir, pkgName);
  graphCache?.set(key, built);

  return built;
};

const isUnitTestFile = (
  testFiles: ReadonlySet<string>,
  filePath: string
): boolean => testFiles.has(filePath) && filePath.endsWith(".test.ts");

const walkReverseUnitTests = (
  graph: PackageImportGraph,
  startFile: string
): readonly string[] => {
  const transitive = new Set<string>();
  const queue: string[] = [startFile];
  const visited = new Set<string>([startFile]);

  while (queue.length > 0) {
    const current = queue.shift();

    if (current === undefined) {
      break;
    }

    for (const importer of graph.reverseEdges.get(current) ?? []) {
      if (isUnitTestFile(graph.testFiles, importer)) {
        transitive.add(importer);
      }

      if (!visited.has(importer)) {
        visited.add(importer);
        queue.push(importer);
      }
    }
  }

  return [...transitive].toSorted();
};

/**
 * Walks reverse static imports from `file` inside its package to find direct and
 * transitive `.test.ts` files. Sets `hasDynamicImport` to true when any non-literal
 * dynamic `import(expr)` or parse error forces a fail-closed full-suite fallback.
 */
export const collectTransitiveTestFiles = (
  rootDir: string,
  file: string,
  graphCache?: Map<string, PackageImportGraph>
): TransitiveTestReachability | undefined => {
  const normalized = normalizeRepoPath(file);
  const [firstSegment, pkgName] = normalized.split("/");

  if (firstSegment !== "packages" || pkgName === undefined) {
    return undefined;
  }

  const graph = readCachedImportGraph(rootDir, pkgName, graphCache);
  const startFile = path.resolve(rootDir, normalized);

  const direct = (graph.reverseEdges.get(startFile) ?? [])
    .filter((importer) => isUnitTestFile(graph.testFiles, importer))
    .toSorted();

  const transitive = walkReverseUnitTests(graph, startFile);

  return {
    direct,
    hasDynamicImport: graph.hasDynamicImport || graph.preloadTouchesPackage,
    transitive,
  };
};

const extractMatchedFastFiles = (
  testDir: string,
  sourceBase: string,
  sourceStem: string,
  testFiles: readonly string[],
  directFiles: readonly string[]
): readonly string[] => {
  const fastSet = new Set<string>(directFiles);

  for (const entry of testFiles) {
    const testStem = normalizeStem(path.basename(entry, ".ts"));

    const stemMatches =
      sourceStem.length >= 4 &&
      (testStem.includes(sourceStem) || sourceStem.includes(testStem));

    if (stemMatches) {
      fastSet.add(path.join(testDir, entry));
      continue;
    }

    const content = readFileSync(path.join(testDir, entry), "utf-8");

    if (
      content.includes(`/${sourceBase}.ts`) ||
      content.includes(`/${sourceBase}"`)
    ) {
      fastSet.add(path.join(testDir, entry));
    }
  }

  return [...fastSet].toSorted();
};

interface Phase2Plan {
  readonly canNarrowPhase2: boolean;
  readonly fullCmd: readonly string[];
  readonly skipPhase2WhenFastExhausted: boolean;
}

const resolvePhase2Plan = (input: {
  readonly baseCmd: readonly string[];
  readonly fastFiles: readonly string[];
  readonly reachability: TransitiveTestReachability | undefined;
  readonly testDir: string;
}): Phase2Plan => {
  const { baseCmd, fastFiles, reachability, testDir } = input;
  const transitiveFiles = reachability?.transitive ?? [];

  const canNarrowPhase2 =
    reachability !== undefined &&
    !reachability.hasDynamicImport &&
    transitiveFiles.length > 0;

  if (!canNarrowPhase2) {
    return {
      canNarrowPhase2: false,
      fullCmd: [...baseCmd, testDir],
      skipPhase2WhenFastExhausted: false,
    };
  }

  const fastSet = new Set(fastFiles);

  const remaining = transitiveFiles.filter(
    (filePath) => !fastSet.has(filePath)
  );

  if (remaining.length > 0) {
    return {
      canNarrowPhase2: true,
      fullCmd: [...baseCmd, ...remaining],
      skipPhase2WhenFastExhausted: false,
    };
  }

  return {
    canNarrowPhase2: true,
    fullCmd: [...baseCmd, ...fastFiles],
    skipPhase2WhenFastExhausted: fastFiles.length > 0,
  };
};

export const resolveTestPlanForFile = (
  rootDir: string,
  file: string,
  graphCache?: Map<string, PackageImportGraph>
): PackageTestPlan | undefined => {
  const normalized = normalizeRepoPath(file);
  const [firstSegment, pkgName] = normalized.split("/");

  if (firstSegment !== "packages" || pkgName === undefined) {
    return undefined;
  }

  const testDir = path.join(rootDir, "packages", pkgName, "test");

  if (!existsSync(testDir)) {
    return undefined;
  }

  const preloadArgs = PACKAGES_WITH_PRELOAD.has(pkgName)
    ? ["--preload", path.join(rootDir, "packages/utils/src/test-preload.ts")]
    : [];

  const baseCmd = [
    "bun",
    "test",
    "--bail=1",
    ...preloadArgs,
    "--preload",
    path.join(rootDir, "packages/utils/src/mutant-preload.ts"),
  ];

  const sourceBase = path.basename(normalized, ".ts");
  const sourceStem = normalizeStem(sourceBase);

  const testFiles = readdirSync(testDir, { recursive: true })
    .map(String)
    .filter(
      (entry) =>
        entry.endsWith(".test.ts") &&
        !nonUnitTestGlobs.some((glob) => glob.match(path.basename(entry)))
    )
    .toSorted();

  const reachability = collectTransitiveTestFiles(
    rootDir,
    normalized,
    graphCache
  );

  const fastFiles = extractMatchedFastFiles(
    testDir,
    sourceBase,
    sourceStem,
    testFiles,
    reachability?.direct ?? []
  );

  const phase2 = resolvePhase2Plan({
    baseCmd,
    fastFiles,
    reachability,
    testDir,
  });

  const fastCmd =
    fastFiles.length > 0 &&
    (phase2.canNarrowPhase2 || fastFiles.length < testFiles.length)
      ? [...baseCmd, ...fastFiles]
      : undefined;

  if (phase2.skipPhase2WhenFastExhausted) {
    return {
      fastCmd,
      fullCmd: phase2.fullCmd,
      packageDir: pkgName,
      skipPhase2WhenFastExhausted: true,
    };
  }

  return {
    fastCmd,
    fullCmd: phase2.fullCmd,
    packageDir: pkgName,
  };
};

/** `timeoutMs` may still be unknown when the tests start. The time they took by then counts. */
const runTestCommand = async (
  rootDir: string,
  cmd: readonly string[],
  timeoutMs: Promise<number>,
  extraEnv?: Readonly<Record<string, string>>,
  outputFile?: string
): Promise<"failed" | "passed" | "timeout"> => {
  const startedAt = performance.now();

  const proc = Bun.spawn([...cmd], {
    cwd: rootDir,
    env: extraEnv === undefined ? process.env : { ...process.env, ...extraEnv },
    // `bun test` reports failures on stderr.
    stderr: outputFile === undefined ? "ignore" : Bun.file(outputFile),
    stdout: "ignore",
  });

  const finished = new AbortController();

  const timedOut = async (): Promise<"timeout"> => {
    const limit = await timeoutMs;

    await sleep(Math.max(0, limit - (performance.now() - startedAt)), null, {
      signal: finished.signal,
    });

    return "timeout";
  };

  try {
    const result = await Promise.race([proc.exited, timedOut()]);

    if (result === "timeout") {
      return result;
    }

    return result === 0 ? "passed" : "failed";
  } finally {
    finished.abort();
    proc.kill();
  }
};

export const summarizeMutations = (
  outcomes: readonly MutantOutcome[],
  minScore: number,
  failOnSurvived: boolean
): MutationSummary => {
  const killed = outcomes.filter((item) => item.status === "killed").length;
  const survived = outcomes.filter((item) => item.status === "survived").length;
  const total = outcomes.length;
  const decided = killed + survived;
  let score = total === 0 ? 100 : 0;

  if (decided > 0) {
    score = Math.round((killed / decided) * 1000) / 10;
  }

  const passed =
    total === 0 ||
    (decided > 0 && (failOnSurvived ? survived === 0 : score >= minScore));

  return {
    killed,
    minScore,
    outcomes,
    passed,
    score,
    survived,
    total,
    undecided: total - decided,
  };
};

const runMutantTier = async (
  rootDir: string,
  cmd: readonly string[],
  timeoutPromise: Promise<number>,
  env: Readonly<Record<string, string>>
): Promise<MutantStatus> => {
  const result = await runTestCommand(rootDir, cmd, timeoutPromise, env);

  if (result === "passed") {
    return "survived";
  }

  return result === "timeout" ? "undecided" : "killed";
};

const evaluateSingleMutant = async (input: {
  readonly getFastTimeoutMs: () => Promise<number>;
  readonly getFullTimeoutMs: () => Promise<number>;
  readonly index: number;
  readonly mutant: GeneratedMutant;
  readonly plan: PackageTestPlan;
  readonly rootDir: string;
  readonly tempDir: string;
}): Promise<MutantOutcome> => {
  const startedAt = performance.now();
  const fullPath = path.join(input.rootDir, input.mutant.file);
  const mutated = applyMutant(readFileSync(fullPath, "utf-8"), input.mutant);

  const contentFile = path.join(
    input.tempDir,
    `mutant-${String(input.index)}.ts`
  );

  writeFileSync(contentFile, mutated, "utf-8");

  const env = {
    PEAL_MUTANT_CONTENT_FILE: contentFile,
    PEAL_MUTANT_FILE: fullPath,
  };

  let status: MutantStatus = "survived";
  let phase: 1 | 2 = 2;

  if (input.plan.fastCmd !== undefined) {
    status = await runMutantTier(
      input.rootDir,
      input.plan.fastCmd,
      input.getFastTimeoutMs(),
      env
    );

    if (status !== "survived") {
      phase = 1;
    }
  }

  if (
    status === "survived" &&
    input.plan.skipPhase2WhenFastExhausted !== true
  ) {
    status = await runMutantTier(
      input.rootDir,
      input.plan.fullCmd,
      input.getFullTimeoutMs(),
      env
    );
    phase = 2;
  }

  return {
    durationMs: Math.round(performance.now() - startedAt),
    mutant: input.mutant,
    phase,
    status,
  };
};

/** The end of a test run's report, which names the tests that failed. */
const readFailureReport = (outputFile: string): string => {
  const lines = readFileSync(outputFile, "utf-8").split("\n");
  const failures = lines.filter((line) => line.includes("(fail)"));

  return [...failures, ...lines.slice(-60)].join("\n");
};

/** Runs a test command without a mutant, returning the timeout budget for its mutants. */
const measureTimeout = async (
  rootDir: string,
  cmd: readonly string[],
  packageDir: string
): Promise<number> => {
  const outputDir = mkdtempSync(path.join(os.tmpdir(), "peal-baseline-"));
  const outputFile = path.join(outputDir, "report.txt");
  const startedAt = performance.now();

  try {
    const baseline = await runTestCommand(
      rootDir,
      cmd,
      Promise.resolve(BASELINE_TIMEOUT_MS),
      undefined,
      outputFile
    );

    if (baseline !== "passed") {
      const reason = baseline === "timeout" ? "ran out of time" : "failed";

      throw new Error(
        `Baseline tests for packages/${packageDir} ${reason} without a mutant; fix failing tests first.\n${readFailureReport(outputFile)}`
      );
    }

    return Math.max(
      MIN_TIMEOUT_MS,
      (performance.now() - startedAt) * BASELINE_TIMEOUT_FACTOR
    );
  } finally {
    rmSync(outputDir, { force: true, recursive: true });
  }
};

const createBaselineTracker = (
  rootDir: string,
  timeoutMs: number | undefined
) => {
  const startedBaselines = new Map<string, Promise<number>>();

  const getOrStart = async (
    tier: "fast" | "full",
    cmd: readonly string[],
    packageDir: string
  ): Promise<number> => {
    if (timeoutMs !== undefined) {
      return timeoutMs;
    }

    const key = `${tier}:${cmd.join("\0")}`;
    const existing = startedBaselines.get(key);

    if (existing !== undefined) {
      return await existing;
    }

    const started = measureTimeout(rootDir, cmd, packageDir);
    startedBaselines.set(key, started);

    return await started;
  };

  const settleAll = async (): Promise<void> => {
    await Promise.all(startedBaselines.values());
  };

  return { getOrStart, settleAll };
};

/**
 * Tries every mutant with lazy two-tier baselines: Phase 1 only measures `fastCmd`, and the
 * broader Phase 2 baseline starts ONLY if a mutant survives Phase 1 (or has no `fastCmd`).
 */
const runMutants = async (input: {
  readonly concurrency: number;
  readonly mutants: readonly GeneratedMutant[];
  readonly rootDir: string;
  /** The time each mutant gets, when it isn't measured. */
  readonly timeoutMs: number | undefined;
}): Promise<readonly MutantOutcome[]> => {
  const { concurrency, mutants, rootDir, timeoutMs } = input;
  const baselines = createBaselineTracker(rootDir, timeoutMs);
  const graphCache = new Map<string, PackageImportGraph>();
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-mutate-"));

  try {
    const settled = await runBounded(
      mutants,
      concurrency,
      async (mutant, index) => {
        const plan = resolveTestPlanForFile(rootDir, mutant.file, graphCache);

        if (plan === undefined) {
          throw new Error(`No tests found for ${mutant.file}`);
        }

        const { fastCmd } = plan;

        return await evaluateSingleMutant({
          getFastTimeoutMs: async () =>
            fastCmd === undefined
              ? MIN_TIMEOUT_MS
              : await baselines.getOrStart("fast", fastCmd, plan.packageDir),
          getFullTimeoutMs: async () =>
            await baselines.getOrStart("full", plan.fullCmd, plan.packageDir),
          index,
          mutant,
          plan,
          rootDir,
          tempDir,
        });
      }
    );

    await baselines.settleAll();

    return settled;
  } finally {
    rmSync(tempDir, { force: true, recursive: true });
  }
};

export interface Shard {
  readonly count: number;
  readonly index: number;
}

export const parseShard = (raw: string): Shard => {
  const match = /^(?<index>[1-9]\d*)\/(?<count>[1-9]\d*)$/u.exec(raw);
  const index = Number(match?.groups?.["index"]);
  const count = Number(match?.groups?.["count"]);

  if (match === null || index > count) {
    throw new Error(`Invalid --shard "${raw}". Use <i>/<n>, such as 1/4.`);
  }

  return { count, index };
};

/** Deals the mutants out in turn, so the slow ones of one file don't end up on one machine. */
export const mutantsOfShard = <Mutant>(
  mutants: readonly Mutant[],
  { count, index }: Shard
): readonly Mutant[] =>
  mutants.filter((_mutant, position) => position % count === index - 1);

/** The shards CI starts for this many mutants, as `--shard` takes them. */
export const planShards = (total: number): readonly string[] => {
  const count = Math.min(MAX_SHARDS, Math.ceil(total / MUTANTS_PER_SHARD));

  return Array.from(
    { length: count },
    (_shard, position) => `${String(position + 1)}/${String(count)}`
  );
};

const MutantOutcomeSchema = Schema.Struct({
  durationMs: Schema.Finite,
  mutant: Schema.Struct({
    afterSnippet: Schema.String,
    beforeSnippet: Schema.String,
    end: Schema.Finite,
    file: Schema.String,
    id: Schema.String,
    line: Schema.Finite,
    operator: Schema.Literals([
      "binary-equality",
      "binary-relational",
      "if-test-false",
      "if-test-true",
      "logical-nullish",
      "logical-operator",
      "return-boolean",
      "unary-negation",
    ]),
    replacement: Schema.String,
    start: Schema.Finite,
  }),
  phase: Schema.Literals([1, 2]),
  status: Schema.Literals(["killed", "survived", "undecided"]),
});

const ShardReportSchema = Schema.Struct({
  outcomes: Schema.Array(MutantOutcomeSchema),
  shard: Schema.String,
  /** The mutants of all shards together. */
  total: Schema.Int,
});

export type ShardReport = typeof ShardReportSchema.Type;

const ShardReportJson = Schema.fromJsonString(ShardReportSchema);

/**
 * The outcomes of every shard. A missing report, or one about other mutants, is an error: the score
 * would leave mutants out without saying so.
 */
export const mergeShardReports = (
  reports: readonly ShardReport[],
  shards: readonly string[]
): readonly MutantOutcome[] => {
  const byShard = new Map(reports.map((report) => [report.shard, report]));
  const missing = shards.filter((shard) => !byShard.has(shard));

  if (missing.length > 0) {
    throw new Error(`No report from shard ${missing.join(", ")}.`);
  }

  const outcomes = shards.flatMap(
    (shard) => byShard.get(shard)?.outcomes ?? []
  );

  const ids = new Set(
    outcomes.map(({ mutant }) => `${mutant.id}:${mutant.replacement}`)
  );

  if (
    ids.size !== outcomes.length ||
    reports.some((report) => report.total !== outcomes.length)
  ) {
    throw new Error("The shards did not run the same list of mutants.");
  }

  return outcomes;
};

const parseNumericFlag = (
  raw: string | undefined,
  fallback: number,
  flagName: string
): number => {
  if (raw === undefined) {
    return fallback;
  }

  const parsed = Number(raw);

  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid numeric value for ${flagName}: "${raw}"`);
  }

  return parsed;
};

interface FileMutantPoolEntry {
  readonly file: string;
  readonly mutants: readonly GeneratedMutant[];
}

const buildFileMutantPool = (
  rootDir: string,
  candidateFiles: readonly string[],
  changedLinesMap: ReadonlyMap<string, ReadonlySet<number>> | undefined
): readonly FileMutantPoolEntry[] => {
  const pool: FileMutantPoolEntry[] = [];
  const graphCache = new Map<string, PackageImportGraph>();

  for (const file of candidateFiles) {
    const fullPath = path.join(rootDir, file);

    if (
      !existsSync(fullPath) ||
      resolveTestPlanForFile(rootDir, file, graphCache) === undefined
    ) {
      continue;
    }

    const source = readFileSync(fullPath, "utf-8");

    const fileMutants = generateMutantsForFile(
      file,
      source,
      changedLinesMap?.get(file)
    );

    if (fileMutants.length > 0) {
      pool.push({ file, mutants: fileMutants });
    }
  }

  return pool;
};

// Round-robin across files so one large file cannot starve other changed high-risk files.
const roundRobinMutants = (
  perFilePool: readonly FileMutantPoolEntry[],
  maxMutants: number
): ReadonlyMap<string, readonly GeneratedMutant[]> => {
  const mutantsByFile = new Map<string, GeneratedMutant[]>();
  let remaining = maxMutants;

  for (let round = 0; remaining > 0; round += 1) {
    let addedInRound = false;

    for (const entry of perFilePool) {
      const candidate = entry.mutants[round];

      if (candidate === undefined || remaining <= 0) {
        continue;
      }

      const bucket = mutantsByFile.get(entry.file) ?? [];
      bucket.push(candidate);
      mutantsByFile.set(entry.file, bucket);
      remaining -= 1;
      addedInRound = true;
    }

    if (!addedInRound) {
      break;
    }
  }

  return mutantsByFile;
};

const selectMutantsByFile = (input: {
  readonly allFiles: boolean;
  readonly baseRef: string;
  readonly filesArg: string | undefined;
  readonly maxMutants: number;
  readonly rootDir: string;
}): ReadonlyMap<string, readonly GeneratedMutant[]> => {
  const explicitFiles =
    input.filesArg === undefined
      ? undefined
      : input.filesArg
          .split(",")
          .map((item) => normalizeRepoPath(item))
          .filter((item) => item.length > 0);

  const changedLinesMap =
    explicitFiles === undefined
      ? collectChangedLinesByFile(input.rootDir, input.baseRef)
      : undefined;

  const candidateFiles =
    explicitFiles ??
    [...(changedLinesMap?.keys() ?? [])]
      .filter((file) => isEligibleMutationFile(file, input.allFiles))
      .toSorted();

  const perFilePool = buildFileMutantPool(
    input.rootDir,
    candidateFiles,
    changedLinesMap
  );

  return roundRobinMutants(perFilePool, input.maxMutants);
};

const printDryRun = (
  mutantsByFile: ReadonlyMap<string, readonly GeneratedMutant[]>,
  allMutants: readonly GeneratedMutant[],
  jsonOutput: boolean
): void => {
  if (jsonOutput) {
    process.stdout.write(`${JSON.stringify(allMutants, null, 2)}\n`);

    return;
  }

  process.stdout.write(
    `[mutate:diff] dry-run generated ${String(allMutants.length)} mutants across ${String(mutantsByFile.size)} file(s):\n`
  );

  for (const mutant of allMutants) {
    process.stdout.write(
      `  - ${mutant.file}:${String(mutant.line)} [${mutant.operator}] ${mutant.beforeSnippet} -> ${mutant.afterSnippet}\n`
    );
  }
};

const printSummary = (summary: MutationSummary, jsonOutput: boolean): void => {
  if (jsonOutput) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);

    return;
  }

  process.stdout.write(
    `[mutate:diff] score=${String(summary.score)}% (killed=${String(summary.killed)}, survived=${String(summary.survived)}, undecided=${String(summary.undecided)}, total=${String(summary.total)}, minScore=${String(summary.minScore)}%)\n`
  );

  if (summary.total > 0 && summary.undecided === summary.total) {
    process.stderr.write(
      "[mutate:diff] no mutant was decided: the tests ran out of time on every one.\n"
    );
  }

  const notKilled = summary.outcomes.filter((item) => item.status !== "killed");

  if (notKilled.length > 0) {
    process.stderr.write("[mutate:diff] mutants that were not killed:\n");

    for (const item of notKilled) {
      process.stderr.write(
        `  ${item.status.toUpperCase()} ${item.mutant.file}:${String(item.mutant.line)} [${item.mutant.operator}] ${item.mutant.beforeSnippet} -> ${item.mutant.afterSnippet}\n`
      );
    }
  }
};

const readShardReports = (reportsDir: string): readonly ShardReport[] =>
  readdirSync(reportsDir, { recursive: true })
    .map(String)
    .filter((name) => name.endsWith(".json"))
    .map((name) =>
      Schema.decodeSync(ShardReportJson)(
        readFileSync(path.join(reportsDir, name), "utf-8")
      )
    );

/** What became of the mutants: read from the shards' reports, or tried here. */
const collectOutcomes = async (input: {
  readonly concurrency: number;
  readonly mutants: readonly GeneratedMutant[];
  readonly reportsDir: string | undefined;
  readonly shardArg: string | undefined;
  readonly timeoutArg: string | undefined;
}): Promise<readonly MutantOutcome[]> => {
  const { concurrency, mutants, reportsDir, shardArg, timeoutArg } = input;

  if (reportsDir !== undefined) {
    return mergeShardReports(
      readShardReports(reportsDir),
      planShards(mutants.length)
    );
  }

  return await runMutants({
    concurrency,
    mutants:
      shardArg === undefined
        ? mutants
        : mutantsOfShard(mutants, parseShard(shardArg)),
    rootDir: REPO_ROOT,
    timeoutMs:
      timeoutArg === undefined
        ? undefined
        : parseNumericFlag(timeoutArg, 0, "--timeout-ms"),
  });
};

const resolveDefaultConcurrency = (): number => {
  const isCi = process.env["CI"] !== undefined && process.env["CI"] !== "";

  if (isCi) {
    return Math.min(4, os.availableParallelism());
  }

  return Math.min(3, Math.max(1, Math.floor(os.availableParallelism() / 4)));
};

const emitEmptySummary = (
  minScore: number,
  failOnSurvived: boolean,
  jsonOutput: boolean
): void => {
  if (jsonOutput) {
    process.stdout.write(
      `${JSON.stringify(
        summarizeMutations([], minScore, failOnSurvived),
        null,
        2
      )}\n`
    );

    return;
  }

  process.stdout.write(
    "[mutate:diff] no high-risk changed lines to mutate (pass).\n"
  );
};

const main = async (): Promise<void> => {
  const flags = parseStrictFlags(process.argv.slice(2), {
    "all-files": { default: false, type: "boolean" },
    base: { type: "string" },
    concurrency: { type: "string" },
    "dry-run": { default: false, type: "boolean" },
    "fail-on-survived": { default: false, type: "boolean" },
    files: { type: "string" },
    json: { default: false, type: "boolean" },
    "max-mutants": { type: "string" },
    "min-score": { type: "string" },
    plan: { default: false, type: "boolean" },
    report: { type: "string" },
    shard: { type: "string" },
    summarize: { type: "string" },
    "timeout-ms": { type: "string" },
  });

  const failOnSurvived = readBooleanFlag(flags, "fail-on-survived");
  const jsonOutput = readBooleanFlag(flags, "json");

  const concurrency = Math.max(
    1,
    Math.trunc(
      parseNumericFlag(
        readStringFlag(flags, "concurrency"),
        resolveDefaultConcurrency(),
        "--concurrency"
      )
    )
  );

  const minScore = parseNumericFlag(
    readStringFlag(flags, "min-score"),
    80,
    "--min-score"
  );

  const shardArg = readStringFlag(flags, "shard");
  const reportPath = readStringFlag(flags, "report");

  const mutantsByFile = selectMutantsByFile({
    allFiles: readBooleanFlag(flags, "all-files"),
    baseRef: readStringFlag(flags, "base") ?? resolveDefaultBaseRef(REPO_ROOT),
    filesArg: readStringFlag(flags, "files"),
    maxMutants: parseNumericFlag(
      readStringFlag(flags, "max-mutants"),
      40,
      "--max-mutants"
    ),
    rootDir: REPO_ROOT,
  });

  const allMutants = [...mutantsByFile.values()].flat();

  if (readBooleanFlag(flags, "plan")) {
    process.stdout.write(`${JSON.stringify(planShards(allMutants.length))}\n`);

    return;
  }

  if (allMutants.length === 0) {
    emitEmptySummary(minScore, failOnSurvived, jsonOutput);

    return;
  }

  if (readBooleanFlag(flags, "dry-run")) {
    printDryRun(mutantsByFile, allMutants, jsonOutput);

    return;
  }

  const outcomes = await collectOutcomes({
    concurrency,
    mutants: allMutants,
    reportsDir: readStringFlag(flags, "summarize"),
    shardArg,
    timeoutArg: readStringFlag(flags, "timeout-ms"),
  });

  if (reportPath !== undefined) {
    writeFileSync(
      reportPath,
      Schema.encodeSync(ShardReportJson)({
        outcomes,
        shard: shardArg ?? "1/1",
        total: allMutants.length,
      })
    );
  }

  const summary = summarizeMutations(outcomes, minScore, failOnSurvived);
  printSummary(summary, jsonOutput);

  // One shard sees a few mutants only, so the gate is the summary of all of them.
  if (!summary.passed && shardArg === undefined) {
    process.exitCode = 1;
  }
};

if (import.meta.main) {
  await main();
}

// Per-file Z3 proof runner with static transitive dependency caching.
// Hashes each `.prove.test.ts` file's full import closure across `@peal/domain`
// and `@peal/shared` (plus `at("...")` source paths and solver/runtime versions),
// running only stale proofs under Node Vitest with capped worker parallelism.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { Schema } from "effect";
import * as Option from "effect/Option";
import type { ExportNamedDeclaration, ImportDeclaration } from "oxc-parser";
import { parseSync, Visitor } from "oxc-parser";

import { normalizeRepoPath } from "./lib/git.ts";
import { REPO_ROOT } from "./lib/repo.ts";

const CACHE_SCHEMA_VERSION = 1;

const CACHE_RELATIVE_PATH =
  "node_modules/.vite/task-cache/peal-prove-cache.json";

const MAX_WORKERS = 4;

const GLOBAL_INPUT_FILES: readonly string[] = [
  "packages/domain/prove/proof.ts",
  "packages/domain/vitest.config.ts",
  "packages/domain/tsconfig.json",
  "tsconfig.base.json",
  "packages/domain/package.json",
  "packages/shared/package.json",
];

const BYPASS_FLAGS: ReadonlySet<string> = new Set([
  "-t",
  "--testNamePattern",
  "--watch",
  "--ui",
  "--coverage",
  "--related",
  "--changed",
  "--shard",
]);

const PackageJsonSchema = Schema.Struct({
  exports: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  version: Schema.optional(Schema.String),
});

const decodePackageJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(PackageJsonSchema)
);

const CacheFileSchema = Schema.Struct({
  files: Schema.Record(Schema.String, Schema.String),
  globalHash: Schema.String,
  schemaVersion: Schema.Int,
});

const decodeCacheFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(CacheFileSchema)
);

interface ParsedProveArgs {
  readonly bypassCache: boolean;
  readonly maxWorkersPassed: boolean;
  readonly noCache: boolean;
  readonly passthroughArgs: readonly string[];
  readonly targetFiles: readonly string[];
}

interface PackageExports {
  readonly dir: string;
  readonly exportsMap: Readonly<Record<string, string>>;
}

interface ExtractedSpecifiers {
  readonly failed: boolean;
  readonly reason: string | undefined;
  readonly sourcePaths: readonly string[];
  readonly specifiers: readonly string[];
}

interface ProofFileClosure {
  readonly dependencies: readonly string[];
  readonly fallbackFull: boolean;
  readonly fallbackReason: string | undefined;
  readonly proofFile: string;
}

interface ProofFingerprints {
  readonly closures: readonly ProofFileClosure[];
  readonly fingerprints: Readonly<Record<string, string>>;
  readonly globalHash: string;
}

interface StaleProofPlan {
  readonly bypassCache: boolean;
  readonly reason: string | undefined;
  readonly runFiles: readonly string[];
  readonly skippedFiles: readonly string[];
}

interface ProveCacheData {
  readonly files: Readonly<Record<string, string>>;
  readonly globalHash: string;
  readonly schemaVersion: number;
}

export const resolveProveWorkers = (
  cpuCount: number = os.availableParallelism(),
  env: NodeJS.ProcessEnv = process.env
): number => {
  const explicit = env["PEAL_PROVE_WORKERS"]?.trim();

  if (explicit !== undefined && explicit.length > 0) {
    const parsed = Number(explicit);

    if (Number.isInteger(parsed) && parsed >= 1) {
      return parsed;
    }
  }

  const isCi = env["CI"] !== undefined && env["CI"] !== "";

  if (isCi) {
    return Math.min(MAX_WORKERS, Math.max(1, cpuCount));
  }

  return Math.min(MAX_WORKERS, Math.max(2, Math.floor(cpuCount / 3)));
};

export const parseProveCliArgs = (argv: readonly string[]): ParsedProveArgs => {
  let noCache = false;
  let bypassCache = false;
  let maxWorkersPassed = false;
  const passthroughArgs: string[] = [];
  const targetFiles: string[] = [];

  for (const arg of argv) {
    if (arg === "--no-cache") {
      noCache = true;
      continue;
    }

    if (arg.startsWith("--maxWorkers") || arg.startsWith("--max-workers")) {
      maxWorkersPassed = true;
      passthroughArgs.push(arg);
      continue;
    }

    if (BYPASS_FLAGS.has(arg) || arg.startsWith("--testNamePattern=")) {
      bypassCache = true;
      passthroughArgs.push(arg);
      continue;
    }

    if (arg.startsWith("-")) {
      passthroughArgs.push(arg);
      continue;
    }

    targetFiles.push(arg);
  }

  return {
    bypassCache,
    maxWorkersPassed,
    noCache,
    passthroughArgs,
    targetFiles,
  };
};

const sha256Hex = (value: string | Uint8Array): string =>
  createHash("sha256").update(value).digest("hex");

const readPackageExports = (pkgDir: string): PackageExports => {
  const pkgPath = path.join(pkgDir, "package.json");
  const exportsMap: Record<string, string> = {};

  if (!existsSync(pkgPath)) {
    return { dir: pkgDir, exportsMap };
  }

  const parsed = decodePackageJson(readFileSync(pkgPath, "utf-8"));

  if (Option.isNone(parsed) || parsed.value.exports === undefined) {
    return { dir: pkgDir, exportsMap };
  }

  for (const [key, value] of Object.entries(parsed.value.exports)) {
    if (Schema.is(Schema.String)(value)) {
      exportsMap[key] = value;
    }
  }

  return { dir: pkgDir, exportsMap };
};

const resolveCandidateFile = (candidateBase: string): string | undefined => {
  const candidates = [
    candidateBase,
    `${candidateBase}.ts`,
    `${candidateBase}.tsx`,
    `${candidateBase}.mts`,
    path.join(candidateBase, "index.ts"),
  ];

  if (candidateBase.endsWith(".js")) {
    candidates.unshift(`${candidateBase.slice(0, -3)}.ts`);
  }

  for (const candidate of candidates) {
    if (existsSync(candidate) && candidate.endsWith(".ts")) {
      return path.resolve(candidate);
    }

    if (
      existsSync(candidate) &&
      (candidate.endsWith(".tsx") || candidate.endsWith(".mts"))
    ) {
      return path.resolve(candidate);
    }
  }

  return undefined;
};

const resolveWorkspaceExport = (
  pkg: PackageExports,
  subpath: string
): string | undefined => {
  const exact = pkg.exportsMap[subpath];

  if (exact !== undefined) {
    return resolveCandidateFile(path.resolve(pkg.dir, exact));
  }

  for (const [pattern, target] of Object.entries(pkg.exportsMap)) {
    if (!pattern.endsWith("/*") || !target.includes("*")) {
      continue;
    }

    const prefix = pattern.slice(0, -1);

    if (subpath.startsWith(prefix)) {
      const wildcard = subpath.slice(prefix.length);
      const mapped = target.replaceAll("*", wildcard);

      return resolveCandidateFile(path.resolve(pkg.dir, mapped));
    }
  }

  return undefined;
};

interface ModuleLookup {
  readonly external: boolean;
  readonly resolved: string | undefined;
}

interface LiteralExtractResult {
  readonly error?: string;
  readonly value?: string;
}

const readStringLiteralArg = (
  source: string,
  start: number,
  end: number
): string | undefined => {
  const raw = source.slice(start, end);
  const match = /^(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)')$/u.exec(raw);

  return match?.groups?.["dq"] ?? match?.groups?.["sq"];
};

const isValueImport = (node: ImportDeclaration): boolean => {
  if (node.importKind === "type") {
    return false;
  }

  if (node.specifiers.length === 0) {
    return true;
  }

  return node.specifiers.some(
    (spec) => spec.type !== "ImportSpecifier" || spec.importKind !== "type"
  );
};

const isValueExportNamed = (node: ExportNamedDeclaration): boolean => {
  if (node.source === null || node.exportKind === "type") {
    return false;
  }

  if (node.specifiers.length === 0) {
    return true;
  }

  return node.specifiers.some((spec) => spec.exportKind !== "type");
};

const extractLiteralCallArg = (
  source: string,
  node: { readonly start: number; readonly type: string; readonly end: number },
  label: string,
  filePath: string
): LiteralExtractResult => {
  if (node.type !== "Literal") {
    return { error: `non-literal ${label} in ${filePath}` };
  }

  const literal = readStringLiteralArg(source, node.start, node.end);

  if (literal === undefined) {
    return { error: `non-string ${label} in ${filePath}` };
  }

  return { value: literal };
};

const extractFileDependencies = (filePath: string): ExtractedSpecifiers => {
  const source = readFileSync(filePath, "utf-8");
  const parsed = parseSync(filePath, source);

  if (parsed.errors.length > 0) {
    return {
      failed: true,
      reason: `parse error in ${filePath}`,
      sourcePaths: [],
      specifiers: [],
    };
  }

  const specifiers: string[] = [];
  const sourcePaths: string[] = [];
  let failed = false;
  let reason: string | undefined;

  const failClosed = (detail: string): void => {
    if (!failed) {
      failed = true;
      reason = detail;
    }
  };

  new Visitor({
    CallExpression(node) {
      if (node.callee.type !== "Identifier" || node.callee.name !== "at") {
        return;
      }

      const [firstArg] = node.arguments;

      if (firstArg === undefined) {
        failClosed(`missing arg in at(...) call in ${filePath}`);

        return;
      }

      const extracted = extractLiteralCallArg(
        source,
        firstArg,
        "at(...) call",
        filePath
      );

      if (extracted.error !== undefined) {
        failClosed(extracted.error);

        return;
      }

      if (extracted.value !== undefined) {
        sourcePaths.push(extracted.value);
      }
    },
    ExportAllDeclaration(node) {
      if (node.exportKind !== "type") {
        specifiers.push(node.source.value);
      }
    },
    ExportNamedDeclaration(node) {
      if (node.source !== null && isValueExportNamed(node)) {
        specifiers.push(node.source.value);
      }
    },
    ImportDeclaration(node) {
      if (isValueImport(node)) {
        specifiers.push(node.source.value);
      }
    },
    ImportExpression(node) {
      const extracted = extractLiteralCallArg(
        source,
        node.source,
        "import()",
        filePath
      );

      if (extracted.error !== undefined) {
        failClosed(extracted.error);

        return;
      }

      if (extracted.value !== undefined) {
        specifiers.push(extracted.value);
      }
    },
  }).visit(parsed.program);

  return { failed, reason, sourcePaths, specifiers };
};

const resolveWorkspacePackage = (
  specifier: string,
  packageName: string,
  pkg: PackageExports
): ModuleLookup | undefined => {
  if (specifier === packageName) {
    return {
      external: false,
      resolved: resolveWorkspaceExport(pkg, "."),
    };
  }

  const prefix = `${packageName}/`;

  if (specifier.startsWith(prefix)) {
    const subpath = `./${specifier.slice(prefix.length)}`;

    return {
      external: false,
      resolved: resolveWorkspaceExport(pkg, subpath),
    };
  }

  return undefined;
};

const resolveModuleSpecifier = (
  fromFile: string,
  specifier: string,
  domainPkg: PackageExports,
  sharedPkg: PackageExports
): ModuleLookup => {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    return {
      external: false,
      resolved: resolveCandidateFile(
        path.resolve(path.dirname(fromFile), specifier)
      ),
    };
  }

  const shared = resolveWorkspacePackage(specifier, "@peal/shared", sharedPkg);

  if (shared !== undefined) {
    return shared;
  }

  const domain = resolveWorkspacePackage(specifier, "@peal/domain", domainPkg);

  if (domain !== undefined) {
    return domain;
  }

  return { external: true, resolved: undefined };
};

const listProofFiles = (rootDir: string): readonly string[] => {
  const proveDir = path.join(rootDir, "packages/domain/prove");

  if (!existsSync(proveDir)) {
    return [];
  }

  return readdirSync(proveDir)
    .filter((entry) => entry.endsWith(".prove.test.ts"))
    .map((entry) => `packages/domain/prove/${entry}`)
    .toSorted();
};

const isWithinWorkspaceClosure = (
  filePath: string,
  domainDir: string,
  sharedDir: string
): boolean =>
  filePath.startsWith(`${domainDir}${path.sep}`) ||
  filePath.startsWith(`${sharedDir}${path.sep}`);

const enqueueLocalDeps = (input: {
  readonly currentFile: string;
  readonly domainPkg: PackageExports;
  readonly extracted: ExtractedSpecifiers;
  readonly queue: string[];
  readonly sharedPkg: PackageExports;
  readonly visited: Set<string>;
}): string | undefined => {
  const { currentFile, domainPkg, extracted, queue, sharedPkg, visited } =
    input;

  for (const specifier of extracted.specifiers) {
    const lookup = resolveModuleSpecifier(
      currentFile,
      specifier,
      domainPkg,
      sharedPkg
    );

    if (lookup.external) {
      continue;
    }

    if (lookup.resolved === undefined) {
      return `unresolved import "${specifier}" in ${currentFile}`;
    }

    if (
      !isWithinWorkspaceClosure(lookup.resolved, domainPkg.dir, sharedPkg.dir)
    ) {
      return `import "${specifier}" escapes domain/shared closure`;
    }

    if (!visited.has(lookup.resolved)) {
      visited.add(lookup.resolved);
      queue.push(lookup.resolved);
    }
  }

  for (const sourceRel of extracted.sourcePaths) {
    const resolved = resolveCandidateFile(
      path.resolve(path.dirname(currentFile), "..", sourceRel)
    );

    if (resolved === undefined) {
      return `unresolved at("${sourceRel}") in ${currentFile}`;
    }

    if (!visited.has(resolved)) {
      visited.add(resolved);
      queue.push(resolved);
    }
  }

  return undefined;
};

const computeSingleClosure = (
  rootDir: string,
  proofRelPath: string,
  domainPkg: PackageExports,
  sharedPkg: PackageExports,
  extractedCache: Map<string, ExtractedSpecifiers>
): ProofFileClosure => {
  const entryPath = path.resolve(rootDir, proofRelPath);
  const visited = new Set<string>([entryPath]);
  const queue: string[] = [entryPath];

  while (queue.length > 0) {
    const currentFile = queue.shift();

    if (currentFile === undefined) {
      break;
    }

    let extracted = extractedCache.get(currentFile);

    if (extracted === undefined) {
      extracted = extractFileDependencies(currentFile);
      extractedCache.set(currentFile, extracted);
    }

    if (extracted.failed) {
      return {
        dependencies: [],
        fallbackFull: true,
        fallbackReason: extracted.reason,
        proofFile: proofRelPath,
      };
    }

    const error = enqueueLocalDeps({
      currentFile,
      domainPkg,
      extracted,
      queue,
      sharedPkg,
      visited,
    });

    if (error !== undefined) {
      return {
        dependencies: [],
        fallbackFull: true,
        fallbackReason: error,
        proofFile: proofRelPath,
      };
    }
  }

  const dependencies = [...visited]
    .map((filePath) => normalizeRepoPath(path.relative(rootDir, filePath)))
    .toSorted();

  return {
    dependencies,
    fallbackFull: false,
    fallbackReason: undefined,
    proofFile: proofRelPath,
  };
};

export const computeProofClosures = (
  rootDir: string
): readonly ProofFileClosure[] => {
  const domainPkg = readPackageExports(path.join(rootDir, "packages/domain"));
  const sharedPkg = readPackageExports(path.join(rootDir, "packages/shared"));
  const extractedCache = new Map<string, ExtractedSpecifiers>();

  return listProofFiles(rootDir).map((proofFile) =>
    computeSingleClosure(
      rootDir,
      proofFile,
      domainPkg,
      sharedPkg,
      extractedCache
    )
  );
};

const readPkgVersion = (req: NodeJS.Require, pkgJsonId: string): string => {
  try {
    const resolved = req.resolve(pkgJsonId);
    const parsed = decodePackageJson(readFileSync(resolved, "utf-8"));

    return Option.isSome(parsed)
      ? (parsed.value.version ?? "unknown")
      : "unknown";
  } catch {
    return "missing";
  }
};

const readInstalledSolverVersions = (rootDir: string): string => {
  const domainManifest = path.join(rootDir, "packages/domain/package.json");

  if (!existsSync(domainManifest)) {
    return "missing";
  }

  const domainReq = createRequire(domainManifest);

  const alchemyVersion = readPkgVersion(
    domainReq,
    "@alchemy.run/domain/package.json"
  );

  const effectVersion = readPkgVersion(domainReq, "effect/package.json");
  const vitestVersion = readPkgVersion(domainReq, "vitest/package.json");
  let z3Version = "missing";

  try {
    const alchemyManifest = domainReq.resolve(
      "@alchemy.run/domain/package.json"
    );

    const alchemyReq = createRequire(alchemyManifest);
    z3Version = readPkgVersion(alchemyReq, "z3-solver/package.json");
  } catch {
    z3Version = "missing";
  }

  return JSON.stringify({
    alchemy: alchemyVersion,
    effect: effectVersion,
    vitest: vitestVersion,
    z3: z3Version,
  });
};

const readNodeVersion = (): string => {
  const result = Bun.spawnSync(["node", "-v"], {
    stderr: "ignore",
    stdout: "pipe",
  });

  if (result.exitCode !== 0) {
    return "unknown";
  }

  return new TextDecoder().decode(result.stdout).trim();
};

const computeGlobalHash = (rootDir: string, nodeVersion: string): string => {
  const hasher = createHash("sha256");
  hasher.update(`schema:${String(CACHE_SCHEMA_VERSION)}\n`);
  hasher.update(`node:${nodeVersion}\n`);
  hasher.update(`deps:${readInstalledSolverVersions(rootDir)}\n`);

  for (const relPath of GLOBAL_INPUT_FILES) {
    const fullPath = path.join(rootDir, relPath);

    if (existsSync(fullPath)) {
      hasher.update(`file:${relPath}:${sha256Hex(readFileSync(fullPath))}\n`);
    } else {
      hasher.update(`file:${relPath}:missing\n`);
    }
  }

  return hasher.digest("hex");
};

export const buildProofFingerprints = (
  rootDir: string,
  nodeVersion: string = readNodeVersion()
): ProofFingerprints => {
  const globalHash = computeGlobalHash(rootDir, nodeVersion);
  const closures = computeProofClosures(rootDir);
  const fileHashCache = new Map<string, string>();
  const fingerprints: Record<string, string> = {};

  for (const closure of closures) {
    if (closure.fallbackFull) {
      continue;
    }

    const hasher = createHash("sha256");
    hasher.update(`global:${globalHash}\n`);

    for (const relPath of closure.dependencies) {
      let fileHash = fileHashCache.get(relPath);

      if (fileHash === undefined) {
        fileHash = sha256Hex(readFileSync(path.join(rootDir, relPath)));
        fileHashCache.set(relPath, fileHash);
      }

      hasher.update(`${relPath}:${fileHash}\n`);
    }

    fingerprints[closure.proofFile] = hasher.digest("hex");
  }

  return { closures, fingerprints, globalHash };
};

const resolveSelectedProofFiles = (
  allProofFiles: readonly string[],
  targetFiles: readonly string[]
): readonly string[] => {
  if (targetFiles.length === 0) {
    return allProofFiles;
  }

  const normalizedTargets = targetFiles.map((entry) =>
    normalizeRepoPath(entry).replace(/^\.\//u, "")
  );

  return allProofFiles.filter((proofFile) => {
    const relToDomain = proofFile.replace(/^packages\/domain\//u, "");

    return normalizedTargets.some(
      (target) =>
        proofFile === target ||
        relToDomain === target ||
        proofFile.includes(target)
    );
  });
};

export const planStaleProofs = (input: {
  readonly bypassCache: boolean;
  readonly cached: ProveCacheData | undefined;
  readonly closures: readonly ProofFileClosure[];
  readonly fingerprints: Readonly<Record<string, string>>;
  readonly globalHash: string;
  readonly targetFiles: readonly string[];
}): StaleProofPlan => {
  const {
    bypassCache,
    cached,
    closures,
    fingerprints,
    globalHash,
    targetFiles,
  } = input;

  if (bypassCache) {
    return {
      bypassCache: true,
      reason: "cache bypassed by flag or environment",
      runFiles: closures.map((item) => item.proofFile),
      skippedFiles: [],
    };
  }

  const selected = resolveSelectedProofFiles(
    closures.map((item) => item.proofFile),
    targetFiles
  );

  const selectedSet = new Set(selected);

  const fallback = closures.find(
    (item) => selectedSet.has(item.proofFile) && item.fallbackFull
  );

  if (fallback !== undefined) {
    return {
      bypassCache: true,
      reason: fallback.fallbackReason ?? "incomplete static closure",
      runFiles: selected,
      skippedFiles: [],
    };
  }

  const cacheValid =
    cached !== undefined &&
    cached.schemaVersion === CACHE_SCHEMA_VERSION &&
    cached.globalHash === globalHash;

  const runFiles: string[] = [];
  const skippedFiles: string[] = [];

  for (const proofFile of selected) {
    const currentHash = fingerprints[proofFile];

    if (
      cacheValid &&
      currentHash !== undefined &&
      cached.files[proofFile] === currentHash
    ) {
      skippedFiles.push(proofFile);
    } else {
      runFiles.push(proofFile);
    }
  }

  return {
    bypassCache: false,
    reason: undefined,
    runFiles,
    skippedFiles,
  };
};

const readProveCache = (cachePath: string): ProveCacheData | undefined => {
  if (!existsSync(cachePath)) {
    return undefined;
  }

  const parsed = decodeCacheFile(readFileSync(cachePath, "utf-8"));

  return Option.isSome(parsed) ? parsed.value : undefined;
};

const writeProveCache = (cachePath: string, data: ProveCacheData): void => {
  mkdirSync(path.dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
};

const runVitestProofs = async (
  domainDir: string,
  args: readonly string[]
): Promise<number> => {
  const vitestBin = path.join(domainDir, "node_modules/.bin/vitest");

  const child = Bun.spawn([vitestBin, "run", "--dir", "prove", ...args], {
    cwd: domainDir,
    stderr: "inherit",
    stdin: "inherit",
    stdout: "inherit",
  });

  return await child.exited;
};

const persistPassingCache = (input: {
  readonly cached: ProveCacheData | undefined;
  readonly cachePath: string;
  readonly fingerprints: Readonly<Record<string, string>>;
  readonly globalHash: string;
  readonly runFiles: readonly string[];
}): void => {
  const { cached, cachePath, fingerprints, globalHash, runFiles } = input;

  const nextFiles: Record<string, string> =
    cached !== undefined &&
    cached.schemaVersion === CACHE_SCHEMA_VERSION &&
    cached.globalHash === globalHash
      ? { ...cached.files }
      : {};

  for (const proofFile of runFiles) {
    const fingerprint = fingerprints[proofFile];

    if (fingerprint !== undefined) {
      nextFiles[proofFile] = fingerprint;
    }
  }

  writeProveCache(cachePath, {
    files: nextFiles,
    globalHash,
    schemaVersion: CACHE_SCHEMA_VERSION,
  });
};

const runUncachedProofs = async (
  domainDir: string,
  workerArgs: readonly string[],
  parsed: ParsedProveArgs,
  reason?: string
): Promise<void> => {
  if (reason !== undefined) {
    process.stdout.write(`[prove] running uncached (${reason})\n`);
  }

  process.exitCode = await runVitestProofs(domainDir, [
    ...workerArgs,
    ...parsed.passthroughArgs,
    ...parsed.targetFiles,
  ]);
};

const main = async (): Promise<void> => {
  const parsed = parseProveCliArgs(process.argv.slice(2));
  const noCache = parsed.noCache || process.env["PEAL_PROVE_NO_CACHE"] === "1";

  const workers = resolveProveWorkers();

  const workerArgs = parsed.maxWorkersPassed
    ? []
    : [`--maxWorkers=${String(workers)}`];

  const domainDir = path.join(REPO_ROOT, "packages/domain");

  if (parsed.bypassCache) {
    await runUncachedProofs(domainDir, workerArgs, parsed);

    return;
  }

  const cachePath = path.join(REPO_ROOT, CACHE_RELATIVE_PATH);

  const { closures, fingerprints, globalHash } =
    buildProofFingerprints(REPO_ROOT);

  const cached = noCache ? undefined : readProveCache(cachePath);

  const plan = planStaleProofs({
    bypassCache: noCache,
    cached,
    closures,
    fingerprints,
    globalHash,
    targetFiles: parsed.targetFiles,
  });

  if (plan.bypassCache) {
    await runUncachedProofs(
      domainDir,
      workerArgs,
      parsed,
      plan.reason ?? "bypass"
    );

    return;
  }

  if (plan.runFiles.length === 0) {
    process.stdout.write(
      `[prove] cache hit: ${String(plan.skippedFiles.length)}/${String(plan.skippedFiles.length)} proof files unchanged\n`
    );

    return;
  }

  process.stdout.write(
    `[prove] running ${String(plan.runFiles.length)} stale proof file(s), skipping ${String(plan.skippedFiles.length)} cached (maxWorkers=${String(workers)})\n`
  );

  const runArgs = plan.runFiles.map((file) =>
    file.replace(/^packages\/domain\//u, "")
  );

  const exitCode = await runVitestProofs(domainDir, [
    ...workerArgs,
    ...parsed.passthroughArgs,
    ...runArgs,
  ]);

  if (exitCode !== 0) {
    process.exitCode = exitCode;

    return;
  }

  persistPassingCache({
    cached,
    cachePath,
    fingerprints,
    globalHash,
    runFiles: plan.runFiles,
  });
};

if (import.meta.main) {
  await main();
}

// Runs workspace tests under `bun test --parallel --isolate --randomize` with
// LPT duration-balanced sharding (scripts/test-shards.ts) and optional local
// throwaway tmpfs Postgres for `peal-server` when `PEAL_TEST_DATABASE_URL` is
// not already provided.
//
// Usage:
//   bun scripts/run-tests.ts --group=unit --shard=1/2 --timings=.github/ci-test-timings.json
//   bun scripts/run-tests.ts --group=server --shard=1/4
//   bun scripts/run-tests.ts --group=prove --shard=1/2
//   bun scripts/run-tests.ts --projects=peal-domain-shared,peal-server
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { loadWorkspaceGraph } from "./ci-plan.ts";
import type { TestGroup } from "./test-shards.ts";
import {
  balanceShards,
  classifyTestFile,
  decodeTimings,
  discoverTestFiles,
  testGroups,
  verifyShardCoverage,
} from "./test-shards.ts";

interface ShardSpec {
  readonly index: number;
  readonly total: number;
}

const repoRoot = path.join(import.meta.dirname, "..");

const flagValue = (prefix: string): string | undefined =>
  process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);

const isTestGroup = (value: string): value is TestGroup =>
  testGroups.some((group) => group === value);

const parseShard = (spec: string): ShardSpec => {
  const parts = spec.split("/");
  const index = Number(parts[0]);
  const total = Number(parts[1]);

  if (
    parts.length !== 2 ||
    !Number.isInteger(index) ||
    !Number.isInteger(total) ||
    index < 1 ||
    index > total
  ) {
    throw new Error(
      `Invalid --shard value "${spec}". Expected i/N (e.g. 1/4).`
    );
  }

  return { index, total };
};

const docker = (args: readonly string[], timeout = 120_000): string =>
  execFileSync("docker", [...args], {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
  }).trim();

/**
 * Starts a fast throwaway tmpfs `postgres:17-alpine` container for local
 * `peal-server` test runs when `PEAL_TEST_DATABASE_URL` is not provided.
 * Returns the connection URL and cleanup callback, or undefined when Docker
 * is unavailable.
 */
const startLocalPostgres = ():
  | { readonly cleanup: () => void; readonly url: string }
  | undefined => {
  try {
    docker(["info", "--format", "{{.ServerVersion}}"], 20_000);
  } catch {
    return undefined;
  }

  const name = `peal-bun-test-pg-${process.pid}`;
  const password = "synthetic-test-password";

  docker([
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "--tmpfs",
    "/var/lib/postgresql/data:rw,size=512m",
    "-e",
    `POSTGRES_PASSWORD=${password}`,
    "-p",
    "127.0.0.1::5432",
    "postgres:17-alpine",
    "-c",
    "fsync=off",
    "-c",
    "full_page_writes=off",
    "-c",
    "synchronous_commit=off",
  ]);

  const cleanup = () => {
    try {
      docker(["rm", "-f", "-v", name], 30_000);
    } catch {
      // Container already removed.
    }
  };

  try {
    const port = docker(["port", name, "5432/tcp"])
      .split("\n")[0]
      ?.split(":")
      .at(-1);

    for (let tries = 0; ; tries += 1) {
      try {
        docker([
          "exec",
          name,
          "pg_isready",
          "-h",
          "127.0.0.1",
          "-U",
          "postgres",
        ]);
        break;
      } catch (error) {
        if (tries > 120) {
          throw error;
        }

        execFileSync("sleep", ["0.25"]);
      }
    }

    return {
      cleanup,
      url: `postgres://postgres:${password}@127.0.0.1:${port}/postgres`,
    };
  } catch (error) {
    cleanup();
    throw error;
  }
};

const selectFiles = async (): Promise<readonly string[]> => {
  const allFiles = await discoverTestFiles(repoRoot);
  const groupArg = flagValue("--group=");
  const projectsArg = flagValue("--projects=");

  let filtered = allFiles;

  if (groupArg !== undefined) {
    if (!isTestGroup(groupArg)) {
      throw new Error(
        `Unknown --group="${groupArg}". Expected one of: ${testGroups.join(", ")}`
      );
    }

    filtered = filtered.filter((file) => classifyTestFile(file) === groupArg);
  }

  if (projectsArg !== undefined && projectsArg.trim() !== "") {
    const wanted = new Set(
      projectsArg
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry !== "")
    );

    const graph = await loadWorkspaceGraph();

    const roots = [...wanted].flatMap((name) => {
      const root = graph.get(name)?.root;

      return root === undefined ? [] : [root];
    });

    filtered = filtered.filter((file) =>
      roots.some((root) => file.startsWith(`${root}/`))
    );
  }

  return filtered;
};

const loadTimings = async (
  basePath: string,
  extraDir?: string
): Promise<Readonly<Record<string, number>>> => {
  const merged = new Map<string, number>();
  const baseFile = Bun.file(basePath);

  if (await baseFile.exists()) {
    for (const [file, duration] of Object.entries(
      decodeTimings(await baseFile.text()).files
    )) {
      merged.set(file, duration);
    }
  }

  if (extraDir !== undefined) {
    try {
      for await (const entry of new Bun.Glob("*.json").scan({
        cwd: extraDir,
      })) {
        const text = await Bun.file(path.join(extraDir, entry)).text();

        for (const [file, duration] of Object.entries(
          decodeTimings(text).files
        )) {
          merged.set(file, duration);
        }
      }
    } catch {
      // Extra timings directory is optional (absent on cold cache).
    }
  }

  return Object.fromEntries(merged);
};

const assertExactPartition = (
  candidates: readonly string[],
  shards: readonly (readonly string[])[]
): void => {
  const coverage = verifyShardCoverage(candidates, shards);

  if (
    coverage.missing.length +
      coverage.duplicates.length +
      coverage.extra.length >
    0
  ) {
    throw new Error(
      `Shard partition invalid: missing=${coverage.missing.length} duplicates=${coverage.duplicates.length} extra=${coverage.extra.length}`
    );
  }
};

const main = async (): Promise<void> => {
  const timingsPath =
    flagValue("--timings=") ??
    path.join(repoRoot, ".github", "ci-test-timings.json");

  const timingsDir = flagValue("--timings-dir=");
  const writeTimings = flagValue("--write-timings=");

  const updateTimings =
    process.argv.includes("--update-timings") || writeTimings !== undefined;

  const shardArg = flagValue("--shard=");
  const workersArg = flagValue("--parallel=");

  const timings = await loadTimings(timingsPath, timingsDir);
  const candidates = await selectFiles();

  let assigned = candidates;

  if (shardArg !== undefined) {
    const { index, total } = parseShard(shardArg);
    const shards = balanceShards(candidates, total, timings);
    assertExactPartition(candidates, shards);

    assigned = shards[index - 1] ?? [];

    process.stderr.write(
      `Shard ${index}/${total}: running ${assigned.length} of ${candidates.length} test files (partition verified)\n`
    );
  }

  if (assigned.length === 0) {
    process.stderr.write("No test files matched selection.\n");

    return;
  }

  const needsPostgres =
    assigned.some((file) => file.startsWith("packages/peal-server/")) &&
    (process.env["PEAL_TEST_DATABASE_URL"] ?? "") === "";

  const localPg = needsPostgres ? startLocalPostgres() : undefined;
  const env = { ...process.env };

  if (localPg !== undefined) {
    env["PEAL_TEST_DATABASE_URL"] = localPg.url;
  }

  const parallelFlag =
    workersArg === undefined ? "--parallel" : `--parallel=${workersArg}`;

  const outputTimingsPath = writeTimings ?? timingsPath;
  const hasTimingsFile = await Bun.file(outputTimingsPath).exists();

  const bunTestBin = existsSync("/usr/local/bin/bun-canary")
    ? "/usr/local/bin/bun-canary"
    : process.execPath;

  const args = [
    bunTestBin,
    "test",
    parallelFlag,
    "--isolate",
    "--randomize",
    "--timeout=30000",
    ...(hasTimingsFile || updateTimings
      ? [`--timings=${outputTimingsPath}`]
      : []),
    ...(updateTimings ? ["--update-timings"] : []),
    ...assigned,
  ];

  try {
    const result = Bun.spawnSync(args, {
      cwd: repoRoot,
      env,
      stderr: "inherit",
      stdout: "inherit",
    });

    process.exitCode = result.exitCode;
  } finally {
    localPg?.cleanup();
  }
};

if (import.meta.main) {
  await main();
}

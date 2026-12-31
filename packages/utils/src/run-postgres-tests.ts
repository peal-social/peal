// Runs every test that needs a live PostgreSQL 18, for CI and `bun run verify`.
// The files are found from what they read, so a new one cannot be left out, and a
// skipped test fails the run: without a database these tests skip and look green.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  POSTGRES_URL_VARIABLE,
  WORKER_DATABASES_VARIABLE,
  withWorkerDatabases,
} from "./lib/postgres-workers.ts";
import { REPO_ROOT } from "./lib/repo.ts";

/** Test files that run at the same time, each in a process with a database of its own. */
const TEST_PROCESSES = 4;

/** Tests that name the variable to check this tooling, and never connect. */
const TOOLING_TESTS = "packages/utils/";

/**
 * The test files that read the database address, themselves or through a helper
 * under `test/`. `sources` maps each TypeScript file under a `test/` to its text.
 */
export const selectPostgresTests = (
  sources: ReadonlyMap<string, string>
): readonly string[] => {
  const markers = new Set([POSTGRES_URL_VARIABLE]);
  const found = new Set<string>();
  let before = -1;

  // A helper may read the address through another helper, so repeat until nothing is added.
  while (found.size > before) {
    before = found.size;

    for (const [file, source] of sources) {
      if (
        !found.has(file) &&
        [...markers].some((mark) => source.includes(mark))
      ) {
        found.add(file);

        if (!file.endsWith(".test.ts")) {
          markers.add(`/${path.basename(file)}"`);
        }
      }
    }
  }

  return [...found].filter((file) => file.endsWith(".test.ts")).toSorted();
};

export const findPostgresTests = (
  rootDir: string = REPO_ROOT
): readonly string[] => {
  const sources = new Map<string, string>();

  for (const file of new Bun.Glob("packages/*/test/**/*.ts").scanSync(
    rootDir
  )) {
    if (!file.startsWith(TOOLING_TESTS)) {
      sources.set(file, readFileSync(path.join(rootDir, file), "utf-8"));
    }
  }

  return selectPostgresTests(sources);
};

/** The files of a JUnit report that hold a skipped test, with how many each skipped. */
export const skippedByFile = (junit: string): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>();

  for (const match of junit.matchAll(
    /<testcase [^>]*\bfile="(?<file>[^"]*)"[^>]*[^/]>\s*<skipped/gu
  )) {
    const file = match.groups?.["file"] ?? "unknown file";
    counts.set(file, (counts.get(file) ?? 0) + 1);
  }

  return counts;
};

const main = async (): Promise<number> => {
  const postgresUrl = (process.env[POSTGRES_URL_VARIABLE] ?? "").trim();

  if (postgresUrl.length === 0) {
    console.error(
      `${POSTGRES_URL_VARIABLE} is not set: these tests need a live PostgreSQL 18.`
    );

    return 1;
  }

  const discovered = findPostgresTests();

  if (discovered.length === 0) {
    console.error("Found no test that reads the PostgreSQL address.");

    return 1;
  }

  // Start the longest suite first so other workers finish the rest in parallel.
  const longest = "packages/server/test/double-fire-postgres.test.ts";

  const files = discovered.includes(longest)
    ? [longest, ...discovered.filter((file) => file !== longest)]
    : discovered;

  const reportDir = mkdtempSync(path.join(os.tmpdir(), "peal-postgres-tests-"));
  const report = path.join(reportDir, "junit.xml");

  try {
    const exitCode = await withWorkerDatabases(
      postgresUrl,
      TEST_PROCESSES,
      async (databases) =>
        await Bun.spawn(
          [
            "bun",
            "test",
            `--parallel=${String(TEST_PROCESSES)}`,
            "--preload",
            "./packages/utils/src/postgres-worker-preload.ts",
            "--preload",
            "./packages/utils/src/test-preload.ts",
            "--reporter=junit",
            `--reporter-outfile=${report}`,
            ...files.map((file) => `./${file}`),
          ],
          {
            cwd: REPO_ROOT,
            env: {
              ...process.env,
              [WORKER_DATABASES_VARIABLE]: databases.join(","),
            },
            stderr: "inherit",
            stdout: "inherit",
          }
        ).exited
    );

    if (exitCode !== 0) {
      return exitCode;
    }

    const skipped = skippedByFile(readFileSync(report, "utf-8"));

    for (const [file, count] of skipped) {
      console.error(`SKIPPED ${String(count)} in ${file}`);
    }

    if (skipped.size > 0) {
      console.error("A test was skipped although PostgreSQL is available.");

      return 1;
    }

    console.log(
      `Ran ${String(files.length)} PostgreSQL test files, none skipped.`
    );

    return 0;
  } finally {
    rmSync(reportDir, { force: true, recursive: true });
  }
};

if (import.meta.main) {
  process.exitCode = await main();
}

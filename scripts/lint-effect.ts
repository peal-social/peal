// Lints and formats the packages built on Alchemy and Effect
// (`alchemyPackages` in oxfmt.config.ts) as Alchemy's own repository does:
// Oxlint with Effect's rules (oxlint.effect.config.ts) and native `bun fmt`
// with Alchemy's settings (oxfmt.effect.config.ts).
//
// Oxlint runs in bounded-memory batches (`server`, `ui`, `web`, `domain`,
// `stacks`) instead of linting all 3,175 files in one tsgolint process (which
// peaked at 9.4 GB RSS and hung runners). Pass `--batch=<name>` to run one
// batch in a parallel CI shard, `--projects=<csv>` to narrow a PR batch to the
// affected package folders, `--format-only` to format without linting, or
// `--skip-format` when formatting ran in its own step.
import path from "node:path";

import { alchemyPackages } from "../oxfmt.config.ts";
import { loadWorkspaceGraph } from "./ci-plan.ts";

const root = path.join(import.meta.dirname, "..");
const bin = (name: string) => path.join(root, "node_modules", ".bin", name);
const fix = process.argv.includes("--fix");
const formatOnly = process.argv.includes("--format-only");
const skipFormat = process.argv.includes("--skip-format");

const batchArg = process.argv
  .find((arg) => arg.startsWith("--batch="))
  ?.slice("--batch=".length);

const projectsArg = process.argv
  .find((arg) => arg.startsWith("--projects="))
  ?.slice("--projects=".length);

// `packages/peal-domain/**` → `packages/peal-domain`.
const folders = alchemyPackages.map((pattern) =>
  pattern.replace(/\/\*\*$/u, "")
);

const batches = {
  domain: [
    "packages/peal-domain",
    "packages/peal-ai",
    "packages/peal-contract",
    "packages/peal-mcp",
    "packages/peal-cli",
  ],
  server: ["packages/peal-server"],
  stacks: folders.filter(
    (folder) =>
      folder === "packages/peal-stacks" ||
      folder.startsWith("packages/peal-stacks/")
  ),
  ui: ["packages/peal-ui"],
  web: ["packages/peal-web"],
} satisfies Readonly<Record<string, readonly string[]>>;

const isBatchName = (value: string): value is keyof typeof batches =>
  Object.hasOwn(batches, value);

const covered = new Set(Object.values(batches).flat());
const uncovered = folders.filter((folder) => !covered.has(folder));

if (uncovered.length > 0) {
  process.stderr.write(
    `scripts/lint-effect.ts: alchemyPackages not assigned to a lint batch: ${uncovered.join(", ")}\n`
  );
  process.exit(1);
}

const run = (command: readonly string[]): boolean =>
  Bun.spawnSync([...command], {
    cwd: root,
    stderr: "inherit",
    stdout: "inherit",
  }).exitCode === 0;

/**
 * Resolves `--projects=<csv>` to workspace root paths once before linting.
 */
const resolveAffectedRoots = async (
  projectsCsv: string | undefined
): Promise<readonly string[] | undefined> => {
  if (projectsCsv === undefined || projectsCsv.trim() === "") {
    return undefined;
  }

  const wanted = new Set(
    projectsCsv
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry !== "")
  );

  if (wanted.size === 0) {
    return [];
  }

  const graph = await loadWorkspaceGraph();

  return [...wanted].flatMap((name) => {
    const projectRoot = graph.get(name)?.root;

    return projectRoot === undefined ? [] : [projectRoot];
  });
};

/**
 * Narrows a batch's folders to only the affected workspace roots on PRs,
 * expanding `packages/peal-domain` to individual affected domain packages so
 * touching one domain package never lints all 18.
 */
const narrowTargets = (
  batchFolders: readonly string[],
  affectedRoots: readonly string[] | undefined
): readonly string[] => {
  if (affectedRoots === undefined) {
    return batchFolders;
  }

  return [
    ...new Set(
      affectedRoots.filter((projectRoot) =>
        batchFolders.some(
          (folder) =>
            projectRoot === folder || projectRoot.startsWith(`${folder}/`)
        )
      )
    ),
  ].toSorted();
};

const lintBatch = (
  name: string,
  affectedRoots: readonly string[] | undefined
): boolean => {
  if (!isBatchName(name)) {
    process.stderr.write(
      `Unknown lint-effect batch "${name}". Expected one of: ${Object.keys(batches).join(", ")}\n`
    );

    return false;
  }

  const targets = narrowTargets(batches[name], affectedRoots);

  if (targets.length === 0) {
    return true;
  }

  return run([
    bin("oxlint"),
    "-c",
    "oxlint.effect.config.ts",
    "--deny-warnings",
    ...(fix ? ["--fix"] : []),
    ...targets,
  ]);
};

const formatted =
  skipFormat ||
  run([
    "bun",
    "fmt",
    "--no-script",
    "--config=oxfmt.effect.config.ts",
    ...(fix ? [] : ["--check"]),
    ...folders,
  ]);

if (formatOnly) {
  process.exitCode = formatted ? 0 : 1;
} else {
  // The Effect rules exist only in the patched Oxlint.
  const patched = run(["bun", "scripts/patch-typescript.ts", "--strict"]);
  const affectedRoots = await resolveAffectedRoots(projectsArg);

  const selectedBatches =
    batchArg === undefined ? Object.keys(batches) : [batchArg];

  let linted = patched;

  for (const name of selectedBatches) {
    if (!lintBatch(name, affectedRoots)) {
      linted = false;
    }
  }

  process.exitCode = formatted && linted ? 0 : 1;
}

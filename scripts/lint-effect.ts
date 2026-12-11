// Lints and formats the packages built on Alchemy and Effect
// (`alchemyPackages` in oxfmt.config.ts) as Alchemy's own repository does:
// Oxlint with Effect's rules (oxlint.effect.config.ts) and native `bun fmt`
// with Alchemy's settings (oxfmt.effect.config.ts).
//
// Oxlint's type-aware rules, Effect's among them, run on tsrs, the Rust
// TypeScript that `@effect/tsgo` ships patched with Effect's rules
// (`effect-tsgo --tsrs-lint oxlint`): one process lints every package in a
// fraction of the time and memory tsgolint took in five batches. Pass
// `--projects=<csv>` to narrow a PR's lint to the affected package folders,
// `--format-only` to format without linting, or `--skip-format` when
// formatting ran in its own step.
import path from "node:path";

import { alchemyPackages } from "../oxfmt.config.ts";
import { loadWorkspaceGraph } from "./ci-plan.ts";

const root = path.join(import.meta.dirname, "..");
const bin = (name: string) => path.join(root, "node_modules", ".bin", name);
const fix = process.argv.includes("--fix");
const formatOnly = process.argv.includes("--format-only");
const skipFormat = process.argv.includes("--skip-format");

const projectsArg = process.argv
  .find((arg) => arg.startsWith("--projects="))
  ?.slice("--projects=".length);

// `packages/peal-domain/**` → `packages/peal-domain`.
const folders = alchemyPackages.map((pattern) =>
  pattern.replace(/\/\*\*$/u, "")
);

/**
 * The command that lints `targets` with the Effect rules: Oxlint through
 * `effect-tsgo`, its type-aware rules on tsrs. Also used by hk-staged.ts.
 */
export const effectLintCommand = (
  targets: readonly string[],
  options: { readonly fix: boolean }
): readonly string[] => [
  bin("effect-tsgo"),
  "--tsrs-lint",
  "oxlint",
  "-c",
  "oxlint.effect.config.ts",
  "--deny-warnings",
  ...(options.fix ? ["--fix"] : []),
  ...targets,
];

const run = (command: readonly string[]): boolean =>
  Bun.spawnSync([...command], {
    cwd: root,
    stderr: "inherit",
    stdout: "inherit",
  }).exitCode === 0;

/**
 * The folders a PR's `--projects=<csv>` reaches: the affected workspace
 * roots under `alchemyPackages`, so touching one domain package never lints
 * all of them. Every folder without `--projects`.
 */
const lintTargets = async (
  projectsCsv: string | undefined
): Promise<readonly string[]> => {
  if (projectsCsv === undefined || projectsCsv.trim() === "") {
    return folders;
  }

  const wanted = new Set(
    projectsCsv
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry !== "")
  );

  const graph = await loadWorkspaceGraph();

  const roots = [...wanted].flatMap((name) => {
    const projectRoot = graph.get(name)?.root;

    return projectRoot === undefined ? [] : [projectRoot];
  });

  return [
    ...new Set(
      roots.filter((projectRoot) =>
        folders.some(
          (folder) =>
            projectRoot === folder || projectRoot.startsWith(`${folder}/`)
        )
      )
    ),
  ].toSorted();
};

if (import.meta.main) {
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
    const targets = await lintTargets(projectsArg);

    const linted =
      targets.length === 0 || run(effectLintCommand(targets, { fix }));

    process.exitCode = formatted && linted ? 0 : 1;
  }
}

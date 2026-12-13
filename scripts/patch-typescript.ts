// Patches the workspace's TypeScript, tsrs and Oxlint with Effect's language
// service (effect-tsgo patch), so tsrs, tsc and the editor report Effect's
// diagnostics, and Oxlint runs the `effecttsgo` rules of
// oxlint.effect.config.ts.
//
// @effect/tsgo ships a build for each TypeScript, tsrs, Oxlint and tsgolint
// version it supports, and refuses any other. On install (the root package's
// prepare) a refusal is a warning, so `bun install` still works; with
// --strict (bun run typecheck, bun run check) it fails, so no check passes
// without the diagnostics.
import path from "node:path";

const strict = process.argv.includes("--strict");

const patcher = path.join(
  import.meta.dirname,
  "..",
  "node_modules",
  ".bin",
  "effect-tsgo"
);

const { exitCode } = Bun.spawnSync(
  [patcher, "patch", "--typescript", "--tsrs", "--oxlint"],
  {
    stderr: "inherit",
    stdout: "inherit",
  }
);

if (exitCode !== 0) {
  const message = [
    "Effect's language service could not patch TypeScript, tsrs or Oxlint: the installed @effect/tsgo has no build for this TypeScript, tsrs, oxlint or oxlint-tsgolint version.",
    "Move typescript, tsrs, oxlint, oxlint-tsgolint and @effect/tsgo together, to versions @effect/tsgo's README lists as supported (Dependabot's typescript group does), then run bun install.",
    strict
      ? "bun run typecheck and bun run check fail until then."
      : "Until then tsrs, tsc and the editor run without Effect's diagnostics, and bun run typecheck and bun run check fail.",
  ].join("\n");

  process.stderr.write(`\n${strict ? "error" : "warning"}: ${message}\n\n`);
  process.exitCode = strict ? 1 : 0;
}

// Install git hooks automatically on local `bun install` so both contributors
// and coding agents run the `hk.pkl` pre-commit and pre-push checks without
// relying on manual instructions.
if (!strict && process.env["CI"] === undefined) {
  const hk = Bun.which("hk");

  if (hk === null) {
    process.stderr.write(
      "note: install `hk` (https://hk.jdx.dev) and run `hk install` to enable local pre-commit and pre-push hooks.\n"
    );
  } else {
    Bun.spawnSync([hk, "install"], {
      cwd: path.join(import.meta.dirname, ".."),
      stderr: "pipe",
      stdout: "pipe",
    });
  }
}

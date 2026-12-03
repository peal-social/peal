// Lints and formats the packages built on Alchemy and Effect
// (`alchemyPackages` in oxfmt.config.ts) as Alchemy's own repository does:
// Oxlint with Effect's rules (oxlint.effect.config.ts) and oxfmt with
// Alchemy's settings (oxfmt.effect.config.ts). Ultracite's check leaves those
// packages out. `bun run check` runs it; `bun run fix` runs it with --fix,
// which applies the formatter and the fixes Oxlint marks safe (the Effect
// rules' suggestions are applied by hand: `--fix-suggestions` on a file).
import path from "node:path";

import { alchemyPackages } from "../oxfmt.config.ts";

const root = path.join(import.meta.dirname, "..");
const bin = (name: string) => path.join(root, "node_modules", ".bin", name);
const fix = process.argv.includes("--fix");

// `packages/peal-domain/**` → `packages/peal-domain`.
const folders = alchemyPackages.map((pattern) =>
  pattern.replace(/\/\*\*$/u, "")
);

const run = (command: readonly string[]): boolean =>
  Bun.spawnSync([...command], {
    cwd: root,
    stderr: "inherit",
    stdout: "inherit",
  }).exitCode === 0;

// The Effect rules exist only in the patched Oxlint.
const patched = run(["bun", "scripts/patch-typescript.ts", "--strict"]);

const formatted =
  patched &&
  run([
    bin("oxfmt"),
    "-c",
    "oxfmt.effect.config.ts",
    ...(fix ? [] : ["--check"]),
    ...folders,
  ]);

const linted =
  patched &&
  run([
    bin("oxlint"),
    "-c",
    "oxlint.effect.config.ts",
    "--deny-warnings",
    ...(fix ? ["--fix"] : []),
    ...folders,
  ]);

process.exitCode = patched && formatted && linted ? 0 : 1;

// Bun preload plugin for zero-disk-write mutation testing.
// Overrides a single target TypeScript module in memory from `PEAL_MUTANT_CONTENT_FILE`
// so repository source files are NEVER modified on disk (safe under SIGKILL and parallel workers).
import { readFileSync } from "node:fs";

import { plugin } from "bun";

const targetFile = process.env["PEAL_MUTANT_FILE"];
const contentFile = process.env["PEAL_MUTANT_CONTENT_FILE"];

const escapeRegExp = (value: string): string =>
  value.replaceAll(/[.*+?^$()|[\]\\{}]/gu, String.raw`\$&`);

if (
  targetFile !== undefined &&
  targetFile.length > 0 &&
  contentFile !== undefined &&
  contentFile.length > 0
) {
  const escaped = escapeRegExp(targetFile);
  const filter = new RegExp(`^${escaped}$`, "u");

  plugin({
    name: "peal-mutant-override",
    setup(build) {
      build.onLoad({ filter }, () => ({
        contents: readFileSync(contentFile, "utf-8"),
        loader: "ts",
      }));
    },
  });
}

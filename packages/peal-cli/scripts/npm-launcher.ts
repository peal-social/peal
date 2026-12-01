// Compiles the `peal` npm package's command (npm/bin.ts, the launcher on
// Effect) into one JavaScript file for Node.js, Effect bundled in, with its
// shebang: what scripts/npm.ts puts at bin/peal.js.
//
//   bun scripts/npm-launcher.ts --out <file>
import { execFileSync } from "node:child_process";
import { chmodSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { out: { type: "string" } } });
if (values.out === undefined) {
  throw new Error("Usage: bun scripts/npm-launcher.ts --out <file>");
}
const out = path.resolve(values.out);
const root = path.join(import.meta.dirname, "..");

execFileSync(
  "bun",
  [
    "build",
    "--target=node",
    "--format=esm",
    "--minify",
    "--banner",
    "#!/usr/bin/env node",
    "--outfile",
    out,
    path.join(root, "npm", "bin.ts"),
  ],
  { cwd: root, stdio: ["ignore", "ignore", "inherit"] }
);
chmodSync(out, 0o755);
process.stdout.write(`${out}\n`);

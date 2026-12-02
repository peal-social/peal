// Typechecks the run (`src/`) once `@distilled.cloud/n8n` is installed;
// until then it says so and checks nothing (scripts/sdk.ts).
import { spawnSync } from "node:child_process";
import path from "node:path";

import { sdk, sdkInstalled } from "./sdk.ts";

const packageRoot = path.resolve(import.meta.dirname, "..");

if (sdkInstalled()) {
  const result = spawnSync(
    path.join(packageRoot, "node_modules/.bin/tsc"),
    ["--noEmit", "-p", path.join(packageRoot, "src")],
    { stdio: "inherit" }
  );

  process.exitCode = result.status ?? 1;
} else {
  process.stdout.write(`src/ not typechecked: ${sdk} is not installed.\n`);
}

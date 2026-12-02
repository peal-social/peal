// Typechecks the end-to-end run (`e2e/`) with the workspace's TypeScript,
// as the domain models it imports need, once `@distilled.cloud/n8n` is
// installed: until distilled's registry serves it at the pinned commit
// (`e2e/run.mts`), it says so and checks nothing.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const sdk = "@distilled.cloud/n8n";
const packageRoot = path.resolve(import.meta.dirname, "..");

const installed = (): boolean => {
  try {
    createRequire(path.join(packageRoot, "e2e", "run.mts")).resolve(sdk);

    return true;
  } catch {
    return false;
  }
};

if (installed()) {
  const result = spawnSync(
    path.resolve(packageRoot, "../../node_modules/.bin/tsc"),
    ["--noEmit", "-p", path.join(packageRoot, "e2e")],
    { stdio: "inherit" }
  );

  process.exitCode = result.status ?? 1;
} else {
  process.stdout.write(`e2e/ not typechecked: ${sdk} is not installed.\n`);
}

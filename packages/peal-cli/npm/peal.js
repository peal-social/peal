#!/usr/bin/env node
// The `peal` npm package's command: it runs the executable of this system,
// which npm installs from one of the package's optional dependencies,
// @peal-social/peal-<os>-<arch> (the release's own executable, unchanged),
// and passes on its arguments, its input and output, and its exit code.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";

const require = createRequire(import.meta.url);

const executables = {
  "darwin-arm64": "peal",
  "darwin-x64": "peal",
  "linux-arm64": "peal",
  "linux-x64": "peal",
  "win32-x64": "peal.exe",
};

const platform = `${process.platform}-${process.arch}`;
const name = executables[platform];

const fail = (message) => {
  process.stderr.write(
    `peal: ${message}\nOther ways to install it: https://docs.peal.social/developers/cli#install\n`
  );
  process.exit(1);
};

if (name === undefined) {
  fail(`no executable for ${platform}; the releases have macOS, Linux and Windows ones, x64 and arm64.`);
}

let executable = "";
try {
  executable = path.join(
    path.dirname(require.resolve(`@peal-social/peal-${platform}/package.json`)),
    "bin",
    name
  );
} catch {
  fail(
    `@peal-social/peal-${platform}, which holds the executable for this system, is not installed: install peal again without --omit=optional or --no-optional.`
  );
}

const run = spawnSync(executable, process.argv.slice(2), { stdio: "inherit" });

if (run.error !== undefined) {
  fail(`could not run ${executable}: ${run.error.message}`);
}
if (run.signal !== null) {
  process.kill(process.pid, run.signal);
}
process.exit(run.status ?? 1);

// Runs the browser verification suite with cached app build + replay-masking check in parallel.
// `replay-masking.browser.ts` bundles `PostHogClient.ts` directly with `Bun.build` and does not
// read `packages/app/dist`, so it can safely overlap `vp run --cache -F @peal/app build`.
import { existsSync } from "node:fs";
import path from "node:path";

import { spawnCapture } from "./lib/async.ts";
import { REPO_ROOT } from "./lib/repo.ts";

const runParallelPrep = async (): Promise<boolean> => {
  const distIndex = path.join(
    REPO_ROOT,
    "packages",
    "app",
    "dist",
    "index.html"
  );

  const cacheFlag = existsSync(distIndex) ? "--cache" : "--no-cache";

  const [buildResult, replayResult] = await Promise.all([
    spawnCapture({
      cmd: ["vp", "run", cacheFlag, "-F", "@peal/app", "build"],
      cwd: REPO_ROOT,
      env: process.env,
    }),
    spawnCapture({
      cmd: ["bun", "test", "./packages/e2e/test/replay-masking.browser.ts"],
      cwd: REPO_ROOT,
      env: process.env,
    }),
  ]);

  if (buildResult.exitCode !== 0) {
    process.stderr.write(
      `\n--- [tear-browser] FAILED: @peal/app build ---\n${buildResult.output}\n`
    );
  }

  if (replayResult.exitCode !== 0) {
    process.stderr.write(
      `\n--- [tear-browser] FAILED: replay-masking.browser.ts ---\n${replayResult.output}\n`
    );
  }

  return buildResult.exitCode === 0 && replayResult.exitCode === 0;
};

const runBrowserModel = (): number => {
  const tearBin = path.join(REPO_ROOT, "node_modules", ".bin", "tear");

  const tearResult = Bun.spawnSync(
    [
      tearBin,
      "test",
      "packages/e2e/test/app-browser.system.ts",
      "--runs",
      "10",
      "--fixed",
    ],
    {
      cwd: REPO_ROOT,
      stderr: "inherit",
      stdout: "inherit",
    }
  );

  return tearResult.exitCode ?? 1;
};

const main = async (): Promise<void> => {
  const startedAt = performance.now();
  const prepOk = await runParallelPrep();

  if (!prepOk) {
    process.exitCode = 1;

    return;
  }

  const exitCode = runBrowserModel();
  const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);

  if (exitCode !== 0) {
    process.stderr.write(`[tear-browser] failed in ${elapsed}s\n`);
    process.exitCode = exitCode;

    return;
  }

  process.stdout.write(`[tear-browser] passed in ${elapsed}s\n`);
};

if (import.meta.main) {
  await main();
}

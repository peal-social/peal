import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { keptBuildCache, pruneScript } from "../src/Docker/ServerPrune.ts";

// A server's disk filled with each deploy's build cache and the images a
// new load left without a tag (13.7 GB of cache on the sandbox's 38 GB on
// 2026-12-01). A deploy ends by pruning both on the server's engine,
// bounded; the script runs here against a stand-in `docker` that logs what
// it is asked.

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const run = (refuses: string | undefined = undefined) => {
  const folder = mkdtempSync(join(tmpdir(), "peal-server-prune-"));
  folders.push(folder);
  const log = join(folder, "calls");
  const docker = join(folder, "docker");
  writeFileSync(
    docker,
    [
      "#!/bin/bash",
      `echo "$*" >> ${JSON.stringify(log)}`,
      refuses === undefined ? "" : `case "$*" in *${refuses}*) exit 125;; esac`,
      "",
    ].join("\n"),
  );
  chmodSync(docker, 0o755);
  execFileSync("/bin/bash", ["-c", pruneScript], {
    env: { PATH: `${folder}:/usr/bin:/bin`, TARGET: "peal-sandbox", KEEP_CACHE: keptBuildCache },
  });
  return readFileSync(log, "utf8").trim().split("\n");
};

describe("a server's prune after a deploy", () => {
  it("keeps the newest build cache up to its bound and drops the images nothing names", () => {
    expect(run()).toEqual([
      `--context peal-sandbox builder prune --force --max-used-space ${keptBuildCache}`,
      "--context peal-sandbox image prune --force",
    ]);
  });

  it("never prunes an image a tag names or a container uses, nor anything but the server's engine", () => {
    for (const call of run()) {
      expect(call.startsWith("--context peal-sandbox ")).toBe(true);
      expect(call).not.toMatch(/--all|\s-a\b|system prune|volume/u);
    }
  });

  it("falls back to the older bound's name on a client that has not the newer", () => {
    expect(run("max-used-space")).toContain(`--context peal-sandbox builder prune --force --keep-storage ${keptBuildCache}`);
  });
});

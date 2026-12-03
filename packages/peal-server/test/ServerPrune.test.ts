import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { keptBuildCache, ownRepositories, pruneScript } from "../src/Docker/ServerPrune.ts";

// A server's disk filled with each deploy's build cache and the images a
// new load left without a tag (13.7 GB of cache on the sandbox's 38 GB on
// 2026-12-01). Then the bound freed nothing: BuildKit counts only the cache
// no image holds, and every deploy left its images tagged (9 runner and 3
// runtime images). A deploy ends by removing the old tags, then pruning the
// cache and the untagged images on the server's engine; the script runs
// here against a stand-in `docker` that logs what it is asked and answers
// with a server's listings.

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const runner = "app-runnersrunnerimage-sandbox-mkql";
const runtime = "app-runtimeimage-sandbox-4ptf";

/** What the stand-in answers: `image ls` lines (created, repository, tag), the services' images, the containers' images. */
interface Server {
  readonly images: ReadonlyArray<readonly [string, string, string]>;
  readonly services: ReadonlyArray<string>;
  readonly containers: ReadonlyArray<string>;
  readonly refuses?: string;
}

const empty: Server = { images: [], services: [], containers: [] };

const run = (server: Server = empty) => {
  const folder = mkdtempSync(join(tmpdir(), "peal-server-prune-"));
  folders.push(folder);
  const log = join(folder, "calls");
  const answer = (name: string, lines: ReadonlyArray<string>) => {
    const file = join(folder, name);
    writeFileSync(file, lines.map((line) => `${line}\n`).join(""));
    return JSON.stringify(file);
  };
  const docker = join(folder, "docker");
  writeFileSync(
    docker,
    [
      "#!/bin/bash",
      `echo "$*" >> ${JSON.stringify(log)}`,
      server.refuses === undefined ? "" : `case "$*" in *"${server.refuses}"*) exit 125;; esac`,
      'case "$3 $4" in',
      `  "service ls") cat ${answer("services", server.services)};;`,
      `  "ps --all") cat ${answer(
        "ids",
        server.containers.map((_, index) => `c${index}`),
      )};;`,
      `  "container inspect") cat ${answer("containers", server.containers)};;`,
      `  "image ls") cat ${answer(
        "images",
        server.images.map((line) => line.join("\t")),
      )};;`,
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(docker, 0o755);
  execFileSync("/bin/bash", ["-c", pruneScript], {
    env: {
      PATH: `${folder}:/usr/bin:/bin`,
      TARGET: "peal-sandbox",
      KEEP_CACHE: keptBuildCache,
      OWN_REPOSITORIES: ownRepositories("App"),
    },
  });
  return readFileSync(log, "utf8").trim().split("\n");
};

const removed = (calls: ReadonlyArray<string>) =>
  calls
    .filter((call) => call.includes(" image rm "))
    .map((call) => call.replace("--context peal-sandbox image rm ", ""));

describe("a server's prune after a deploy", () => {
  it("removes the old tags first, then keeps the newest build cache up to its bound and drops the images nothing names", () => {
    expect(run().filter((call) => !/ (service ls|ps --all|image ls)/u.test(call))).toEqual([
      `--context peal-sandbox builder prune --force --max-used-space ${keptBuildCache}`,
      "--context peal-sandbox image prune --force",
    ]);
  });

  it("keeps the two newest tags, what a service names and what a container was made from; removes the rest", () => {
    const calls = run({
      images: [
        ["2026-12-01 15:28:31 +0200 EET", runner, "5d1d"],
        ["2026-12-01 14:36:08 +0200 EET", runner, "4e61"],
        ["2026-12-01 13:16:35 +0200 EET", runner, "1cc1"],
        ["2026-12-01 00:11:29 +0200 EET", runner, "c41c"],
        ["2026-11-30 17:33:12 +0200 EET", runner, "47ab"],
        ["2026-12-01 15:22:31 +0200 EET", runtime, "eff1"],
        ["2026-11-30 23:13:42 +0200 EET", runtime, "aa2b"],
        ["2026-11-30 17:33:10 +0200 EET", runtime, "4f24"],
      ],
      services: [`${runner}:5d1d@sha256:synthetic`],
      containers: [`${runner}:5d1d`, `${runner}:1cc1`, `${runtime}:aa2b`],
    });
    // The runners: 5d1d in service, 4e61 the rollback's, 1cc1 a stopped task's.
    // The runtime: no service names it (the Api's bundle is built over it): eff1 and aa2b are the newest.
    expect(removed(calls).toSorted()).toEqual(
      [`${runner}:47ab`, `${runner}:c41c`, `${runtime}:4f24`].toSorted(),
    );
    // Before the cache, which the old tags held.
    expect(calls.findIndex((call) => call.includes(" image rm "))).toBeLessThan(
      calls.findIndex((call) => call.includes("builder prune")),
    );
  });

  it("never names an image of a repository the stage does not build, nor an untagged one", () => {
    const calls = run({
      images: [
        ["2026-12-01 15:00:00 +0200 EET", "axllent/mailpit", "v1"],
        ["2026-11-30 15:00:00 +0200 EET", "axllent/mailpit", "v0"],
        ["2026-11-29 15:00:00 +0200 EET", "axllent/mailpit", "old"],
        ["2026-12-01 15:00:00 +0200 EET", "peal-door", "c98d"],
        ["2026-11-30 15:00:00 +0200 EET", "peal-door", "ebc8"],
        ["2026-11-29 15:00:00 +0200 EET", "peal-door", "0a1b"],
        ["2026-11-29 15:00:00 +0200 EET", "app-door-unused", "x"],
        ["2026-11-29 15:00:00 +0200 EET", runner, "<none>"],
      ],
      services: [],
      containers: ["peal-door:c98d"],
    });
    expect(removed(calls)).toEqual(["peal-door:0a1b"]);
  });

  it("goes on when the engine refuses to remove a tag", () => {
    const calls = run({
      images: [
        ["2026-12-01 15:00:00 +0200 EET", runner, "a"],
        ["2026-11-30 15:00:00 +0200 EET", runner, "b"],
        ["2026-11-29 15:00:00 +0200 EET", runner, "c"],
        ["2026-11-28 15:00:00 +0200 EET", runner, "d"],
      ],
      services: [`${runner}:a`],
      containers: [],
      refuses: "image rm",
    });
    expect(removed(calls)).toEqual([`${runner}:c`, `${runner}:d`]);
    expect(calls.at(-1)).toBe("--context peal-sandbox image prune --force");
  });

  it("never forces, prunes all, or touches volumes, nor anything but the server's engine", () => {
    for (const call of run({ images: [], services: [], containers: ["x:y"] })) {
      expect(call.startsWith("--context peal-sandbox ")).toBe(true);
      expect(call).not.toMatch(
        /prune.*(--all|\s-a\b)|image rm .*(-f\b|--force)|system prune|volume|container (rm|prune)/u,
      );
    }
  });

  it("falls back to the older bound's name on a client that has not the newer", () => {
    expect(run({ ...empty, refuses: "max-used-space" })).toContain(
      `--context peal-sandbox builder prune --force --keep-storage ${keptBuildCache}`,
    );
  });

  it("names the stack's own repositories and Peal's", () => {
    expect(ownRepositories("App")).toBe("^(app|peal)-");
  });
});

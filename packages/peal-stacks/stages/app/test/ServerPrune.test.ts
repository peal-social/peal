import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { shipScript } from "peal-server/Docker/ShippedImage";
import {
  keepRepositories,
  keptBuildCache,
  ownRepositories,
  pruneScript,
} from "../src/ServerPrune.ts";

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

/** What the stand-in answers: `image ls` lines (created, repository, tag), the services' images, the containers' images, and exited Swarm task containers (created, service, id). */
interface Server {
  readonly images: ReadonlyArray<readonly [string, string, string]>;
  readonly services: ReadonlyArray<string>;
  readonly containers: ReadonlyArray<string>;
  readonly exitedSwarmTasks?: ReadonlyArray<readonly [string, string, string]>;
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
      '  "ps --all")',
      '    case "$*" in',
      `      *"label=com.docker.swarm.task.id"*) cat ${answer(
        "exited-tasks",
        (server.exitedSwarmTasks ?? []).map((line) => line.join("\t")),
      )};;`,
      `      *) cat ${answer("containers", server.containers)};;`,
      "    esac;;",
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
      KEEP_REPOSITORIES: keepRepositories,
      TASK_HISTORY_LIMIT: "2",
    },
  });
  return readFileSync(log, "utf8").trim().split("\n");
};

const removed = (calls: ReadonlyArray<string>) =>
  calls
    .values()
    .filter((call) => call.includes(" image rm "))
    .map((call) => call.replace("--context peal-sandbox image rm ", ""))
    .toArray();

const removedContainers = (calls: ReadonlyArray<string>) =>
  calls
    .values()
    .filter((call) => call.startsWith("--context peal-sandbox rm "))
    .map((call) => call.replace("--context peal-sandbox rm ", ""))
    .toArray();

describe("a server's prune after a deploy", () => {
  it("caps swarm task history, removes the old tags first, then keeps the newest build cache up to its bound and drops the images nothing names", () => {
    expect(run().filter((call) => !/ (service ls|ps --all|image ls)/u.test(call))).toEqual([
      "--context peal-sandbox swarm update --task-history-limit 2",
      `--context peal-sandbox builder prune --force --max-used-space ${keptBuildCache}`,
      "--context peal-sandbox image prune --force",
    ]);
  });

  it("reaps excess exited Swarm task containers beyond one per service before listing used images", () => {
    const calls = run({
      images: [],
      services: [],
      containers: [],
      exitedSwarmTasks: [
        ["2026-12-05 13:02:07 +0000 UTC", "app-blog-sandbox", "newest-blog"],
        ["2026-12-05 11:59:13 +0000 UTC", "app-blog-sandbox", "old-blog-1"],
        ["2026-12-04 21:31:31 +0000 UTC", "app-blog-sandbox", "old-blog-2"],
        ["2026-12-05 12:59:09 +0000 UTC", "app-web-sandbox", "newest-web"],
        ["2026-12-04 21:35:06 +0000 UTC", "app-web-sandbox", "old-web-1"],
      ],
    });
    expect(removedContainers(calls).toSorted()).toEqual(
      ["old-blog-1", "old-blog-2", "old-web-1"].toSorted(),
    );
    expect(calls.findIndex((call) => call.includes(" rm "))).toBeLessThan(
      calls.findIndex((call) => call.includes("service ls")),
    );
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

  it("removes retired own repositories, keeps sibling uptime images, and never names third-party or untagged images", () => {
    const calls = run({
      images: [
        ["2026-12-01 15:00:00 +0200 EET", "axllent/mailpit", "v1"],
        ["2026-11-30 15:00:00 +0200 EET", "axllent/mailpit", "v0"],
        ["2026-11-29 15:00:00 +0200 EET", "axllent/mailpit", "old"],
        ["2026-12-01 15:00:00 +0200 EET", "peal-door", "c98d"],
        ["2026-11-30 15:00:00 +0200 EET", "peal-door", "ebc8"],
        ["2026-11-29 15:00:00 +0200 EET", "peal-door", "0a1b"],
        ["2026-12-01 15:00:00 +0200 EET", "peal-uptime-status", "1096"],
        ["2026-11-29 15:00:00 +0200 EET", "app-door-unused", "x"],
        ["2026-11-29 15:00:00 +0200 EET", "peal-sandbox-blogimage", "retired"],
        ["2026-11-29 15:00:00 +0200 EET", runner, "<none>"],
      ],
      services: [],
      containers: ["peal-door:c98d"],
    });
    expect(removed(calls).toSorted()).toEqual(
      ["app-door-unused:x", "peal-door:0a1b", "peal-sandbox-blogimage:retired"].toSorted(),
    );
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
    for (const call of run({
      images: [],
      services: [],
      containers: ["x:y"],
      exitedSwarmTasks: [
        ["2026-12-05 13:02:07 +0000 UTC", "app-web", "keep"],
        ["2026-12-04 13:02:07 +0000 UTC", "app-web", "drop"],
      ],
    })) {
      expect(call.startsWith("--context peal-sandbox ")).toBe(true);
      expect(call).not.toMatch(
        /prune.*(--all|\s-a\b)|(image )?rm .*(-f\b|--force|-v\b|--volumes)|system prune|volume|container prune/u,
      );
    }
  });

  it("falls back to the older bound's name on a client that has not the newer", () => {
    expect(run({ ...empty, refuses: "max-used-space" })).toContain(
      `--context peal-sandbox builder prune --force --keep-storage ${keptBuildCache}`,
    );
  });
});

// Two big loads sent together over production's SSH tunnel broke (a broken
// pipe after 13 minutes, then containerd refusing to commit a blob while
// two loads and the prune ran side by side, 2026-12-01). A deploy runs its
// commands at once, so each load into one engine, and the prune of that
// engine, takes the deploying machine's lock on the engine's context.
describe("what a deploy sends to one server's engine", () => {
  const runAsync = promisify(execFile);

  it("is loaded one image at a time, and never beside the engine's prune", async () => {
    const folder = mkdtempSync(join(tmpdir(), "peal-engine-lock-"));
    folders.push(folder);
    const log = join(folder, "calls");
    const busy = join(folder, "busy");
    const docker = join(folder, "docker");
    // A stand-in `docker` whose load and build-cache prune each take a second on the server's
    // engine: a call to that engine made while another of them runs is an overlap.
    writeFileSync(
      docker,
      [
        "#!/bin/bash",
        `seen() { ls ${JSON.stringify(busy)}.* 2>/dev/null | grep -v "\\.$$\\$"; }`,
        "others() { seen | grep -q .; }",
        // An overlap names the call's pid, the time and the busy markers it saw, so a failure in CI says what ran together.
        `overlap() { echo "overlap: $* (pid $$ at $(date +%T.%N) saw $(seen | sed 's/.*busy\\.//' | tr '\\n' ' '))" >> ${JSON.stringify(log)}; }`,
        'if [ "$1" = --context ]; then',
        '  if others; then overlap "$@"; fi',
        '  if [ "$3" = load ] || [ "$3" = builder ]; then',
        `    touch ${JSON.stringify(busy)}.$$; sleep 1`,
        '    if others; then overlap "$@"; fi',
        `    rm -f ${JSON.stringify(busy)}.$$`,
        "  fi",
        "fi",
        `echo "$*" >> ${JSON.stringify(log)}`,
        'if [ "$1" = image ] && [ "$2" = inspect ]; then echo "[\\"sha256:$PEAL_SHIP_IMAGE\\"] {}"; exit 0; fi',
        'if [ "$3" = image ] && [ "$4" = inspect ]; then exit 1; fi',
        'if [ "$1" = save ]; then echo synthetic-archive; fi',
        'if [ "$3" = load ]; then cat > /dev/null; fi',
        "exit 0",
        "",
      ].join("\n"),
    );
    chmodSync(docker, 0o755);
    const base = { PATH: `${folder}:/usr/bin:/bin`, TMPDIR: folder };
    const ship = (image: string) =>
      runAsync("/bin/bash", ["-c", shipScript], {
        env: {
          ...base,
          PEAL_SHIP_IMAGE: image,
          PEAL_SHIP_TARGET: "peal-production",
          PEAL_SHIP_PLATFORM: "",
          PEAL_SHIP_DOCKERFILE: "/repo/packages/peal-docker/blog.Dockerfile",
          PEAL_SHIP_CONTEXT: "/repo/",
          PEAL_SHIP_OPTIONS: "",
          PEAL_SHIP_ARGS: "",
        },
      });
    const prune = runAsync("/bin/bash", ["-c", pruneScript], {
      env: {
        ...base,
        TARGET: "peal-production",
        KEEP_CACHE: "2gb",
        OWN_REPOSITORIES: "^(app|peal)-",
      },
    });
    const ran = await Promise.all([
      ship("peal-production-blogimage:0123456789abcdef"),
      ship("peal-production-docsserverimage:fedcba9876543210"),
      prune,
    ]);
    const calls = readFileSync(log, "utf8").trim().split("\n");
    // What a failure shows: every call in order, and each script's waits for the lock.
    const story = [...calls, ...ran.map(({ stderr }) => stderr.trim())].join("\n");
    // Each load once, counted apart from the stand-in's `overlap: …` lines, which end the same way.
    expect(
      calls.filter((call) => call === "--context peal-production load"),
      story,
    ).toHaveLength(2);
    expect(
      calls.filter((call) => call.startsWith("overlap")),
      story,
    ).toEqual([]);
  }, 30_000);
});

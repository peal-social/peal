import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { pruneScript } from "../src/Docker/ServerPrune.ts";
import { shipProps, shipScript } from "../src/Docker/ShippedImage.ts";
import { steadyBuild } from "../src/Docker/SteadyBuild.ts";

// An image a server's stage runs is built on the deploying machine and
// sent to the server's engine: the 4 GB sandbox could not build the web
// app's and the site's beside its running stack. The script that sends it
// runs here against a stand-in `docker`, which logs what it is asked and
// answers each engine's view of the image's content: its layers and its
// configuration. Ids are not compared: an image's id moved on every build,
// even a cache hit, and it differs between engines that store it apart.

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const builtHere = '["sha256:synthetic-layer"] {"Cmd":["node","server.js"]}';

const run = (onServer: string | undefined, settings: Readonly<Record<string, string>> = {}) => {
  const folder = mkdtempSync(join(tmpdir(), "peal-shipped-image-"));
  folders.push(folder);
  const log = join(folder, "calls");
  const docker = join(folder, "docker");
  writeFileSync(
    docker,
    [
      "#!/bin/bash",
      `echo "$*" >> ${JSON.stringify(log)}`,
      'if [ "$1" = image ] && [ "$2" = inspect ]; then',
      `  echo ${JSON.stringify(builtHere)}; exit 0`,
      "fi",
      'if [ "$3" = image ] && [ "$4" = inspect ]; then',
      onServer === undefined ? "  exit 1" : `  echo ${JSON.stringify(onServer)}; exit 0`,
      "fi",
      'if [ "$1" = save ]; then echo synthetic-archive; fi',
      'if [ "$3" = load ]; then cat > /dev/null; fi',
      "",
    ].join("\n"),
  );
  chmodSync(docker, 0o755);
  execFileSync("/bin/bash", ["-c", shipScript], {
    env: {
      PATH: `${folder}:/usr/bin:/bin`,
      PEAL_SHIP_IMAGE: "peal-sandbox-webimage:0123456789abcdef",
      PEAL_SHIP_TARGET: "peal-sandbox",
      PEAL_SHIP_PLATFORM: "",
      PEAL_SHIP_DOCKERFILE: "/repo/packages/peal-docker/web.Dockerfile",
      PEAL_SHIP_CONTEXT: "/repo/",
      PEAL_SHIP_OPTIONS: "--provenance=false",
      PEAL_SHIP_ARGS: "",
      ...settings,
    },
  });
  return readFileSync(log, "utf8").trim().split("\n");
};

describe("an image built here for a server's engine", () => {
  it("is built here, then saved and loaded into the server's engine when the server has not that build", () => {
    const calls = run(undefined);
    expect(calls[0]).toBe(
      "build --provenance=false --tag peal-sandbox-webimage:0123456789abcdef --file /repo/packages/peal-docker/web.Dockerfile /repo/",
    );
    expect(calls).toContain("save peal-sandbox-webimage:0123456789abcdef");
    expect(calls).toContain("--context peal-sandbox load");
  });

  it("is loaded again when the server holds other content under its name", () => {
    expect(run('["sha256:synthetic-older-layer"] {"Cmd":["node","server.js"]}')).toContain(
      "--context peal-sandbox load",
    );
    expect(run('["sha256:synthetic-layer"] {"Cmd":["node","other.js"]}')).toContain(
      "--context peal-sandbox load",
    );
  });

  it("is not sent again when the server holds the same content, whatever its id", () => {
    const calls = run(builtHere);
    expect(calls.filter((call) => call.startsWith("save") || call.endsWith("load"))).toEqual([]);
  });
});

describe("the build a server's stage runs here", () => {
  it("is for the server's platform, with each option, and each build argument read from its variable", () => {
    const [build] = run(builtHere, {
      PEAL_SHIP_PLATFORM: "linux/amd64",
      PEAL_SHIP_OPTIONS: "--build-context\nsite=/repo/site\n--provenance=false",
      PEAL_SHIP_ARGS: "DOCS_SITE_URL SITE_URL",
      SITE_URL: "https://site.example.test",
      DOCS_SITE_URL: "https://docs.example.test",
    });
    expect(build).toBe(
      "build --platform linux/amd64 --build-context site=/repo/site --provenance=false --build-arg DOCS_SITE_URL --build-arg SITE_URL --tag peal-sandbox-webimage:0123456789abcdef --file /repo/packages/peal-docker/web.Dockerfile /repo/",
    );
  });
});

// The web app's image took two deploys to settle after a new commit (the
// sandbox, 2026-12-01): `Docker.Image`'s plan builds the image again and
// compares ids, and the second build's id moved, so the second deploy
// updated the image, sent it again and rolled the service. The shipping
// command's plan compares its props alone: what the image is built from,
// never what a build gave. Same props, no change: one deploy settles it.
describe("what decides that a server's image is built and sent again", () => {
  const props = {
    tag: "0123456789abcdef",
    build: {
      context: "/repo/",
      dockerfile: "/repo/web.Dockerfile",
      args: { SITE_URL: "https://site.example.test" },
    },
  };

  it("is the same for the same sources, settings and server: a second plan sees nothing to do", () => {
    expect(
      shipProps("peal-sandbox-webimage:0123456789abcdef", props, "peal-sandbox", "linux/amd64"),
    ).toEqual(
      shipProps("peal-sandbox-webimage:0123456789abcdef", props, "peal-sandbox", "linux/amd64"),
    );
  });

  it("holds nothing a build produces, only what the image is built from", () => {
    const shipped = shipProps(
      "peal-sandbox-webimage:0123456789abcdef",
      props,
      "peal-sandbox",
      "linux/amd64",
    );
    expect(Object.keys(shipped.env).toSorted()).toEqual([
      "PEAL_SHIP_ARGS",
      "PEAL_SHIP_CONTEXT",
      "PEAL_SHIP_DOCKERFILE",
      "PEAL_SHIP_IMAGE",
      "PEAL_SHIP_OPTIONS",
      "PEAL_SHIP_PLATFORM",
      "PEAL_SHIP_TARGET",
      "SITE_URL",
    ]);
    expect(shipped.memo).toEqual({ include: [] });
    expect(JSON.stringify(shipped)).not.toMatch(/sha256:|IMAGE_ID/u);
  });

  it("changes with the sources' tag, a build argument or the server", () => {
    const base = shipProps(
      "peal-sandbox-webimage:0123456789abcdef",
      props,
      "peal-sandbox",
      "linux/amd64",
    );
    expect(
      shipProps("peal-sandbox-webimage:fedcba9876543210", props, "peal-sandbox", "linux/amd64"),
    ).not.toEqual(base);
    expect(
      shipProps(
        "peal-sandbox-webimage:0123456789abcdef",
        { ...props, build: { ...props.build, args: { SITE_URL: "https://other.example.test" } } },
        "peal-sandbox",
        "linux/amd64",
      ),
    ).not.toEqual(base);
    expect(
      shipProps("peal-sandbox-webimage:0123456789abcdef", props, "peal-production", "linux/amd64"),
    ).not.toEqual(base);
  });
});

describe("an image a stage builds", () => {
  it("is built without a provenance attestation, whose build time gave a cache hit a new id on every deploy", () => {
    expect(steadyBuild(["--build-context", "a=/b"])).toEqual([
      "--build-context",
      "a=/b",
      "--provenance=false",
    ]);
    expect(steadyBuild()).toEqual(["--provenance=false"]);
  });

  it.each([
    "src/Docker/Postgres.ts",
    "src/Docker/Runtime.ts",
    "src/Docker/ShippedImage.ts",
    "../peal-stacks/app/src/Door.ts",
    "../peal-stacks/app/src/Tunnel.ts",
    "../peal-stacks/app/src/Collector.ts",
  ])("is built steadily in %s", (file) => {
    const source = readFileSync(join(new URL("..", import.meta.url).pathname, file), "utf8");
    const images = source.split("Docker.Image(").length - 1;
    expect(images).toBeGreaterThan(0);
    expect(source.split("steadyBuild(").length - 1).toBeGreaterThanOrEqual(images);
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

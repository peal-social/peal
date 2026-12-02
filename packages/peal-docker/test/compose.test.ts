// The rules the development stack and the images keep, checked without
// Docker: ports on 127.0.0.1 only, exact image versions, no image mounts, a
// health check on every service, and images on the workspace's Bun and Node
// versions that run without privileges.
import { readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const read = (...segments: readonly string[]): string =>
  readFileSync(path.join(import.meta.dirname, ...segments), "utf-8");

// Short volume syntax is a string; the long syntax, image mounts included, is
// an object.
const Mount = Schema.Struct({ source: Schema.String, type: Schema.String });

const isMount = Schema.is(Mount);

const Volume = Schema.Union([Schema.String, Mount]);

const ServiceSchema = Schema.Struct({
  build: Schema.optionalKey(
    Schema.Struct({
      args: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
      dockerfile: Schema.String,
    })
  ),
  command: Schema.optionalKey(Schema.Array(Schema.String)),
  depends_on: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Struct({ condition: Schema.String }))
  ),
  // `NAME:` with no value passes NAME through from Compose's environment.
  environment: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.NullOr(Schema.String))
  ),
  healthcheck: Schema.optionalKey(
    Schema.Struct({ test: Schema.NonEmptyArray(Schema.String) })
  ),
  image: Schema.String,
  network_mode: Schema.optionalKey(Schema.String),
  networks: Schema.optionalKey(Schema.Array(Schema.String)),
  profiles: Schema.optionalKey(Schema.Array(Schema.String)),
  ports: Schema.optionalKey(Schema.Array(Schema.String)),
  read_only: Schema.optionalKey(Schema.Boolean),
  restart: Schema.optionalKey(Schema.String),
  security_opt: Schema.optionalKey(Schema.Array(Schema.String)),
  shm_size: Schema.optionalKey(Schema.String),
  stop_grace_period: Schema.optionalKey(Schema.String),
  volumes: Schema.optionalKey(Schema.Array(Volume)),
});

type Service = typeof ServiceSchema.Type;

const Compose = Schema.Struct({
  networks: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({ internal: Schema.optionalKey(Schema.Boolean) })
    )
  ),
  services: Schema.Record(Schema.String, ServiceSchema),
});

const composeOf = (file: string) =>
  Schema.decodeUnknownSync(Compose)(
    // Merge keys share settings between services.
    parse(read("..", file), { merge: true })
  );

const servicesOf = (file: string): [string, Service][] =>
  Object.entries(composeOf(file).services);

const development = servicesOf("compose.yaml");

// An exact version: a tag with a digit in it, never a moving name like latest.
const isPinned = (image: string): boolean => {
  const tag = image.split("@").at(0)?.split(":").at(1) ?? "";

  return /\d/u.test(tag) && !tag.startsWith("latest");
};

// A tag for reading, then the digest that fixes the bytes.
const isPinnedByDigest = (image: string): boolean =>
  /^[^@\s]+:[^@\s]+@sha256:[\da-f]{64}$/u.test(image);

// Docker mounts an image's files when it creates the container, and not
// again when the daemon restarts: the container then restarts on an empty
// folder (Engine 29.9, both architectures).
const mountedImages = (service: Service): string[] =>
  (service.volumes ?? [])
    .filter(isMount)
    .filter((mount) => mount.type === "image")
    .map((mount) => mount.source);

const publicPorts = (service: Service): string[] =>
  (service.ports ?? []).filter((port) => !port.startsWith("127.0.0.1:"));

const healthTest = (service: Service): string | undefined =>
  service.healthcheck?.test.at(0);

describe("compose.yaml", () => {
  it("defines services", () => {
    expect(development.length).toBeGreaterThan(0);
  });

  it.each(development)("%s pins an exact image version", (_name, service) => {
    expect(service.image).toSatisfy(isPinned);
  });

  it.each(development)("%s mounts no image", (_name, service) => {
    expect(mountedImages(service)).toStrictEqual([]);
  });

  it.each(development)(
    "%s publishes ports on 127.0.0.1 only",
    (_name, service) => {
      expect(publicPorts(service)).toStrictEqual([]);
    }
  );

  it.each(development)("%s has a health check", (_name, service) => {
    expect(healthTest(service)).toMatch(/^CMD(?:-SHELL)?$/u);
  });

  // Several runs of the server's tests share it, each holding up to about
  // 80 connections: past the limit, Postgres refuses the next.
  it("lets Postgres hold the connections of several test runs", () => {
    const postgres = development.find(([name]) => name === "postgres")?.[1];

    expect(postgres?.command).toStrictEqual([
      "postgres",
      "-c",
      "max_connections=400",
    ]);
  });
});

const bunVersion = read("..", "..", "..", ".bun-version").trim();

// The Node version CI runs, which builds and runs the web app: every job
// sets it up through the workspace's setup action.
const nodeVersion =
  /node-version: (?<version>\S+)/u.exec(
    read("..", "..", "..", ".github", "actions", "setup", "action.yml")
  )?.groups?.["version"] ?? "";

const dockerfiles = [
  "web.Dockerfile",
  "static.Dockerfile",
  "docs.Dockerfile",
  "blog.Dockerfile",
  "postgres.Dockerfile",
];

const instructionsOf =
  (dockerfile: string) =>
  (keyword: string): string[] =>
    dockerfile
      .split("\n")
      .filter((line) => line.startsWith(`${keyword} `))
      .map((line) => line.slice(keyword.length + 1).trim());

const basesOf = (file: string): string[] =>
  instructionsOf(read("..", file))("FROM").map(
    (from) => from.split(" ").at(0) ?? ""
  );

describe.each(dockerfiles)("%s", (file) => {
  const dockerfile = read("..", file);
  const instructions = instructionsOf(dockerfile);
  const bases = basesOf(file);

  it("pins its base images by digest", () => {
    expect(bases.length).toBeGreaterThan(0);

    expect(bases.filter((base) => !isPinnedByDigest(base))).toStrictEqual([]);
  });

  // COPY --from=<image> brings files from an image, as FROM does.
  it("pins the images it copies from by digest", () => {
    const stages = new Set(
      instructions("FROM").flatMap((from) => {
        const alias = / AS (?<alias>\S+)$/iu.exec(from)?.groups?.["alias"];

        return alias === undefined ? [] : [alias];
      })
    );

    const copied = instructions("COPY").flatMap((copy) => {
      const source = /--from=(?<source>\S+)/u.exec(copy)?.groups?.["source"];

      return source === undefined || stages.has(source) ? [] : [source];
    });

    expect(copied.filter((image) => !isPinnedByDigest(image))).toStrictEqual(
      []
    );
  });

  it("pins its BuildKit frontend by digest", () => {
    const syntax = dockerfile.split("\n").at(0) ?? "";

    expect(syntax.replace("# syntax=", "")).toSatisfy(isPinnedByDigest);
  });

  it("uses the workspace's Bun and CI's Node", () => {
    const runtimes = bases.filter((base) => /^(?:oven\/bun|node):/u.test(base));

    expect(
      runtimes.filter(
        (base) =>
          !base.startsWith(`oven/bun:${bunVersion}-`) &&
          !base.startsWith(`node:${nodeVersion}-`)
      )
    ).toStrictEqual([]);
  });
});

// Bun refuses to install a lockfile whose patches it cannot read, whatever
// workspace it installs.
describe("the images that install the workspace", () => {
  it.each(dockerfiles)("%s copies the patches with the lockfile", (file) => {
    const copies = instructionsOf(read("..", file))("COPY");

    expect(copies.filter((copy) => copy === "patches patches")).toHaveLength(
      copies.filter((copy) => copy === "package.json bun.lock ./").length
    );
  });
});

// Postgres's entrypoint starts as root and drops to the postgres user itself.
describe.each(dockerfiles.filter((file) => file !== "postgres.Dockerfile"))(
  "%s",
  (file) => {
    it("runs as a user without privileges", () => {
      const user = instructionsOf(read("..", file))("USER").at(-1);

      expect(user).toBeDefined();

      expect(["root", "0"]).not.toContain(user);
    });
  }
);

describe("web.Dockerfile", () => {
  // The standalone server leaves .next/static out.
  it("copies Next's static files beside the server", () => {
    expect(
      instructionsOf(read("..", "web.Dockerfile"))("COPY").some((copy) =>
        copy.endsWith(" packages/peal-web/.next/static")
      )
    ).toBeTruthy();
  });
});

describe("docs.Dockerfile", () => {
  // The rate limit counts readers by the address serve.ts puts in
  // X-Forwarded-For, from the header the edge sets.
  it("loads serve.ts, which sets the reader's address, before the docs", () => {
    expect(instructionsOf(read("..", "docs.Dockerfile"))("CMD")).toStrictEqual([
      '["node", "--import", "./packages/peal-docs/serve.ts", "packages/peal-docs/dist/server/entry.mjs"]',
    ]);
  });
});

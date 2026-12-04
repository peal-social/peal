// The rules every image's Dockerfile keeps, checked without Docker: every
// image it builds on or copies from pinned by digest, the workspace's Bun
// and CI's Node, and the images built from the repository's sources run
// without privileges.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const read = (...segments: readonly string[]): string =>
  readFileSync(path.join(import.meta.dirname, ...segments), "utf-8");

// A tag for reading, then the digest that fixes the bytes.
const isPinnedByDigest = (image: string): boolean =>
  /^[^@\s]+:[^@\s]+@sha256:[\da-f]{64}$/u.test(image);

const bunVersion = read("..", "..", "..", ".bun-version").trim();

// The Node version CI runs, which builds and runs the web app: every job
// sets it up through the workspace's setup action.
const nodeVersion =
  /node-version: (?<version>\S+)/u.exec(
    read("..", "..", "..", ".github", "actions", "setup", "action.yml")
  )?.groups?.["version"] ?? "";

// Every Dockerfile here: the stacks build each one through Alchemy.
const dockerfiles = readdirSync(path.join(import.meta.dirname, ".."))
  .filter((file) => file.endsWith(".Dockerfile"))
  .toSorted();

// The images built from the repository's sources, the fronts.
const repositoryImages = [
  "web.Dockerfile",
  "static.Dockerfile",
  "docs.Dockerfile",
  "blog.Dockerfile",
];

// An image whose Dockerfile was text in TypeScript before it moved here
// keeps those bytes, which its tag hashes: a line added would roll its
// service. It names no BuildKit frontend.
const withoutFrontend = new Set([
  "door.Dockerfile",
  "uptime-caddy.Dockerfile",
  "uptime-gatus.Dockerfile",
]);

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

  it.skipIf(withoutFrontend.has(file))(
    "pins its BuildKit frontend by digest",
    () => {
      const syntax = dockerfile.split("\n").at(0) ?? "";

      expect(syntax.replace("# syntax=", "")).toSatisfy(isPinnedByDigest);
    }
  );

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

// The others run an upstream program as its image sets it up (Postgres's
// entrypoint drops to its own user).
describe.each(repositoryImages)("%s", (file) => {
  it("runs as a user without privileges", () => {
    const user = instructionsOf(read("..", file))("USER").at(-1);

    expect(user).toBeDefined();

    expect(["root", "0"]).not.toContain(user);
  });
});

describe("web.Dockerfile", () => {
  const webDockerfile = read("..", "web.Dockerfile");

  it("copies the Vite client bundle beside the server", () => {
    expect(
      instructionsOf(webDockerfile)("COPY").some((copy) =>
        copy.endsWith(" packages/peal-web/dist/client")
      )
    ).toBeTruthy();
  });

  it("uploads PostHog EU source maps only via BuildKit secret and deletes all .map files", () => {
    expect(webDockerfile).toContain(
      "--mount=type=secret,id=posthog_cli_api_key,required=false"
    );
    expect(webDockerfile).toContain(
      "SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt"
    );
    expect(webDockerfile).toContain(
      "find packages/peal-web/dist/client -name '*.map' -delete"
    );
    expect(webDockerfile).not.toMatch(/^(?:ARG|ENV)\s+POSTHOG_CLI_API_KEY\b/mu);

    const viteConfig = read("..", "..", "peal-web", "vite.config.ts");

    expect(viteConfig).toContain('sourcemap: "hidden"');
  });
});

describe("blog.Dockerfile and static.Dockerfile", () => {
  it("runs blog.Dockerfile through server/serve.ts and never bakes DB or S3 settings", () => {
    const blogDockerfile = read("..", "blog.Dockerfile");

    expect(instructionsOf(blogDockerfile)("CMD")).toStrictEqual([
      '["node", "packages/peal-blog/server/serve.ts"]',
    ]);
    expect(blogDockerfile).not.toMatch(
      /^(?:ARG|ENV)\s+(?:PG[A-Z_]*|S3_[A-Z_]*)\b/mu
    );
  });

  it("never passes DOCS_ASSISTANT_MODEL into static.Dockerfile", () => {
    const staticDockerfile = read("..", "static.Dockerfile");

    expect(
      [
        ...instructionsOf(staticDockerfile)("ARG"),
        ...instructionsOf(staticDockerfile)("ENV"),
      ].filter((line) => line.startsWith("DOCS_ASSISTANT_MODEL"))
    ).toStrictEqual([]);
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

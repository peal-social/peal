import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { runnerDockerfile, runtimeDockerfileText } from "../src/Docker/Runtime.ts";

// The image the Api and the runners run on carries sharp outside their
// bundles, at the versions this package installs. No image is built here.

const Manifest = Schema.Struct({
  version: Schema.optional(Schema.String),
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  optionalDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const readManifest = (path: string) => Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(readFileSync(path, "utf8"));

const ours = readManifest(new URL("../package.json", import.meta.url).pathname);
// sharp exports no `./package.json`: its manifest is two folders above its entry (`lib/index.js`).
const sharp = readManifest(join(dirname(createRequire(import.meta.url).resolve("sharp")), "..", "package.json"));

/** Every `name@version` a command names. */
const pinned = (command: string) => command.split(/[\s\\"=;)]+/u).filter((word) => /^@?[a-z0-9][\w./-]*@\d/u.test(word));

/** The packages the image names to install, the architectures' binaries included. */
const installed = (dockerfile: string) => {
  const start = dockerfile.indexOf("RUN case");
  return pinned(start < 0 ? "" : dockerfile.slice(start, dockerfile.indexOf("npm cache clean", start)));
};

/** The binaries the image installs on one architecture, as Docker names it (`TARGETARCH`). */
const binariesFor = (dockerfile: string, architecture: string) =>
  pinned(dockerfile.split("\n").find((line) => line.trim().startsWith(`${architecture})`)) ?? "");

describe("the runtime image", () => {
  it("installs sharp, pinned to the version the server depends on, with its binary and libvips for amd64 and arm64", () => {
    const dockerfile = runtimeDockerfileText();
    const packages = installed(dockerfile);
    expect(ours.dependencies?.["sharp"]).toBe(sharp.version);
    expect(packages).toContain(`sharp@${sharp.version}`);
    // Peal's servers are amd64; a developer's Apple machine builds arm64.
    expect(dockerfile).toContain("ARG TARGETARCH");
    for (const [architecture, platform] of [
      ["amd64", "x64"],
      ["arm64", "arm64"],
    ] as const) {
      expect(binariesFor(dockerfile, architecture)).toStrictEqual([
        `@img/sharp-linux-${platform}@${sharp.optionalDependencies?.[`@img/sharp-linux-${platform}`]}`,
        `@img/sharp-libvips-linux-${platform}@${sharp.optionalDependencies?.[`@img/sharp-libvips-linux-${platform}`]}`,
      ]);
    }
    // What sharp requires, each pinned, so the image does not move with their ranges.
    for (const name of Object.keys(sharp.dependencies ?? {})) {
      expect(packages.some((pinned) => pinned.startsWith(`${name}@`))).toBe(true);
    }
  });

  it("installs it under /app, beside the bundles, which the runners' image copies in after it", () => {
    const runner = runnerDockerfile();
    expect(runner.indexOf("npm install --prefix /app")).toBeGreaterThan(0);
    expect(runner.indexOf("npm install --prefix /app")).toBeLessThan(runner.indexOf("COPY *.mjs /app/"));
    expect(runner.trimEnd().endsWith('ENTRYPOINT ["node", "/app/runner.mjs"]')).toBe(true);
  });

  it("is not followed by any bundler: the server imports sharp by a name held in a variable", () => {
    const source = readFileSync(new URL("../src/Media/FileProbe.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/import\(\s*["']sharp["']\s*\)/u);
    expect(source).toMatch(/import\(imageLibrary\)/u);
  });
});

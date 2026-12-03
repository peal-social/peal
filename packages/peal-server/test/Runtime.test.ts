import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { budgetOf } from "../src/Docker/Memory.ts";
import { runnerDockerfile, runtimeDockerfileText } from "../src/Docker/Runtime.ts";
import { settingsOf } from "../src/Docker/Settings.ts";

// The image the Api and the runners run on carries sharp outside their
// bundles, at the versions this package installs. No image is built here.

const Manifest = Schema.Struct({
  version: Schema.optional(Schema.String),
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  optionalDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const readManifest = (path: string) =>
  Schema.decodeSync(Schema.fromJsonString(Manifest))(readFileSync(path, "utf8"));

const ours = readManifest(new URL("../package.json", import.meta.url).pathname);
// sharp exports no `./package.json`: its manifest is two folders above its entry (`lib/index.js`).
const sharp = readManifest(
  join(dirname(createRequire(import.meta.url).resolve("sharp")), "..", "package.json"),
);

/** Every `name@version` a command names. */
const pinned = (command: string) =>
  command.split(/[\s\\"=;)]+/u).filter((word) => /^@?[a-z0-9][\w./-]*@\d/u.test(word));

/** The packages the image names to install, the architectures' binaries included. */
const installed = (dockerfile: string) => {
  const start = dockerfile.indexOf("RUN case");
  return pinned(
    start < 0 ? "" : dockerfile.slice(start, dockerfile.indexOf("npm cache clean", start)),
  );
};

/** The binaries the image installs on one architecture, as Docker names it (`TARGETARCH`). */
const binariesFor = (dockerfile: string, architecture: string) =>
  pinned(dockerfile.split("\n").find((line) => line.trim().startsWith(`${architecture})`)) ?? "");

describe("the runtime image", () => {
  it.effect(
    "installs sharp, pinned to the version the server depends on, with its binary and libvips for amd64 and arm64",
    () =>
      Effect.gen(function* () {
        const dockerfile = yield* runtimeDockerfileText;
        const packages = installed(dockerfile);
        assert.strictEqual(ours.dependencies?.["sharp"], sharp.version);
        assert.include(packages, `sharp@${sharp.version}`);
        // Peal's servers are amd64; a developer's Apple machine builds arm64.
        assert.include(dockerfile, "ARG TARGETARCH");
        for (const [architecture, platform] of [
          ["amd64", "x64"],
          ["arm64", "arm64"],
        ] as const) {
          assert.deepStrictEqual(binariesFor(dockerfile, architecture), [
            `@img/sharp-linux-${platform}@${sharp.optionalDependencies?.[`@img/sharp-linux-${platform}`]}`,
            `@img/sharp-libvips-linux-${platform}@${sharp.optionalDependencies?.[`@img/sharp-libvips-linux-${platform}`]}`,
          ]);
        }
        // What sharp requires, each pinned, so the image does not move with their ranges.
        for (const name of Object.keys(sharp.dependencies ?? {})) {
          assert.isTrue(packages.some((pinned) => pinned.startsWith(`${name}@`)));
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "installs it under /app, beside the bundles, which the runners' image copies in after it",
    () =>
      Effect.gen(function* () {
        const runner = yield* runnerDockerfile(budgetOf(settingsOf("sandbox"), 4096));
        assert.isAbove(runner.indexOf("npm install --prefix /app"), 0);
        assert.isBelow(
          runner.indexOf("npm install --prefix /app"),
          runner.indexOf("COPY *.mjs /app/"),
        );
        assert.isTrue(runner.trimEnd().endsWith('ENTRYPOINT ["node", "/app/runner.mjs"]'));
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("is not followed by any bundler: the server imports sharp by a name held in a variable", () => {
    const source = readFileSync(new URL("../src/Media/FileProbe.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/import\(\s*["']sharp["']\s*\)/u);
    expect(source).toMatch(/import\(imageLibrary\)/u);
  });
});

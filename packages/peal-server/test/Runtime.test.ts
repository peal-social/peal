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

/** The packages the image installs, as `name@version`. */
const installed = (dockerfile: string) => {
  const start = dockerfile.indexOf("npm install --prefix /app");
  const command = start < 0 ? "" : dockerfile.slice(start, dockerfile.indexOf("&&", start));
  return command.split(/[\s\\]+/u).filter((word) => /^@?[a-z0-9][\w./-]*@\d/u.test(word));
};

describe("the runtime image", () => {
  it("installs sharp, pinned to the version the server depends on, with its linux-x64 binary and libvips", () => {
    const packages = installed(runtimeDockerfileText());
    expect(ours.dependencies?.["sharp"]).toBe(sharp.version);
    expect(packages).toContain(`sharp@${sharp.version}`);
    expect(packages).toContain(`@img/sharp-linux-x64@${sharp.optionalDependencies?.["@img/sharp-linux-x64"]}`);
    expect(packages).toContain(`@img/sharp-libvips-linux-x64@${sharp.optionalDependencies?.["@img/sharp-libvips-linux-x64"]}`);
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

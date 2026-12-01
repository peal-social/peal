// The npm packages (scripts/npm.ts) made from a fixture release, and the
// `peal` package's command (npm/Launcher.ts, compiled by
// scripts/npm-launcher.ts) running the executable npm installed for this
// system.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import * as Schema from "effect/Schema";
import { afterAll, describe, expect, it } from "vitest";

import {
  mainManifest,
  mainPackage,
  platformManifest,
  platformPackage,
  platforms,
  writePackages,
} from "../scripts/npm.ts";

const work = mkdtempSync(path.join(tmpdir(), "peal-npm-"));
// Apart from `work`, whose node_modules Node would find from inside it.
const apart = mkdtempSync(path.join(tmpdir(), "peal-npm-apart-"));

// The launcher as the release compiles it: Bun bundles it, so the test asks
// the bun command for it rather than its API, which vitest's Node lacks.
const launcher = path.join(work, "launcher", "peal.js");
const compiled = spawnSync(
  "bun",
  [path.join(import.meta.dirname, "..", "scripts", "npm-launcher.ts"), "--out", launcher],
  { encoding: "utf-8" }
);
if (compiled.status !== 0) {
  throw new Error(`The launcher did not compile: ${compiled.stderr}`);
}

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
  rmSync(apart, { recursive: true, force: true });
});

const fakeExecutable = "#!/bin/sh\necho \"peal fixture $*\"\nexit 3\n";

/** A release folder: each executable a shell script, and SHA256SUMS. */
const release = (folder: string, tamper = false) => {
  mkdirSync(folder, { recursive: true });
  const lines = platforms.map(({ asset }) => {
    const file = path.join(folder, asset);
    writeFileSync(file, fakeExecutable, { flag: "w" });
    const sum = createHash("sha256").update(fakeExecutable).digest("hex");

    return `${tamper ? "0".repeat(64) : sum}  ${asset}`;
  });
  writeFileSync(path.join(folder, "SHA256SUMS"), `${lines.join("\n")}\n`);
};

const ManifestSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  optionalDependencies: Schema.optional(
    Schema.Record(Schema.String, Schema.String)
  ),
});

const readManifest = (folder: string) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(ManifestSchema))(
    readFileSync(path.join(folder, "package.json"), "utf-8")
  );

describe("the npm packages", () => {
  it("names one platform package per executable of the release", () => {
    expect(platforms.map(platformPackage)).toStrictEqual([
      "@peal-social/peal-darwin-arm64",
      "@peal-social/peal-darwin-x64",
      "@peal-social/peal-linux-arm64",
      "@peal-social/peal-linux-x64",
      "@peal-social/peal-win32-x64",
    ]);
    expect(mainManifest("1.2.3").optionalDependencies).toStrictEqual(
      Object.fromEntries(platforms.map((p) => [platformPackage(p), "1.2.3"]))
    );
  });

  it("limits each platform package to its system", () => {
    const [darwin, , linux, , windows] = platforms;

    expect(platformManifest(darwin, "1.2.3")).toMatchObject({
      os: ["darwin"],
      cpu: ["arm64"],
      files: ["bin/peal"],
    });
    expect(platformManifest(darwin, "1.2.3")).not.toHaveProperty("libc");
    expect(platformManifest(linux, "1.2.3")).toMatchObject({
      os: ["linux"],
      cpu: ["arm64"],
      libc: ["glibc"],
    });
    expect(platformManifest(windows, "1.2.3")).toMatchObject({
      os: ["win32"],
      files: ["bin/peal.exe"],
    });
  });

  it("publishes each with provenance, under Apache-2.0", () => {
    for (const manifest of [
      mainManifest("1.2.3"),
      ...platforms.map((p) => platformManifest(p, "1.2.3")),
    ]) {
      expect(manifest.publishConfig).toStrictEqual({
        access: "public",
        provenance: true,
      });
      expect(manifest.license).toBe("Apache-2.0");
      expect(manifest.repository.directory).toBe("packages/peal-cli");
    }
  });

  it("writes every folder from a release whose checksums match", () => {
    const from = path.join(work, "release");
    const out = path.join(work, "packages");
    release(from);

    const folders = writePackages(from, launcher, out, "1.2.3");

    expect(folders).toHaveLength(platforms.length + 1);
    expect(readManifest(path.join(out, mainPackage)).version).toBe("1.2.3");
    const executable = path.join(
      out,
      "@peal-social/peal-linux-x64",
      "bin",
      "peal"
    );
    expect(readFileSync(executable, "utf-8")).toBe(fakeExecutable);
    expect(statSync(executable).mode & 0o111).not.toBe(0);
  });

  it("refuses a release whose checksums do not match", () => {
    const from = path.join(work, "tampered");
    release(from, true);

    expect(() =>
      writePackages(from, launcher, path.join(work, "tampered-out"), "1.2.3")
    ).toThrow("does not match the release's SHA256SUMS");
  });
});

describe.skipIf(process.platform === "win32")("the peal command", () => {
  it("runs this system's executable with its arguments and exit code", () => {
    const from = path.join(work, "release-run");
    const out = path.join(work, "node_modules");
    release(from);
    writePackages(from, launcher, out, "1.2.3");
    chmodSync(path.join(out, mainPackage, "bin", "peal.js"), 0o755);

    const run = spawnSync(
      process.execPath,
      [path.join(out, mainPackage, "bin", "peal.js"), "publishing", "--help"],
      { encoding: "utf-8" }
    );

    expect(run.stdout).toBe("peal fixture publishing --help\n");
    expect(run.status).toBe(3);
  });

  it("says what to do when the platform package is missing", () => {
    const out = path.join(apart, "node_modules");
    cpSync(path.join(work, "node_modules", mainPackage), path.join(out, mainPackage), {
      recursive: true,
    });

    const run = spawnSync(
      process.execPath,
      [path.join(out, mainPackage, "bin", "peal.js")],
      { encoding: "utf-8" }
    );

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("is not installed");
    expect(run.stderr).toContain(
      "https://docs.peal.social/developers/cli#install"
    );
  });
});

// The npm package `@peal-social/cli` (scripts/npm.ts): built, packed and
// installed from its tarball as a user's npm would, then run on Node.js.
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  mainManifest,
  mainPackage,
  nodeFloor,
  workspaceVersion,
  writePackage,
} from "../scripts/npm.ts";

const work = mkdtempSync(path.join(tmpdir(), "peal-npm-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Runs one of the script's effects on Node.js's services. */
const runScript = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices>) =>
  Effect.runPromise(effect.pipe(Effect.provide(NodeServices.layer)));

const version = await runScript(workspaceVersion);
let folder = "";

/** The environment `peal` runs in: plain text, as a pipe gets it. */
const plain = { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" };
let peal = "";

const ManifestSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  bin: Schema.Record(Schema.String, Schema.String),
});

// Bundling, packing and installing take a few seconds: once for the file.
beforeAll(async () => {
  folder = await runScript(writePackage(path.join(work, "out"), version));
  const tarballs = path.join(work, "tarballs");
  mkdirSync(tarballs, { recursive: true });
  execFileSync("npm", ["pack", folder, "--pack-destination", tarballs], { stdio: "ignore" });
  const [tarball] = readdirSync(tarballs);
  const project = path.join(work, "project");
  mkdirSync(project, { recursive: true });
  writeFileSync(path.join(project, "package.json"), '{"name":"peal-npm-check","private":true}\n');
  execFileSync("npm", ["install", "--no-audit", "--no-fund", path.join(tarballs, tarball ?? "")], {
    cwd: project,
    stdio: "ignore",
  });
  peal = path.join(project, "node_modules", ".bin", "peal");
}, 120_000);

describe("the npm package", () => {
  it("is one package, its command `peal`, on Node.js 22.19 or later", () => {
    const manifest = mainManifest("1.2.3");

    expect(manifest.name).toBe("@peal-social/cli");
    expect(manifest.bin).toStrictEqual({ peal: "bin/peal.js" });
    expect(manifest.files).toStrictEqual(["bin/peal.js"]);
    expect(manifest.engines).toStrictEqual({ node: nodeFloor });
    expect(manifest).not.toHaveProperty("dependencies");
    expect(manifest).not.toHaveProperty("optionalDependencies");
    expect(manifest.publishConfig).toStrictEqual({ access: "public", provenance: true });
    expect(manifest.repository.directory).toBe("packages/peal-cli");
  });

  it("writes the bundle with its shebang, executable, and the manifest", () => {
    const bin = path.join(folder, "bin", "peal.js");

    expect(readFileSync(bin, "utf-8").startsWith("#!/usr/bin/env node\n")).toBe(true);
    expect(statSync(bin).mode & 0o111).not.toBe(0);
    const manifest = Schema.decodeSync(Schema.fromJsonString(ManifestSchema))(
      readFileSync(path.join(folder, "package.json"), "utf-8"),
    );
    expect(manifest).toStrictEqual({ name: mainPackage, version, bin: { peal: "bin/peal.js" } });
  });

  it("refuses a version the workspace does not carry", async () => {
    await expect(
      runScript(writePackage(path.join(work, "other"), "0.0.0-not-this")),
    ).rejects.toThrow("bump packages/peal-cli first");
  });
});

describe.skipIf(process.platform === "win32")("peal installed from the tarball, on Node.js", () => {
  it("prints its version", () => {
    const run = spawnSync(peal, ["--version"], { encoding: "utf-8", env: plain });

    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe(`peal v${version}`);
  });

  it("answers a subcommand's help", () => {
    const run = spawnSync(peal, ["publishing", "--help"], { encoding: "utf-8", env: plain });

    expect(run.status).toBe(0);
    expect(run.stdout).toContain("USAGE");
  });
});

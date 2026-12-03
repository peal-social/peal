import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Docker, dockerLive } from "@alchemy.run/docker/Docker";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterEach, assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SteadyBuilds, steadyBuildEnvironment } from "../src/Docker/SteadyBuild.ts";

// Alchemy's runner pool builds its image with no options Peal writes, so
// `steadyBuild()` never reached it: each plan rebuilt it with a provenance
// attestation carrying the build's time, saw a new id, and showed
// `RunnersRunnerImage` and `RunnersPool` to update on every plan
// (2026-12-01). Buildx leaves the attestation out when the CLI's
// environment says so; the App stack gives that environment with its
// providers, so every Docker command a provider runs carries it.

const root = new URL("..", import.meta.url).pathname;
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A stand-in `docker` that writes the variable it was given. */
const standIn = () => {
  const folder = mkdtempSync(join(tmpdir(), "peal-steady-builds-"));
  folders.push(folder);
  const seen = join(folder, "seen");
  const bin = join(folder, "docker");
  writeFileSync(
    bin,
    `#!/bin/sh\nprintf '%s' "\${BUILDX_NO_DEFAULT_ATTESTATIONS-unset}" > ${JSON.stringify(seen)}\n`,
  );
  chmodSync(bin, 0o755);
  return { bin, seen: () => readFileSync(seen, "utf8") };
};

const build = (bin: string) =>
  Effect.flatMap(Docker, (docker) => docker.run(["image", "build", "."])).pipe(
    Effect.provide(dockerLive({ bin }).pipe(Layer.provide(NodeServices.layer))),
  );

describe("the builds Alchemy runs for a stage", () => {
  it.effect("leave out BuildKit's default attestations under SteadyBuilds", () =>
    Effect.gen(function* () {
      const docker = standIn();
      yield* build(docker.bin).pipe(Effect.provide(SteadyBuilds));
      assert.strictEqual(docker.seen(), steadyBuildEnvironment.BUILDX_NO_DEFAULT_ATTESTATIONS);
    }),
  );

  it.effect("keep them without it, as the runners' image was built", () =>
    Effect.gen(function* () {
      const docker = standIn();
      yield* build(docker.bin);
      assert.strictEqual(docker.seen(), process.env["BUILDX_NO_DEFAULT_ATTESTATIONS"] ?? "unset");
    }),
  );

  it("are given with the App stack's providers, which its plan and deploy run under", () => {
    const stack = readFileSync(join(root, "../peal-stacks/app/alchemy.run.ts"), "utf8");
    assert.match(stack, /providers: Layer\.mergeAll\((?:[^()]|\([^()]*\))*\bSteadyBuilds\b/u);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DockerEnvironment } from "@alchemy.run/docker/Docker";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SteadyBuilds, steadyBuildEnvironment } from "peal-server/Docker/SteadyBuild";

// The monitor's, the status page's and Caddy's images were built with
// BuildKit's default provenance attestation, which records the build's
// time: every plan saw three new image ids and showed the images and their
// containers to update, though nothing had changed (2026-12-01). The App
// stack's SteadyBuilds leaves the attestations out of every Docker command
// a provider runs (peal-server's `SteadyBuilds.test.ts` runs a stand-in
// `docker` under it). Alchemy builds the providers only inside a stack, so
// this reads that the stack's providers carry it.

const root = new URL("..", import.meta.url).pathname;

describe("the Uptime stack's providers", () => {
  it("carry SteadyBuilds, which its plan and deploy run under", () => {
    const source = readFileSync(join(root, "src/Providers.ts"), "utf8");
    assert.match(source, /Layer\.mergeAll\([^;]*\bSteadyBuilds,?\s*\)/u);
    const stack = readFileSync(join(root, "alchemy.run.ts"), "utf8");
    assert.match(stack, /providers: providers\(\)/u);
  });

  it.effect("give every Docker command the setting without attestations", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* DockerEnvironment, steadyBuildEnvironment);
    }).pipe(Effect.provide(SteadyBuilds)),
  );
});

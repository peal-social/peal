import { DockerEnvironment } from "@alchemy.run/docker/Docker";
import * as Layer from "effect/Layer";

/**
 * The build options of an image whose id follows its content: without BuildKit's provenance
 * attestation, which records the build's time, so a cache hit gives the
 * image the id it had. With it, every deploy gave every image a new id,
 * Alchemy updated each, and a shipped one was sent to the server again
 * (2026-12-01). Every image a stage declares goes through it.
 */
export const steadyBuild = (options: ReadonlyArray<string> = []): Array<string> => [
  ...options,
  "--provenance=false",
];

/**
 * What Buildx reads to leave the default attestations out of every build,
 * the same as `--provenance=false`, for the builds whose options Peal does
 * not write: Alchemy's own images, above all the runners' (`ClusterDocker.SwarmPool`
 * builds `RunnersRunnerImage` with none). Its plan builds the image and
 * compares ids; with the attestation's time in it, every plan saw a new
 * id and showed `RunnersRunnerImage` and `RunnersPool` to update, though
 * nothing had changed (2026-12-01).
 */
export const steadyBuildEnvironment = { BUILDX_NO_DEFAULT_ATTESTATIONS: "1" } as const;

/**
 * Every Docker command Alchemy's providers run, with
 * {@link steadyBuildEnvironment}: given with a stack's providers, it is in
 * the services its plan and deploy run with, where each provider's call
 * reads `DockerEnvironment`.
 */
export const SteadyBuilds: Layer.Layer<never> = Layer.succeed(
  DockerEnvironment,
  steadyBuildEnvironment,
);

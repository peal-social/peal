import { fileURLToPath } from "node:url";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

/** `packages/peal-stacks/stages/app/docker`, where the App stack's Dockerfiles live. */
export const pealDockerFolder = fileURLToPath(
  new URL("../../../peal-stacks/stages/app/docker", import.meta.url),
);

/** The absolute path of `packages/peal-stacks/stages/app/docker/<name>.Dockerfile`, which an image's `build.dockerfile` names. */
export const pealDockerfile = (name: string): string => `${pealDockerFolder}/${name}.Dockerfile`;

/** The text of `packages/peal-stacks/stages/app/docker/<name>.Dockerfile`, which an image's tag hashes. */
export const pealDockerfileText = Effect.fn("pealDockerfileText")(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(pealDockerfile(name));
}, Effect.orDie);

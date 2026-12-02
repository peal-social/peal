import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** `packages/peal-docker`, where every image's Dockerfile is. */
export const pealDockerFolder = fileURLToPath(new URL("../../../peal-docker", import.meta.url));

/** The absolute path of `packages/peal-docker/<name>.Dockerfile`, which an image's `build.dockerfile` names. */
export const pealDockerfile = (name: string): string => `${pealDockerFolder}/${name}.Dockerfile`;

/** The text of `packages/peal-docker/<name>.Dockerfile`, which an image's tag hashes. */
export const pealDockerfileText = (name: string): string => readFileSync(pealDockerfile(name), "utf8");

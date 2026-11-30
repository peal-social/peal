import { fileURLToPath } from "node:url";
import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { contentTag } from "peal-server/Docker/ContentTag";
import { onEngine } from "peal-server/Docker/Engine";

/** The telemetry stack's configuration files, as the development stack uses them (read-only here). */
export const configFolder = fileURLToPath(new URL("../../../peal-docker/config", import.meta.url));

/**
 * An image of the telemetry stack: a pinned upstream image with its
 * configuration copied in (`images/<name>.Dockerfile`, built with
 * `packages/peal-docker/config/` as its context). The files travel inside
 * the image rather than as host mounts, so a server's engine reached over
 * SSH needs nothing from this checkout. Its tag is a hash of every file it
 * is built from, so a change to one rolls its service over, and nothing
 * else does.
 */
export const ConfigImage = (id: string, name: string, contexts: Readonly<Record<string, string>> = {}) =>
  Effect.gen(function* () {
    const dockerfile = fileURLToPath(new URL(`../images/${name}.Dockerfile`, import.meta.url));
    return yield* Docker.Image(id, {
      ...onEngine,
      tag: contentTag(dockerfile, configFolder, ...Object.values(contexts)),
      build: {
        context: configFolder,
        dockerfile,
        options: Object.entries(contexts).flatMap(([key, path]) => ["--build-context", `${key}=${path}`]),
      },
    });
  });

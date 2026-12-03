import { fileURLToPath } from "node:url";
import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { contentTag } from "peal-server/Docker/ContentTag";
import { Engine } from "peal-server/Docker/Engine";
import { Settings } from "peal-server/Docker/Settings";
import { steadyBuild } from "peal-server/Docker/SteadyBuild";

/** The telemetry stack's configuration files (read-only here). */
export const configFolder = fileURLToPath(new URL("../../../peal-docker/config", import.meta.url));

/**
 * Where a stage's files are, under `configFolder`: development's at its root,
 * production's (retention, the host's metrics) in `production/`, for the
 * files that have a production version. The images' Dockerfiles copy
 * `${CONFIG}/<file>`.
 */
const configPathOf = (telemetry: "development" | "production") =>
  telemetry === "production" ? "production" : ".";

/**
 * An image of the telemetry stack: a pinned upstream image with its
 * configuration copied in (`images/<name>.Dockerfile`, built with
 * `packages/peal-docker/config/` as its context, and the build argument
 * `CONFIG` naming the stage's own files). The files travel inside the image
 * rather than as host mounts, so a server's engine reached over SSH needs
 * nothing from this checkout. Its tag is a hash of every file it is built
 * from and of the stage's kind of configuration, so a change to one rolls
 * its service over, and nothing else does. `args` are further build
 * arguments, part of the tag too.
 */
export const ConfigImage = (
  id: string,
  name: string,
  contexts: Readonly<Record<string, string>> = {},
  args: Readonly<Record<string, string>> = {},
) =>
  Effect.gen(function* () {
    const engine = yield* Engine;
    const settings = yield* Settings;
    const dockerfile = fileURLToPath(new URL(`../images/${name}.Dockerfile`, import.meta.url));
    const argsTag = Object.entries(args)
      .map(([key, value]) => `-${key.toLowerCase()}-${value}`)
      .join("");
    const sources = yield* contentTag(dockerfile, configFolder, ...Object.values(contexts));
    return yield* Docker.Image(id, {
      ...engine,
      tag: `${sources}-${settings.telemetry}${argsTag}`,
      build: {
        context: configFolder,
        dockerfile,
        args: { CONFIG: configPathOf(settings.telemetry), ...args },
        options: steadyBuild(
          Object.entries(contexts).flatMap(([key, path]) => ["--build-context", `${key}=${path}`]),
        ),
      },
    });
  });

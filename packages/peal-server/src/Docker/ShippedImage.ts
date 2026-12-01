import * as Docker from "@alchemy.run/docker";
import * as Command from "alchemy/Command";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import { Engine } from "./Engine.ts";
import { ServerPlatform } from "./Postgres.ts";
import { steadyBuild } from "./SteadyBuild.ts";

/** What an engine holds of an image's content, the same on both sides of a `save` and `load`: its layers and its configuration. */
const content = `--format '{{json .RootFS.Layers}} {{json .Config}}'`;

/**
 * Sends the image `IMAGE`, built on this machine, to the Docker context
 * `TARGET`: `docker save`, compressed, into the server's `docker load`,
 * over the context's SSH connection. Nothing is sent when the server
 * already holds the same content under the name. Ids are not compared:
 * an engine storing images apart from this one names the same image
 * otherwise. `IMAGE_ID` only runs the command again when the build changes.
 */
export const loadScript = [
  "set -euo pipefail",
  `here="$(docker image inspect ${content} "$IMAGE")"`,
  `held="$(docker --context "$TARGET" image inspect ${content} "$IMAGE" 2>/dev/null || true)"`,
  'if [ "$held" != "$here" ]; then',
  '  docker save "$IMAGE" | gzip -1 | docker --context "$TARGET" load',
  "fi",
].join("\n");

/** What a service takes of an image: its reference, ready on the stage's engine. */
export interface ShippedImage {
  readonly imageRef: Output.Output<string>;
}

/**
 * An image a stage runs, built on the deploying machine and never on a
 * server: the sandbox's 4 GB server could not build the web app's and the
 * site's images beside its running stack (memory and swap exhausted on
 * 2026-12-01). On a developer's stage it is an ordinary `Docker.Image` on
 * the current engine. On a server's stage it is built here, for the
 * server's platform (`ServerPlatform`), with the Docker CLI's current
 * context, and a `Command.Exec` loads it into the server's engine
 * ({@link loadScript}) whenever the build changes, before any service
 * takes its reference. No registry: Alchemy's services pull without
 * credentials, and the images stay off any public place.
 */
export const ShippedImage = (id: string, props: Omit<Docker.ImageProps, "context">) =>
  Effect.gen(function* () {
    const engine = yield* Engine;
    if (engine.context === undefined) {
      const image = yield* Docker.Image(id, { ...props, build: { ...props.build, options: steadyBuild(props.build.options) } });
      return { imageRef: image.imageRef } satisfies ShippedImage;
    }
    const platform = yield* ServerPlatform;
    const image = yield* Docker.Image(id, {
      ...props,
      build: {
        ...props.build,
        options: steadyBuild(props.build.options),
        ...(platform === undefined ? {} : { platform }),
      },
    });
    const loaded = yield* Command.Exec(`${id}Load`, {
      command: loadScript,
      shell: "/bin/bash",
      // Runs again when the build, its name or the server's context changes; no file decides it.
      memo: { include: [] },
      env: { IMAGE: image.imageRef, IMAGE_ID: image.imageId, TARGET: engine.context.name },
      timeout: "30 minutes",
    });
    // The reference once loaded: a service that takes it waits for the load.
    return {
      imageRef: Output.map(Output.all(image.imageRef, loaded.hash), ([ref]) => ref),
    } satisfies ShippedImage;
  });

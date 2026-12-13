import * as Docker from "@alchemy.run/docker";
import * as Command from "alchemy/Command";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import { Stack } from "alchemy/Stack";
import * as Effect from "effect/Effect";
import { Engine } from "./Engine.ts";
import { engineLock } from "./EngineLock.ts";
import { ServerPlatform } from "./Postgres.ts";
import { steadyBuild } from "./SteadyBuild.ts";

/** What an engine holds of an image's content, the same on both sides of a `save` and `load`: its layers and its configuration. */
const content = `--format '{{json .RootFS.Layers}} {{json .Config}}'`;

/**
 * Builds the image `PEAL_SHIP_IMAGE` here and sends it to the Docker
 * context `PEAL_SHIP_TARGET`: `docker build` on this machine's current
 * engine (BuildKit's cache makes an unchanged build a cache hit), then
 * `docker save`, compressed, into the server's `docker load`, over the
 * context's SSH connection. Nothing is sent when the server already holds
 * the same content under the name; ids are not compared, as an engine
 * storing images apart from this one names the same image otherwise.
 *
 * Its settings, all in the environment: `PEAL_SHIP_DOCKERFILE`,
 * `PEAL_SHIP_CONTEXT`, `PEAL_SHIP_PLATFORM` (empty: this machine's),
 * `PEAL_SHIP_OPTIONS` (one build option per line) and `PEAL_SHIP_ARGS`,
 * the names of the build arguments, each read from the variable of its
 * name (`--build-arg NAME`). The comparison and the load hold the
 * deploying machine's lock on the server's context ({@link engineLock}):
 * one load at a time into one engine, never beside its prune; the builds
 * here still run side by side. Written for macOS's bash 3.2: no
 * `mapfile`, no empty array under `set -u`.
 */
const shipLock = engineLock("PEAL_SHIP_TARGET");

export const shipScript = [
  "set -eo pipefail",
  "set --",
  'if [ -n "$PEAL_SHIP_PLATFORM" ]; then set -- "$@" --platform "$PEAL_SHIP_PLATFORM"; fi',
  "while IFS= read -r option; do",
  '  if [ -n "$option" ]; then set -- "$@" "$option"; fi',
  "done <<OPTIONS",
  "$PEAL_SHIP_OPTIONS",
  "OPTIONS",
  'for name in $PEAL_SHIP_ARGS; do set -- "$@" --build-arg "$name"; done',
  'docker build "$@" --tag "$PEAL_SHIP_IMAGE" --file "$PEAL_SHIP_DOCKERFILE" "$PEAL_SHIP_CONTEXT"',
  `here="$(docker image inspect ${content} "$PEAL_SHIP_IMAGE")"`,
  ...shipLock.take,
  `held="$(docker --context "$PEAL_SHIP_TARGET" image inspect ${content} "$PEAL_SHIP_IMAGE" 2>/dev/null || true)"`,
  'if [ "$held" != "$here" ]; then',
  '  docker save "$PEAL_SHIP_IMAGE" | gzip -1 | docker --context "$PEAL_SHIP_TARGET" load',
  "fi",
  ...shipLock.give,
].join("\n");

/** What a service takes of an image: its reference, ready on the stage's engine. */
export interface ShippedImage {
  readonly imageRef: Output.Output<string>;
}

/** An image a stage ships: its tag, which follows its content, and how it is built. */
export interface ShippedImageProps {
  /**
   * The image's tag, a hash of what it is built from (`contentTag`,
   * `treeTag`): on a server's stage it alone decides whether the image is
   * built and sent again, and the service that runs it rolls when it moves.
   */
  readonly tag: string;
  readonly build: {
    readonly context: string;
    readonly dockerfile: string;
    /** Build arguments, never secrets: an image's history shows them. */
    readonly args?: Readonly<Record<string, Input<string>>>;
    readonly options?: ReadonlyArray<string>;
  };
  /** Optional prerequisite output that must finish before shipping (e.g. `ServerPrePrune`). */
  readonly after?: Output.Output<unknown> | undefined;
}

/**
 * The `Command.Exec` props that ship an image to a server: everything it
 * depends on, and nothing the build produces. Its plan compares these
 * alone, so a deploy that changes none of them changes nothing, and one
 * that does settles in that deploy.
 */
export const shipProps = (
  imageRef: string,
  props: ShippedImageProps,
  target: Input<string>,
  platform: Input<string> | undefined,
) => {
  const args = props.build.args ?? {};
  return {
    command: shipScript,
    shell: "/bin/bash",
    // Runs again when the image's tag, its build's settings or the server's context change; no file decides it.
    memo: { include: [] },
    env: {
      ...args,
      PEAL_SHIP_IMAGE: imageRef,
      PEAL_SHIP_TARGET: target,
      PEAL_SHIP_PLATFORM: platform ?? "",
      PEAL_SHIP_DOCKERFILE: props.build.dockerfile,
      PEAL_SHIP_CONTEXT: props.build.context,
      PEAL_SHIP_OPTIONS: steadyBuild(props.build.options).join("\n"),
      PEAL_SHIP_ARGS: Object.keys(args).toSorted().join(" "),
      ...(props.after === undefined
        ? {}
        : { PEAL_SHIP_AFTER: Output.map(props.after, () => "ready") }),
    },
    timeout: "30 minutes" as const,
  };
};

/**
 * An image a stage runs, built on the deploying machine and never on a
 * server: the sandbox's 4 GB server could not build the web app's and the
 * site's images beside its running stack (memory and swap exhausted on
 * 2026-12-01). On a developer's stage it is an ordinary `Docker.Image` on
 * the current engine.
 *
 * On a server's stage one `Command.Exec` builds it here, for the server's
 * platform (`ServerPlatform`), and loads it into the server's engine
 * ({@link shipScript}), before any service takes its reference. It is not
 * a `Docker.Image`: that resource's plan builds the image again and
 * compares ids, and a build whose id moved (the web app's, after a new
 * commit) took a second deploy to settle, sending the image to the server
 * twice (sandbox, 2026-12-01). The tag, a hash of the sources, is what
 * says the image changed. No registry: Alchemy's services pull without
 * credentials, and the images stay off any public place.
 */
export const ShippedImage = (id: string, props: ShippedImageProps) =>
  Effect.gen(function* () {
    const engine = yield* Engine;
    if (engine.context === undefined) {
      const image = yield* Docker.Image(id, {
        tag: props.tag,
        build: {
          context: props.build.context,
          dockerfile: props.build.dockerfile,
          // SAFETY: a developer's stage gives no late argument; its Outputs resolve before the build like any prop.
          args: (props.build.args ?? {}) as Record<string, string>,
          options: steadyBuild(props.build.options),
        },
      });
      return { imageRef: image.imageRef } satisfies ShippedImage;
    }
    const { stage } = yield* Stack;
    const platform = yield* ServerPlatform;
    const imageRef = `peal-${stage}-${id.toLowerCase()}:${props.tag}`;
    const shipped = yield* Command.Exec(
      `${id}Load`,
      shipProps(imageRef, props, engine.context.name, platform),
    );

    // The reference once loaded: a service that takes it waits for the load.
    return {
      imageRef: Output.map(shipped.hash, () => imageRef),
    } satisfies ShippedImage;
  });

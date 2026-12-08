import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { renderServiceDockerfile, writeAppImageContexts } from "./BuildContext.ts";
import { type AppImagesSettings, appImageNames } from "./Settings.ts";

/**
 * Builds `peal-api`, `peal-runner`, and `peal-web` container images and, when
 * `settings.pusher` is set, pushes them to GHCR under `settings.version` (and
 * `latest` when `settings.tagLatest` is true).
 */
export const appImages = (settings: AppImagesSettings) =>
  Effect.gen(function* () {
    const contexts = yield* writeAppImageContexts({
      context: settings.context,
      version: settings.version,
      revision: settings.revision,
      renderDockerfile: renderServiceDockerfile,
    });

    const registry = Option.map(settings.pusher, (pusher) => ({
      server: "ghcr.io",
      username: pusher.username,
      password: pusher.password,
    }));

    const buildImage = (options: {
      readonly id: string;
      readonly name: string;
      readonly tag: string;
      readonly context: string;
      readonly dockerfile: string;
    }) =>
      Docker.Image(options.id, {
        name: options.name,
        tag: options.tag,
        ...(Option.isSome(registry) ? { registry: registry.value } : {}),
        build: {
          context: options.context,
          dockerfile: options.dockerfile,
          ...(Option.isSome(settings.platform) ? { platform: settings.platform.value } : {}),
          // No BuildKit provenance manifest beside the image's: CI attests pushed digests via actions/attest.
          options: ["--provenance=false"],
        },
      });

    const api = yield* buildImage({
      id: "ApiVersioned",
      name: appImageNames.api,
      tag: settings.version,
      context: contexts.apiDir,
      dockerfile: "Dockerfile",
    });
    const runner = yield* buildImage({
      id: "RunnerVersioned",
      name: appImageNames.runner,
      tag: settings.version,
      context: contexts.runnerDir,
      dockerfile: "Dockerfile",
    });
    const web = yield* buildImage({
      id: "WebVersioned",
      name: appImageNames.web,
      tag: settings.version,
      context: contexts.webDir,
      dockerfile: "packages/peal-stacks/stages/app/docker/web.Dockerfile",
    });

    const latest = settings.tagLatest
      ? {
          api: (yield* buildImage({
            id: "ApiLatest",
            name: appImageNames.api,
            tag: "latest",
            context: contexts.apiDir,
            dockerfile: "Dockerfile",
          })).imageRef,
          runner: (yield* buildImage({
            id: "RunnerLatest",
            name: appImageNames.runner,
            tag: "latest",
            context: contexts.runnerDir,
            dockerfile: "Dockerfile",
          })).imageRef,
          web: (yield* buildImage({
            id: "WebLatest",
            name: appImageNames.web,
            tag: "latest",
            context: contexts.webDir,
            dockerfile: "packages/peal-stacks/stages/app/docker/web.Dockerfile",
          })).imageRef,
        }
      : undefined;

    return {
      api: { image: api.imageRef, digest: api.repoDigest },
      runner: { image: runner.imageRef, digest: runner.repoDigest },
      web: { image: web.imageRef, digest: web.repoDigest },
      ...(latest === undefined ? {} : { latest }),
    };
  });

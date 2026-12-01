import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { writeBuildContext } from "./BuildContext.ts";
import {
  type CliImageSettings,
  imageName,
  imagePlatforms,
} from "./Settings.ts";

/**
 * The stack's program: the command line's image for one release, built
 * for linux/amd64 and linux/arm64 from the release's own executables (its
 * build context written and checked first), and pushed to GHCR as
 * `<version>` and `latest` when a pusher is given. Both tags are the same
 * build: the second is a cache hit.
 */
export const cliImage = (settings: CliImageSettings) =>
  Effect.gen(function* () {
    const context = yield* writeBuildContext(settings);
    const registry = Option.map(settings.pusher, (pusher) => ({
      server: "ghcr.io",
      username: pusher.username,
      password: pusher.password,
    }));
    const image = (id: string, tag: string) =>
      Docker.Image(id, {
        name: imageName,
        tag,
        ...(Option.isSome(registry) ? { registry: registry.value } : {}),
        build: {
          context,
          dockerfile: "Dockerfile",
          platform: imagePlatforms.join(","),
          // No BuildKit provenance manifest beside the image's: the release
          // workflow attests the pushed digest itself (actions/attest).
          options: ["--provenance=false"],
        },
      });

    const versioned = yield* image("Versioned", settings.version);
    const latest = yield* image("Latest", "latest");

    return {
      image: versioned.imageRef,
      digest: versioned.repoDigest,
      latest: latest.imageRef,
    };
  });

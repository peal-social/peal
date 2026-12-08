import * as Docker from "@alchemy.run/docker";
import * as Alchemy from "alchemy";
import { localState } from "alchemy/State";
import * as Effect from "effect/Effect";
import { appImages } from "./src/AppImages.ts";
import { readAppImagesSettings } from "./src/Settings.ts";

/**
 * The App images stack: builds (and pushes to GHCR when `GITHUB_ACTOR` and
 * `GITHUB_TOKEN` are set) the prebuilt multi-arch `peal-api`, `peal-runner`,
 * and `peal-web` container images used by `packages/peal-docker/compose/docker-compose.yml`.
 */
export default Alchemy.Stack(
  "AppImages",
  {
    providers: Docker.providers(),
    state: localState(),
    secrets: [Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const settings = yield* readAppImagesSettings;
    return yield* appImages(settings).pipe(Effect.orDie);
  }),
);

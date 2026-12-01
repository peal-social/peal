import * as Command from "alchemy/Command";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import { Engine } from "./Engine.ts";

/**
 * The build cache a server keeps after a deploy: the newest records, up to
 * this, so the next deploy's builds on the server (the runtime, Postgres,
 * configuration and door images, the Api's and the runners' bundles) still
 * find their steps.
 */
export const keptBuildCache = "2gb";

/**
 * Frees what deploys leave on the engine of the Docker context `TARGET`:
 * the build cache past `KEEP_CACHE`, newest kept (BuildKit never removes a
 * record a running build holds), and the images no tag names and no
 * container uses, the ones a new build or load took the name from.
 * `docker image prune` without `--all` keeps every image a tag names or a
 * container runs; volumes and networks are never touched. A client whose
 * Buildx has not `--max-used-space` takes the older `--keep-storage`.
 */
export const pruneScript = [
  "set -euo pipefail",
  'docker --context "$TARGET" builder prune --force --max-used-space "$KEEP_CACHE" ||',
  '  docker --context "$TARGET" builder prune --force --keep-storage "$KEEP_CACHE"',
  'docker --context "$TARGET" image prune --force',
].join("\n");

/**
 * The last step of a server's deploy, after `after` (what the deploy built
 * on the server or loaded into it): {@link pruneScript} over the server's
 * context, on every deploy. Nothing on a developer's engine, which is its
 * owner's to keep. The sandbox's 38 GB disk held 13.7 GB of build cache
 * after a few days of deploys (2026-12-01).
 */
export const ServerPrune = (after: ReadonlyArray<Output.Output<unknown>>) =>
  Effect.gen(function* () {
    const engine = yield* Engine;
    if (engine.context === undefined) return;
    yield* Command.Exec("ServerPrune", {
      command: pruneScript,
      shell: "/bin/bash",
      // On every deploy: what it frees is on the server, which no file here tells.
      memo: false,
      env: {
        TARGET: engine.context.name,
        KEEP_CACHE: keptBuildCache,
        // Orders the prune after what it names; the value itself is unused.
        AFTER: Output.map(Output.all(...after), (done) => `${done.length}`),
      },
      timeout: "10 minutes",
    });
  });

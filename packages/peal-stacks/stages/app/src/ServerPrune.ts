import * as Command from "alchemy/Command";
import * as Output from "alchemy/Output";
import { Stack } from "alchemy/Stack";
import * as Effect from "effect/Effect";
import { Engine } from "peal-server/Docker/Engine";
import { engineLock } from "peal-server/Docker/EngineLock";
import { Settings } from "peal-server/Docker/Settings";

/**
 * The build cache a server keeps after a deploy: the newest records, up to
 * this, so the next deploy's builds on the server (the runtime, Postgres,
 * configuration and door images, the Api's and the runners' bundles) still
 * find their steps.
 *
 * BuildKit counts only the records no image holds (`docker buildx du`'s
 * "Private"): a step whose layers a tagged image keeps is "Shared", never
 * counted and never freed. On the sandbox 4.8 of its 5.4 GB of cache were
 * shared with the old images every deploy left tagged, so the bound freed
 * nothing (2026-12-01): the old tags go first, then the cache they held
 * counts and is freed past the bound.
 */
export const keptBuildCache = "2gb";

/**
 * The repositories of the images a stage builds or loads on its server:
 * Alchemy's names (`<stack>-<id>-<stage>-<suffix>`, the stack's name in
 * lower case) and the ones Peal names itself (`peal-door`, the uptime
 * monitor's `peal-uptime-*`), as an extended regular expression.
 */
export const ownRepositories = (stack: string): string => `^(${stack.toLowerCase()}|peal)-`;

/**
 * Own repositories that no service or container names directly (or that belong
 * to a sibling stack sharing the server) and therefore keep their two newest
 * tags even when absent from `service ls` / `ps --all`: the runtime base image
 * `Api` and `Runners` build `FROM`, and the uptime stack's images.
 */
export const keepRepositories = "(-runtimeimage-|^peal-uptime-)";

/**
 * Frees what deploys leave on the engine of the Docker context `TARGET`,
 * in this order:
 *
 * 1. When `TASK_HISTORY_LIMIT` is set, cap Swarm task history and remove
 *    excess exited Swarm task containers (`label=com.docker.swarm.task.id`,
 *    `status=exited`) beyond the newest one per service. Docker Swarm only
 *    enforces `--task-history-limit` on subsequent service updates, so
 *    pre-existing exited tasks would otherwise keep pinning old multi-GB
 *    images until every service rolls over. Running containers, non-Swarm
 *    containers, volumes and networks are never touched.
 * 2. The old tags of the repositories `OWN_REPOSITORIES` matches. Each
 *    deploy that changes an image tags it anew, and the old tag stays: 9
 *    runner and 3 runtime images piled up on the sandbox. For active
 *    repositories (named by a service, used by a container, or matching
 *    `KEEP_REPOSITORIES`), keep the two newest tags (the one the deploy made
 *    or kept, and the one before it for rollback) plus every tag a service
 *    names or a container was made from (`docker image rm`, never forced).
 *    Retired own repositories (no service, no container, not matching
 *    `KEEP_REPOSITORIES`) drop all unused tags so retired services do not
 *    pin gigabytes forever. Images of other repositories (pulled ones) and
 *    untagged ones are never named.
 * 3. The build cache past `KEEP_CACHE`, newest kept (BuildKit never
 *    removes a record a running build holds). A client whose Buildx has
 *    not `--max-used-space` takes the older `--keep-storage`.
 * 4. The images no tag names and no container uses, the ones a new build
 *    or load took the name from (`docker image prune` without `--all`).
 *
 * Volumes, networks, running containers and non-Swarm containers are never
 * touched. It holds the deploying machine's lock on the context
 * ({@link engineLock}) throughout, so it never runs beside an image's load
 * (`ShippedImage`).
 */
export const pruneScript = [
  "set -euo pipefail",
  ...engineLock("TARGET").take,
  'engine() { docker --context "$TARGET" "$@"; }',
  // On Peal's own servers, keep only the active task plus one previous task for rollback
  // (default Swarm retention is 5, which pins 4 stale multi-GB images and their BuildKit cache).
  'if [ -n "${TASK_HISTORY_LIMIT:-}" ]; then',
  '  engine swarm update --task-history-limit "$TASK_HISTORY_LIMIT" >/dev/null || echo "could not cap task history" >&2',
  // Swarm only applies --task-history-limit when a service next updates; reap older exited
  // Swarm task containers now while keeping the newest exited task per service for logs.
  '  kept_exited=" "',
  "  { engine ps --all --filter label=com.docker.swarm.task.id --filter status=exited --format '{{.CreatedAt}}\t{{.Label \"com.docker.swarm.service.name\"}}\t{{.ID}}' 2>/dev/null || true; } | sort -r |",
  "    while IFS=$'\\t' read -r _ service cid; do",
  '      [ -n "$cid" ] || continue',
  '      case "$kept_exited" in *" $service "*) ;; *) kept_exited="$kept_exited$service "; continue;; esac',
  '      engine rm "$cid" >/dev/null || echo "kept container $cid"',
  "    done",
  "fi",
  // What the swarm's services name, and what each container was made from.
  "named=$(engine service ls --format '{{.Image}}' 2>/dev/null | sed 's/@sha256:.*//' | sort -u || true)",
  // One listing rather than `ps` then `container inspect`: a stopped task container
  // can vanish between the two while Swarm cleans up a rolling update.
  "used=$(engine ps --all --no-trunc --format '{{.Image}}' 2>/dev/null | sed 's/@sha256:.*//' | sort -u || true)",
  "active_repos=$(printf '%s\\n%s\\n' \"$named\" \"$used\" | sed -n 's/:[^/:]*$//p' | sort -u || true)",
  'has() { printf "%s\\n" "$1" | grep -Fqx -- "$2"; }',
  // The repositories whose newest tag, then the one before it, were seen.
  'newest=" "',
  'previous=" "',
  "engine image ls --format '{{.CreatedAt}}\t{{.Repository}}\t{{.Tag}}' | sort -r |",
  "  while IFS=$'\\t' read -r _ repository tag; do",
  '    [ "$tag" = "<none>" ] && continue',
  '    printf "%s\\n" "$repository" | grep -Eq -- "$OWN_REPOSITORIES" || continue',
  '    ref="$repository:$tag"',
  '    if has "$active_repos" "$repository" || { [ -n "${KEEP_REPOSITORIES:-}" ] && printf "%s\\n" "$repository" | grep -Eq -- "$KEEP_REPOSITORIES"; }; then',
  '      case "$newest" in *" $repository "*) ;; *) newest="$newest$repository "; continue;; esac',
  '      case "$previous" in *" $repository "*) ;; *) previous="$previous$repository "; continue;; esac',
  "    fi",
  '    has "$named" "$ref" && continue',
  '    has "$used" "$ref" && continue',
  '    engine image rm "$ref" || echo "kept $ref"',
  "  done",
  'engine builder prune --force --max-used-space "$KEEP_CACHE" ||',
  '  engine builder prune --force --keep-storage "$KEEP_CACHE"',
  "engine image prune --force",
].join("\n");

/**
 * Pre-deploy prune on a server's engine: runs {@link pruneScript} before
 * `ShippedImage` loads new multi-GB images so a full disk (like the 38 GB
 * sandbox) cannot deadlock a deploy before {@link ServerPrune} runs at the end.
 */
export const ServerPrePrune = Effect.gen(function* () {
  const engine = yield* Engine;
  if (engine.context === undefined) return undefined;
  const settings = yield* Settings;
  const stack = yield* Stack;
  const exec = yield* Command.Exec("ServerPrePrune", {
    command: pruneScript,
    shell: "/bin/bash",
    memo: false,
    env: {
      TARGET: engine.context.name,
      KEEP_CACHE: keptBuildCache,
      OWN_REPOSITORIES: ownRepositories(stack.name),
      KEEP_REPOSITORIES: keepRepositories,
      TASK_HISTORY_LIMIT: settings.kind === "local" ? "" : "2",
    },
    timeout: "10 minutes",
  });

  return exec.hash;
});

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
    const settings = yield* Settings;
    const stack = yield* Stack;
    yield* Command.Exec("ServerPrune", {
      command: pruneScript,
      shell: "/bin/bash",
      // On every deploy: what it frees is on the server, which no file here tells.
      memo: false,
      env: {
        TARGET: engine.context.name,
        KEEP_CACHE: keptBuildCache,
        OWN_REPOSITORIES: ownRepositories(stack.name),
        KEEP_REPOSITORIES: keepRepositories,
        TASK_HISTORY_LIMIT: settings.kind === "local" ? "" : "2",
        // Orders the prune after what it names; the value itself is unused.
        AFTER: Output.map(Output.all(...after), (done) => `${done.length}`),
      },
      timeout: "10 minutes",
    });
  });

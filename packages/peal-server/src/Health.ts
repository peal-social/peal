import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { sql } from "drizzle-orm";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

/** The liveness probe: the process answers HTTP. */
export const healthPath = "/api/health";

/** The readiness probe: the process can serve, its database and the cluster's runners included. */
export const readyPath = "/api/ready";

/** Whether the server can serve requests now. Never fails: a check that fails or takes too long is "not ready". */
export class Readiness extends Context.Service<Readiness, { readonly ready: Effect.Effect<boolean> }>()("Peal/Readiness") {}

/** Always ready: a server whose models and stores are in memory. */
export const MemoryReadiness = Layer.succeed(Readiness, Readiness.of({ ready: Effect.succeed(true) }));

/** How long a readiness check may take before it counts as not ready: under the uptime monitor's second. */
const checkTimeout = Duration.millis(800);

/**
 * How recent a runner's heartbeat must be for it to count: Effect Cluster's
 * default `shardLockExpiration`, past which the cluster itself stops
 * counting the runner and its shards move.
 */
const runnerHeartbeatWindowSeconds = 35;

const Answer = Schema.Struct({ rows: Schema.Tuple([Schema.Struct({ ready: Schema.Boolean })]) });
const decodeAnswer = Schema.decodeUnknownOption(Answer);

/**
 * Ready when the Postgres at `url` answers a trivial query, and, with
 * `runners`, when Effect Cluster's runners table (`cluster_runners`, where
 * each runner of the pool registers itself, in the cluster's database)
 * holds a healthy runner: without one, no command can reach a model. One
 * query either way, on a pool of this Layer's scope.
 */
export const PostgresReadiness = <E, R>(
  url: Effect.Effect<Redacted.Redacted<string>, E, R>,
  options: { readonly runners: boolean },
) =>
  Layer.effect(
    Readiness,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const scope = yield* Effect.scope;
      // A runner that stopped keeps its row, marked healthy, until another
      // registers at its address: the cluster counts only a runner whose
      // heartbeat is younger than its shard lock's expiry (35 s, Effect
      // Cluster's `shardLockExpiration`), and so does this.
      const query = options.runners
        ? sql`select exists (select 1 from cluster_runners where healthy and last_heartbeat > now() - make_interval(secs => ${runnerHeartbeatWindowSeconds})) as ready`
        : sql`select true as ready`;
      return Readiness.of({
        ready: db.execute(query).pipe(
          Scope.provide(scope),
          Effect.map((result) =>
            Option.match(decodeAnswer(result), { onNone: () => false, onSome: ({ rows: [row] }) => row.ready }),
          ),
          Effect.catchCause(() => Effect.succeed(false)),
          Effect.timeoutOrElse({ duration: checkTimeout, orElse: () => Effect.succeed(false) }),
        ),
      });
    }),
  );

/**
 * `GET /api/health` (204) and `GET /api/ready` (204, or 503 `not ready`),
 * unauthenticated, saying nothing more: no version, no reason, no
 * address. 204, as the former server answered: the uptime monitor
 * (`peal-stacks/uptime`, `Settings.ts`) and the release's checks
 * (Ansible's `peal_release`) expect it. Both are left out of request logs
 * and traces (`isUntraced` in `Telemetry.ts`).
 */
export const HealthRoutes = Layer.unwrap(
  Effect.map(
    Effect.gen(function* () {
      return yield* Readiness;
    }),
    (readiness) =>
    HttpRouter.addAll([
      HttpRouter.route("GET", healthPath, Effect.succeed(HttpServerResponse.empty())),
      HttpRouter.route(
        "GET",
        readyPath,
        Effect.map(readiness.ready, (ready) =>
          ready ? HttpServerResponse.empty() : HttpServerResponse.text("not ready", { status: 503 }),
        ),
      ),
    ]),
  ),
);

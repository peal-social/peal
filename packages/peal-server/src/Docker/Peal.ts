import * as DomainCluster from "@alchemy.run/domain/EffectCluster";
import * as Cluster from "@alchemy.run/effect-cluster";
import * as ClusterDocker from "@alchemy.run/effect-cluster/Docker";
import { Stack } from "alchemy/Stack";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AuthLive, inMemorySecret } from "../Auth/Auth.ts";
import { MemoryAuthDatabase, PostgresAuthDatabase } from "../Auth/AuthDatabase.ts";
import { DrizzleStores, IndexDrizzle, indexDatabaseUrl } from "../DrizzleStores.ts";
import { cronJobOf, cronRun, initCronMetrics, type Job } from "../Jobs.ts";
import { AuthMailLive } from "../Mail/AuthMailLive.ts";
import { MailerLive } from "../Mail/MailerLive.ts";
import { hostPeal, MemoryStores } from "../PealLive.ts";
import { ProductAnalyticsLive } from "../ProductAnalytics/ProductAnalyticsLive.ts";
import { RuntimeMetricsLive } from "../RuntimeMetrics.ts";
import { RunnerExporters, RunnerTelemetry } from "../Telemetry.ts";
import { contextNameOf, Engine } from "./Engine.ts";
import { MemoryBudget } from "./Memory.ts";
import { oncePerProcess } from "./OncePerProcess.ts";
import { Database, Network } from "./Postgres.ts";
import { RunnerSettings, whileDeployingServer } from "./RunnerSettings.ts";
import { runnerDockerfile } from "./Runtime.ts";
import { serviceNameOf } from "./ServiceNames.ts";

/**
 * Two runners on the swarm, for both models, on Postgres's network, on the
 * server's base image (`Runtime.ts`). Each runner holds two pools of
 * `databaseConnections` to Postgres (the cluster's and the models'
 * storage), and both runners hold theirs during a rollout.
 */
export const Pool = Layer.unwrap(
  Effect.gen(function* () {
    // Named for what it runs (`ServiceNames.ts`), at deploy and in each
    // runner alike: the gateway's address and the runners' peers are this name.
    const options = { name: yield* serviceNameOf("runner"), replicas: 2, databaseConnections: 5 };
    // Logical id `"runners"` (moved from `"Runners"` when naming the service
    // `app-peal-runner`): a new id creates the renamed service beside the old
    // one and deletes the old after, while lowercase keeps `shortLabel` as
    // `"runners"` so Effect Cluster's shard group stays `alchemy:runners`.
    if (globalThis.__ALCHEMY_RUNTIME__) {
      return ClusterDocker.SwarmPool("runners", options);
    }
    const engine = yield* Engine;
    let contextName: string | undefined;
    if (engine.context !== undefined) {
      const stack = yield* Stack;
      contextName = contextNameOf(stack);
    }
    const memoryBudget = yield* MemoryBudget;
    const dockerfile = yield* runnerDockerfile(memoryBudget);

    return ClusterDocker.SwarmPool("runners", {
      ...options,
      // The pool takes the context by its name, which `Engine` fixes
      // (`peal-<stage>`); nothing orders the runners' build after the
      // context, made in the first seconds of a deploy.
      ...(contextName === undefined ? {} : { context: contextName }),
      // The pool takes no failure: a missing `PEAL_DOCKER_HOST` has
      // already stopped the deploy at the swarm.
      network: Network.pipe(Effect.orDie),
      // With each runner's heap, its share of the server (`Memory.ts`).
      dockerfile,
    });
  }),
).pipe(
  Layer.provide(Database),
  Layer.provide(RunnerTelemetry("peal-runner")),
  // The server's settings, bound onto the runners as the Api has them.
  Layer.provide(RunnerSettings),
  Layer.orDie,
);

/**
 * Sign-in's and the invitations' mail, through the mailer the settings
 * name: Resend with `RESEND_API_KEY`, the SMTP server `SMTP_URL` names
 * otherwise (the stage's Mailpit on a developer's stage).
 */
const Mail = AuthMailLive.pipe(Layer.provide(MailerLive), Layer.orDie);

/**
 * The indexes: Postgres in the runners and the Api's container, which the
 * bundler marks as the runtime. While `alchemy deploy` plans the stack on
 * your machine the Layers are built too, and the database isn't reachable
 * from there, so the plan gets memory.
 */
const Stores = globalThis.__ALCHEMY_RUNTIME__ ? DrizzleStores : MemoryStores;

/**
 * Every model on Effect Cluster entities, on one object host and one pool:
 * every object is an entity id of the `Peal` entity, named after its model
 * (`ShortLinks.LinkAggregate/…`, `AuditLogs.LogDayAggregate/…`).
 */
export const Platform = DomainCluster.layerEntities().pipe(
  Layer.provide(Cluster.layerObjectHost("Peal", { main: import.meta.url, pool: Pool })),
);

/**
 * The models as the Api service hosts them: Better Auth on Postgres, in
 * its `auth` schema, where its sessions and accounts are kept. Its signing
 * secret is generated at the Api's deploy and kept in the stack's state.
 */
export const ApiHost = hostPeal(
  Platform,
  Stores,
  globalThis.__ALCHEMY_RUNTIME__
    ? AuthLive(
        PostgresAuthDatabase(indexDatabaseUrl).pipe(Layer.provide(IndexDrizzle), Layer.orDie),
        { mail: Mail },
      )
    : AuthLive(MemoryAuthDatabase, { mail: Mail }),
);

/**
 * The models as the runners host them. A runner serves no request, so its
 * Better Auth (which every model's session is built over) signs nothing
 * and keeps nothing: memory, with the made-up in-memory secret.
 */
export const RunnerHost = hostPeal(
  Platform,
  Stores,
  AuthLive(MemoryAuthDatabase, { secret: inMemorySecret, mail: Mail }),
);

/**
 * Everything a runner process holds: every model the server hosts and the
 * services the crons' jobs read, with product analytics beneath them
 * (built first, so released after the work that captures into it),
 * exporting their telemetry. On a runner it is built once, whichever of
 * its modules (this one, a cron's) the runner builds first
 * (`oncePerProcess`).
 */
const RunnerRuntimeTelemetry = globalThis.__ALCHEMY_RUNTIME__
  ? Layer.mergeAll(RuntimeMetricsLive(), Layer.effectDiscard(initCronMetrics))
  : Layer.empty;

const RunnerProcess = Layer.mergeAll(
  RunnerHost.models,
  RunnerHost.jobs,
  RunnerRuntimeTelemetry,
).pipe(Layer.provideMerge(ProductAnalyticsLive), Layer.provide(RunnerExporters));

/**
 * A cron's Construction phase over a job (`Docker/Crons/`). While the
 * stack deploys, it builds the jobs' services and the pool, which declare
 * the cron's resources. On a runner it builds nothing: each run borrows the
 * runner's one build of the models, which this module's default export
 * holds for as long as the runner runs. A cron that built them in its
 * Construction phase would release them when that phase ends, under every
 * entity and workflow they host.
 */
export const cronJob = <R extends Layer.Success<typeof RunnerProcess>>(
  name: string,
  definition: Job<R>,
) =>
  globalThis.__ALCHEMY_RUNTIME__
    ? // What the build reads from its Construction phase (the stack, the providers), kept for each run.
      Effect.map(Effect.context<Layer.Services<typeof RunnerProcess>>(), (construction) =>
        cronRun(name, definition).pipe(
          Effect.provide(oncePerProcess(RunnerProcess)),
          Effect.provide(construction),
        ),
      )
    : cronJobOf(name, definition).pipe(
        Effect.provide(Layer.merge(RunnerHost.jobs, Pool)),
        whileDeployingServer,
      );

/** What the runners load from `main`: the runner's one build of the models. */
export default globalThis.__ALCHEMY_RUNTIME__
  ? oncePerProcess(RunnerProcess)
  : RunnerHost.models.pipe(
      Layer.provideMerge(ProductAnalyticsLive),
      Layer.provide(RunnerExporters),
    );

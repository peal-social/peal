import * as DomainCluster from "@alchemy.run/domain/EffectCluster";
import * as Cluster from "@alchemy.run/effect-cluster";
import * as ClusterDocker from "@alchemy.run/effect-cluster/Docker";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AuthLive, inMemorySecret } from "../Auth/Auth.ts";
import { MemoryAuthDatabase, PostgresAuthDatabase } from "../Auth/AuthDatabase.ts";
import { DrizzleStores, indexDatabaseUrl } from "../DrizzleStores.ts";
import { hostPeal, MemoryStores } from "../PealLive.ts";
import { RunnerExporters, RunnerTelemetry } from "../Telemetry.ts";
import { onEngine } from "./Engine.ts";
import { Database, Network } from "./Postgres.ts";

/**
 * Two runners on the swarm, for both models, on Postgres's network. Each
 * runner holds two pools of `databaseConnections` to Postgres (the cluster's
 * and the models' storage), and both runners hold theirs during a rollout.
 */
export const Pool = Layer.unwrap(
  Effect.gen(function* () {
    const options = { replicas: 2, databaseConnections: 5 };
    if (globalThis.__ALCHEMY_RUNTIME__) {
      return ClusterDocker.SwarmPool("Runners", options);
    }
    return ClusterDocker.SwarmPool("Runners", { ...options, ...onEngine, network: Network });
  }),
).pipe(Layer.provide(Database), Layer.provide(RunnerTelemetry("peal-runner")), Layer.orDie);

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
  globalThis.__ALCHEMY_RUNTIME__ ? AuthLive(PostgresAuthDatabase(indexDatabaseUrl).pipe(Layer.orDie)) : AuthLive(MemoryAuthDatabase),
);

/**
 * The models as the runners host them. A runner serves no request, so its
 * Better Auth (which every model's session is built over) signs nothing
 * and keeps nothing: memory, with the made-up in-memory secret.
 */
export const RunnerHost = hostPeal(Platform, Stores, AuthLive(MemoryAuthDatabase, { secret: inMemorySecret }));

/** What the runners load from `main`: every model, hosted, exporting its telemetry. */
export default Layer.mergeAll(RunnerHost.shortLinks, RunnerHost.auditLogs, RunnerHost.access).pipe(
  Layer.provide(RunnerExporters),
);

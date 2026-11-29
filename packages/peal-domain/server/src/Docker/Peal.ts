import * as DomainCluster from "@alchemy.run/domain/EffectCluster";
import * as Cluster from "@alchemy.run/effect-cluster";
import * as ClusterDocker from "@alchemy.run/effect-cluster/Docker";
import * as Layer from "effect/Layer";
import { MemoryStores } from "../PealLive.ts";
import { hostPeal } from "../PealLive.ts";
import { DrizzleStores } from "../DrizzleStores.ts";

/** Postgres on the local Docker swarm: the cluster's state, and both models' indexes next to it. */
export const Database = ClusterDocker.Database("PealCluster");

/** Two runners on the local Docker swarm, for both models. */
export const Pool = ClusterDocker.SwarmPool("Runners", { replicas: 2 }).pipe(Layer.provide(Database));

/**
 * The indexes: Postgres in the runners and the Api's container, which the
 * bundler marks as the runtime. While `alchemy deploy` plans the stack on
 * your machine the Layers are built too, and the database isn't reachable
 * from there, so the plan gets memory.
 */
const Stores = globalThis.__ALCHEMY_RUNTIME__ ? DrizzleStores : MemoryStores;

/**
 * Both models on Effect Cluster entities, on one object host and one pool:
 * every object is an entity id of the `Peal` entity, named after its model
 * (`ShortLinks.ShortLinkAggregate/…`, `AuditLogs.AuditLogDayAggregate/…`).
 */
export const PealHost = hostPeal(
  DomainCluster.layerEntities().pipe(Layer.provide(Cluster.layerObjectHost("Peal", { main: import.meta.url, pool: Pool }))),
  Stores,
);

/** What the runners load from `main`: both models, hosted. */
export default Layer.mergeAll(PealHost.shortLinks, PealHost.auditLogs);

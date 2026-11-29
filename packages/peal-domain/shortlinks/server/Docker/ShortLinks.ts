import * as DomainCluster from "@alchemy.run/domain/EffectCluster";
import * as Cluster from "@alchemy.run/effect-cluster";
import * as ClusterDocker from "@alchemy.run/effect-cluster/Docker";
import * as Layer from "effect/Layer";
import { MemoryLinkIndex } from "../../src/Clicks/LinkIndex.ts";
import { PgLinkIndex } from "../PgLinkIndex.ts";
import { hostShortLinks } from "../ShortLinksLive.ts";

/** Postgres on the local Docker swarm: the cluster's state, and the link index next to it. */
export const Database = ClusterDocker.Database("ShortLinksCluster");

/** Two runners on the local Docker swarm. */
export const Pool = ClusterDocker.SwarmPool("Runners", { replicas: 2 }).pipe(Layer.provide(Database));

/**
 * The link index: Postgres in the runners and the Api's container, which
 * the bundler marks as the runtime. While `alchemy deploy` plans the stack
 * on your machine the Layer is built too, and the database isn't reachable
 * from there, so the plan gets memory.
 */
const Index = globalThis.__ALCHEMY_RUNTIME__ ? PgLinkIndex : MemoryLinkIndex;

/**
 * The short links on Effect Cluster entities, in the Docker pool. The runners
 * load this module's default export to host the model; the Api's container
 * reaches it through the pool's gateway.
 */
export default hostShortLinks(
  DomainCluster.layerEntities().pipe(
    Layer.provide(Cluster.layerObjectHost("ShortLinks", { main: import.meta.url, pool: Pool })),
  ),
  Index,
);

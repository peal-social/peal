import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DrizzleAuditLogIndex } from "./AuditLogs/DrizzleAuditLogIndex.ts";
import { migrate } from "./Migrations.ts";
import { DrizzleLinkIndex } from "./ShortLinks/DrizzleLinkIndex.ts";

/**
 * Where the indexes' Postgres is: `INDEX_DATABASE_URL` in the server's
 * container, else `CLUSTER_DATABASE_URL`, which every runner of the pool is
 * given. Both name the cluster's own database, so each projection (on the
 * runners) and its query (in the server's container) share one store.
 */
export const indexDatabaseUrl = Config.Redacted("INDEX_DATABASE_URL").pipe(
  Config.orElse(() => Config.Redacted("CLUSTER_DATABASE_URL")),
);

/**
 * Both models' indexes on Postgres, with Drizzle, once the pending
 * migrations are applied: the stores are built only after `migrate` has run,
 * so no query meets a table that is not there yet.
 */
export const DrizzleStores = Layer.mergeAll(DrizzleLinkIndex(indexDatabaseUrl), DrizzleAuditLogIndex(indexDatabaseUrl)).pipe(
  Layer.provideMerge(
    Layer.effectDiscard(migrate(indexDatabaseUrl).pipe(Effect.orDie)),
  ),
);

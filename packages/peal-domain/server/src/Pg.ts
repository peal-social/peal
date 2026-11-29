import * as PgClient from "@effect/sql-pg/PgClient";
import * as Config from "effect/Config";
import * as Layer from "effect/Layer";
import { PgAuditLogIndex } from "./AuditLogs/PgAuditLogIndex.ts";
import { PgLinkIndex } from "./ShortLinks/PgLinkIndex.ts";

/**
 * Where the indexes' Postgres is: `INDEX_DATABASE_URL` in the Api's
 * container, else `CLUSTER_DATABASE_URL`, which every runner of the pool is
 * given. Both name the cluster's own database, so each projection (on the
 * runners) and its query (in the Api's container) share one store.
 */
const url = Config.Redacted("INDEX_DATABASE_URL").pipe(Config.orElse(() => Config.Redacted("CLUSTER_DATABASE_URL")));

/**
 * Both models' indexes on one Postgres pool. No database is a defect: the
 * process cannot serve without its indexes.
 */
export const PgStores = Layer.mergeAll(PgLinkIndex, PgAuditLogIndex).pipe(
  Layer.provide(PgClient.layerConfig({ url }).pipe(Layer.orDie)),
);

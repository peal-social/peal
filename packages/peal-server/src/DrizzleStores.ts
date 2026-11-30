import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DrizzleAdsStores } from "./Ads/DrizzleStores.ts";
import { DrizzleAnalyticsStores } from "./Analytics/AnalyticsHost.ts";
import { DrizzleKeyRows } from "./Assistant/DrizzleKeyRows.ts";
import { DrizzleEntryIndex } from "./AuditLogs/DrizzleEntryIndex.ts";
import { DrizzleArticleIndex, DrizzleSiteFiles } from "./Blogs/DrizzleStores.ts";
import { MemoryAccountDirectory } from "./Inbox/AccountDirectory.ts";
import { DrizzleInboxStores } from "./Inbox/DrizzleStores.ts";
import { LegalDrizzleStores } from "./Legal/Stores.ts";
import { DrizzleAssetIndex } from "./Media/DrizzleAssetIndex.ts";
import { migrate } from "./Migrations.ts";
import { DrizzleNoticeIndex } from "./Notifications/DrizzleNoticeIndex.ts";
import { DrizzleClaimLedger, DrizzlePostIndex } from "./Publishing/DrizzleStores.ts";
import { DrizzleLinkIndex } from "./ShortLinks/DrizzleLinkIndex.ts";
import { DrizzleSignInStore, DrizzleSocialAccountIndex, DrizzleTokenRows } from "./SocialAccounts/DrizzleStores.ts";
import { WebhooksDrizzleStores } from "./Webhooks/Stores.ts";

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
 * Every model's stores on Postgres, with Drizzle, once the pending
 * migrations are applied: the stores are built only after `migrate` has run,
 * so no query meets a table that is not there yet. The inbox's directory of
 * platform accounts (which Meta's events name) is in memory until the social
 * accounts model serves each account's id at its platform.
 */
export const DrizzleStores = Layer.mergeAll(
  DrizzleLinkIndex(indexDatabaseUrl),
  DrizzleEntryIndex(indexDatabaseUrl),
  DrizzleSocialAccountIndex(indexDatabaseUrl),
  DrizzleTokenRows(indexDatabaseUrl),
  DrizzleSignInStore(indexDatabaseUrl),
  DrizzleAssetIndex(indexDatabaseUrl),
  DrizzlePostIndex(indexDatabaseUrl),
  DrizzleClaimLedger(indexDatabaseUrl),
  DrizzleInboxStores(indexDatabaseUrl),
  MemoryAccountDirectory,
  DrizzleAnalyticsStores(indexDatabaseUrl),
  DrizzleAdsStores(indexDatabaseUrl),
  DrizzleArticleIndex(indexDatabaseUrl),
  DrizzleSiteFiles(indexDatabaseUrl),
  WebhooksDrizzleStores(indexDatabaseUrl),
  DrizzleNoticeIndex(indexDatabaseUrl),
  LegalDrizzleStores(indexDatabaseUrl),
  DrizzleKeyRows(indexDatabaseUrl),
).pipe(Layer.provideMerge(Layer.effectDiscard(migrate(indexDatabaseUrl).pipe(Effect.orDie))));

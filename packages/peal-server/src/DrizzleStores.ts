import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DrizzleAdsStores } from "./Ads/DrizzleStores.ts";
import { DrizzleAnalyticsStores } from "./Analytics/AnalyticsHost.ts";
import { DrizzleKeyRows } from "./Assistant/DrizzleKeyRows.ts";
import { DrizzleEntryIndex } from "./AuditLogs/DrizzleEntryIndex.ts";
import { DrizzleStaffIndex } from "./AuditLogs/DrizzleStaffIndex.ts";
import { DrizzleApiKeySecretRows } from "./Auth/KeySecrets.ts";
import { DrizzleAutomationsStores } from "./Automations/DrizzleStores.ts";
import { DrizzleArticleIndex, DrizzleSiteFiles } from "./Blogs/DrizzleStores.ts";
import { AccountDirectoryOverIndex } from "./Inbox/AccountDirectory.ts";
import { DrizzleInboxStores } from "./Inbox/DrizzleStores.ts";
import { LegalDrizzleStores } from "./Legal/Stores.ts";
import { DrizzleAssetIndex } from "./Media/DrizzleAssetIndex.ts";
import { migrate } from "./Migrations.ts";
import { DrizzleNoticeIndex } from "./Notifications/DrizzleNoticeIndex.ts";
import { DrizzleIdempotencyKeys } from "./Public/DrizzleIdempotencyKeys.ts";
import { DrizzleRateWindows } from "./Public/DrizzleRateWindows.ts";
import { DrizzleWorkspaceLimits } from "./Public/DrizzleWorkspaceLimits.ts";
import { DrizzleClaimLedger, DrizzlePostIndex } from "./Publishing/DrizzleStores.ts";
import { SharedDrizzleLive } from "./SharedDrizzle.ts";
import { DrizzleLinkIndex } from "./ShortLinks/DrizzleLinkIndex.ts";
import {
  DrizzleDataDeletions,
  DrizzleOAuthAppsRows,
  DrizzleSignInStore,
  DrizzleSocialAccountIndex,
  DrizzleTokenRows,
} from "./SocialAccounts/DrizzleStores.ts";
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
 * One bounded Drizzle/Postgres pool shared by every store, readiness probe,
 * cluster health query, and auth secondary storage in a server process.
 * Exporting a single Layer constant lets Effect's Layer MemoMap open at most
 * one pool per process even when provided across sibling Layers.
 */
export const IndexDrizzle = SharedDrizzleLive(indexDatabaseUrl).pipe(Layer.orDie);

/**
 * Every model's stores on Postgres, with Drizzle, once the pending
 * migrations are applied: the stores are built only after `migrate` has run,
 * so no query meets a table that is not there yet.
 */
export const DrizzleStores = Layer.mergeAll(
  DrizzleLinkIndex(indexDatabaseUrl),
  DrizzleEntryIndex(indexDatabaseUrl),
  DrizzleStaffIndex(indexDatabaseUrl),
  // The inbox's directory of platform accounts (which Meta's events name) reads the social accounts' index.
  AccountDirectoryOverIndex.pipe(Layer.provideMerge(DrizzleSocialAccountIndex(indexDatabaseUrl))),
  DrizzleTokenRows(indexDatabaseUrl),
  DrizzleOAuthAppsRows(indexDatabaseUrl),
  DrizzleSignInStore(indexDatabaseUrl),
  DrizzleDataDeletions(indexDatabaseUrl),
  DrizzleAssetIndex(indexDatabaseUrl),
  DrizzlePostIndex(indexDatabaseUrl),
  DrizzleClaimLedger(indexDatabaseUrl),
  DrizzleInboxStores(indexDatabaseUrl),
  DrizzleAnalyticsStores(indexDatabaseUrl),
  DrizzleAdsStores(indexDatabaseUrl),
  DrizzleAutomationsStores(indexDatabaseUrl),
  DrizzleArticleIndex(indexDatabaseUrl),
  DrizzleSiteFiles(indexDatabaseUrl),
  WebhooksDrizzleStores(indexDatabaseUrl),
  DrizzleNoticeIndex(indexDatabaseUrl),
  LegalDrizzleStores(indexDatabaseUrl),
  DrizzleKeyRows(indexDatabaseUrl),
  DrizzleApiKeySecretRows(indexDatabaseUrl),
  DrizzleRateWindows(indexDatabaseUrl),
  DrizzleIdempotencyKeys(indexDatabaseUrl),
  DrizzleWorkspaceLimits(indexDatabaseUrl),
).pipe(
  Layer.provideMerge(IndexDrizzle),
  Layer.provideMerge(indexDatabaseUrl.pipe(migrate, Effect.orDie, Layer.effectDiscard)),
);

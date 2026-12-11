import * as Effect from "effect/Effect";
import MediaOrphanSweepLive from "../Media/OrphanSweepCron.ts";
import AdsPurgeLive from "./Crons/AdsPurge.ts";
import AdsSweepLive from "./Crons/AdsSweep.ts";
import AnalyticsExternalSyncLive from "./Crons/AnalyticsExternalSync.ts";
import AnalyticsPurgeLive from "./Crons/AnalyticsPurge.ts";
import AutomationsTickLive from "./Crons/AutomationsTick.ts";
import BillingReconciliationLive from "./Crons/BillingReconciliation.ts";
import IdempotencyPurgeLive from "./Crons/IdempotencyPurge.ts";
import InboxCommentsSweepLive from "./Crons/InboxCommentsSweep.ts";
import InboxMessagesSweepLive from "./Crons/InboxMessagesSweep.ts";
import InboxRetentionLive from "./Crons/InboxRetention.ts";
import InboxReviewsSweepLive from "./Crons/InboxReviewsSweep.ts";
import PostFirstLinesLive from "./Crons/PostFirstLines.ts";
import QuotaPruneLive from "./Crons/QuotaPrune.ts";
import SignInsPurgeLive from "./Crons/SignInsPurge.ts";
import WebhooksSettleLive from "./Crons/WebhooksSettle.ts";

/**
 * Every cron of the server, each its own module (a cron's `main` is the
 * module whose default export it is), on the runners' pool: the inbox's
 * three sweeps and its retention, analytics' and the ads' retention, the
 * ads' sweep, the connect flow's sign-ins, the public API's idempotency
 * records, the posts index's first lines, the webhooks' vault and the
 * media folder's orphans.
 * The App stack yields `deployCrons`.
 */
export const crons = [
  InboxCommentsSweepLive,
  InboxReviewsSweepLive,
  InboxMessagesSweepLive,
  InboxRetentionLive,
  AnalyticsPurgeLive,
  AnalyticsExternalSyncLive,
  AdsSweepLive,
  AdsPurgeLive,
  SignInsPurgeLive,
  QuotaPruneLive,
  IdempotencyPurgeLive,
  PostFirstLinesLive,
  WebhooksSettleLive,
  BillingReconciliationLive,
  AutomationsTickLive,
  MediaOrphanSweepLive,
] as const;

/**
 * Deploys every cron: a cron declared with `.make` is a resource of the
 * Layer it returns, declared when that Layer is built in the stack.
 */
export const deployCrons = Effect.forEach(crons, (cron) => Effect.void.pipe(Effect.provide(cron)), {
  concurrency: 1,
  discard: true,
});

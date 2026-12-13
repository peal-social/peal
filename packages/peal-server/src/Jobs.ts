import * as Clock from "effect/Clock";
import { ClusterCron } from "effect/cluster";
import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Schedule from "effect/Schedule";
import { runDueAdRules } from "peal-domain-automations/AdRuleEngine";
import { expireDueApprovals, tickScheduledAutomations } from "peal-domain-automations/Engine";
import { runDueSequenceSteps } from "peal-domain-automations/SequenceEngine";
import { runDueWorkflowExecutions } from "peal-domain-automations/WorkflowEngine";
import { purge as adsPurge, sweep as adsSweep } from "./Ads/Sweep.ts";
import {
  ExternalSync,
  externalSyncSchedule as analyticsExternalSyncSchedule,
} from "./Analytics/ExternalSync.ts";
import {
  purgeAt as analyticsPurge,
  purgeSchedule as analyticsPurgeSchedule,
} from "./Analytics/Purge.ts";
import { sweepBroadcasts } from "./Inbox/BroadcastRunner.ts";
import { purgeInbox, sweepComments, sweepMessages, sweepReviews } from "./Inbox/Sweeps.ts";
import { SignInStore } from "./Platforms/Connect/SignInStore.ts";
import { QuotaLedgerFromConfig } from "./Platforms/Google/DrizzleQuotaLedger.ts";
import { QuotaLedger } from "./Platforms/Google/Quota.ts";
import { conversationsBucket } from "./Platforms/Meta/MetaInbox.ts";
import { runStripeReconciliation } from "./ProductAnalytics/StripeReconciliationRunner.ts";
import { IdempotencyKeys } from "./Public/Idempotency.ts";
import { fillPostFirstLines } from "./Publishing/FirstLines.ts";
import { settleAll as settleWebhookSecrets } from "./Webhooks/Issue.ts";

/**
 * A job the server runs on a schedule: on the cluster, a `Cluster.Cron`
 * (one module each under `Docker/Crons/`, once per scheduled time across
 * every runner); in the local entry, a fiber on the same schedule
 * (`LocalJobs`); and, with `PEAL_TEST_ROUTES=on`, at once through
 * `POST /test/jobs/<name>` (`TestRoutes.ts`).
 */
export interface Job<R> {
  /** A cron expression, read in UTC. */
  readonly cron: string;
  /** A run due longer ago than this (an outage) is skipped: the next one does the same work. */
  readonly skipIfOlderThan: Duration.Input;
  readonly run: (now: DateTime.Utc) => Effect.Effect<unknown, never, R>;
}

const job = <R>(definition: Job<R>): Job<R> => definition;

/** The connect flow's sign-in state, kept 15 minutes: what expired is deleted hourly. */
const purgeSignIns = (now: DateTime.Utc) =>
  Effect.gen(function* () {
    const store = yield* SignInStore;
    return yield* store.purge(now);
  });

/**
 * The public API's idempotency records past their time, purged hourly: a
 * finished request's answer 24 hours on, its record 30 days on, a lease its
 * process left behind, and records from before they named a workspace.
 */
const purgeIdempotencyKeys = (now: DateTime.Utc) =>
  Effect.flatMap(IdempotencyKeys, (store) => store.purge(DateTime.toDateUtc(now))).pipe(
    Effect.tap((removed) =>
      Effect.logInfo("The expired idempotency records were deleted").pipe(
        Effect.annotateLogs({ removed }),
      ),
    ),
  );

/**
 * The server's quota ledger past what it still counts, pruned hourly: the
 * Conversations API's seconds after a minute, the secret sign-ins' hours
 * after two, LinkedIn's and Google's days after three.
 */
const pruneQuotas = (now: DateTime.Utc): Effect.Effect<void> =>
  Effect.gen(function* () {
    const ledger = yield* Effect.flatMap(Layer.build(QuotaLedgerFromConfig), (built) =>
      Effect.provide(Effect.service(QuotaLedger), built),
    );
    const at = (hours: number) => DateTime.formatIso(DateTime.subtract(now, { hours }));
    yield* ledger.prune({
      bucketPrefix: conversationsBucket,
      before: String(Math.floor(DateTime.toEpochMillis(now) / 1000) - 60).padStart(12, "0"),
    });
    yield* ledger.prune({ bucketPrefix: "connect.secret:", before: at(2).slice(0, 13) });
    yield* ledger.prune({ bucketPrefix: "linkedin.", before: at(72).slice(0, 10) });
    yield* ledger.prune({ bucketPrefix: "youtube.", before: at(72).slice(0, 10) });
    yield* ledger.prune({ bucketPrefix: "inbox.follow:", before: at(72).slice(0, 10) });
  }).pipe(Effect.scoped, Effect.orDie);

/**
 * The webhooks' vault settled with the model, and how it went in the
 * runners' log: a warning when an endpoint could not be settled, which
 * the next run asks again, so one that never settles shows every day.
 */
const settleWebhooks = settleWebhookSecrets.pipe(
  Effect.tap((outcome) =>
    (outcome.failed > 0 ? Effect.logWarning : Effect.logInfo)(
      "The webhooks' vault was settled",
    ).pipe(
      Effect.annotateLogs({
        settled: outcome.settled,
        failed: outcome.failed,
        stopped: outcome.stopped,
      }),
    ),
  ),
);

/**
 * Every scheduled job of the server's models. The media folder's orphan
 * sweep has its own cron module (`Media/OrphanSweepCron.ts`): it needs the
 * bucket and the folder's owner marker, which only a server on S3 has.
 */
export const jobs = {
  inboxComments: job({ cron: "* * * * *", skipIfOlderThan: "1 minute", run: sweepComments }),
  inboxReviews: job({ cron: "27 * * * *", skipIfOlderThan: "40 minutes", run: sweepReviews }),
  inboxMessages: job({
    cron: "* * * * *",
    skipIfOlderThan: "1 minute",
    run: (now) =>
      Effect.all([sweepMessages(now), sweepBroadcasts(now)], { concurrency: 1, discard: true }),
  }),
  inboxRetention: job({ cron: "47 * * * *", skipIfOlderThan: "1 hour", run: purgeInbox }),
  analyticsPurge: job({
    cron: analyticsPurgeSchedule,
    skipIfOlderThan: "1 day",
    run: analyticsPurge,
  }),
  analyticsExternalSync: job({
    cron: analyticsExternalSyncSchedule,
    skipIfOlderThan: "6 hours",
    run: (now) => Effect.flatMap(ExternalSync, (sync) => sync.syncAll(now)),
  }),
  adsSweep: job({
    cron: "*/10 * * * *",
    skipIfOlderThan: "10 minutes",
    run: (now) => adsSweep(DateTime.toDateUtc(now)).pipe(Effect.orDie),
  }),
  adsPurge: job({
    cron: "0 4 * * *",
    skipIfOlderThan: "1 day",
    run: (now) => adsPurge(DateTime.toDateUtc(now)).pipe(Effect.orDie),
  }),
  signInsPurge: job({ cron: "11 * * * *", skipIfOlderThan: "1 hour", run: purgeSignIns }),
  quotaPrune: job({ cron: "13 * * * *", skipIfOlderThan: "1 hour", run: pruneQuotas }),
  idempotencyPurge: job({
    cron: "17 * * * *",
    skipIfOlderThan: "1 hour",
    run: purgeIdempotencyKeys,
  }),
  /** The posts index's first lines kept before it kept them, filled from each post until none is left (`Publishing/FirstLines.ts`). */
  postFirstLines: job({
    cron: "*/10 * * * *",
    skipIfOlderThan: "10 minutes",
    run: fillPostFirstLines,
  }),
  /** The webhooks' vault, settled with the model daily: what a server that draws nothing left pending (`Webhooks/Issue.ts`). */
  webhooksSettle: job({ cron: "37 3 * * *", skipIfOlderThan: "1 day", run: () => settleWebhooks }),
  /** Daily Stripe <-> PostHog <-> Billing domain revenue, subscription, and meter reconciliation. */
  billingReconciliation: job({
    cron: "17 4 * * *",
    skipIfOlderThan: "1 day",
    run: runStripeReconciliation,
  }),
  /** Scheduled automations, sequence steps, workflow timers, and ad rules evaluated every 5 minutes. */
  automationsTick: job({
    cron: "*/5 * * * *",
    skipIfOlderThan: "5 minutes",
    run: (now) =>
      Effect.all(
        [
          tickScheduledAutomations(now),
          runDueSequenceSteps(now),
          runDueWorkflowExecutions(now),
          runDueAdRules(now),
          expireDueApprovals(now),
        ],
        {
          concurrency: 1,
          discard: true,
        },
      ),
  }),
} as const;

export type JobName = keyof typeof jobs;

/** What every job reads: the services `hostPeal`'s `jobs` gives. */
export type JobServices = (typeof jobs)[JobName] extends Job<infer R> ? R : never;

/** Every cron job name emitted to metrics, including the S3 orphan sweep. */
export const allCronNames = [...(Object.keys(jobs) as Array<JobName>), "mediaOrphanSweep"] as const;

export type CronName = (typeof allCronNames)[number];

/**
 * When each cron last finished a run, in seconds since the epoch, by
 * `cron`: a state the Telemetry stack's monitors read in Axiom.
 */
export const cronLastSuccess = Metric.gauge("peal.cron.last_success", {
  description: "When a cron's job last finished a run, in seconds since the epoch",
});

/**
 * Cron execution outcomes (`ok` | `failed`), by `cron` and `outcome`.
 * Initialized to 0 on runner startup (`initCronMetrics`) so fresh stages and
 * runner restarts never go blind waiting for historical offsets.
 */
export const cronRuns = Metric.counter("peal.cron.runs", {
  description: "Count of scheduled cron executions by cron name and outcome",
  incremental: true,
});

/** Duration of each scheduled cron execution, in seconds, by `cron`. */
export const cronDuration = Metric.histogram("peal.cron.duration", {
  description: "Duration of scheduled cron executions in seconds",
  boundaries: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15, 30, 60, 180],
});

/** Records a cron execution outcome and duration. */
export const recordCronRun = (
  name: string,
  outcome: "ok" | "failed",
  durationMs: number,
): Effect.Effect<void> =>
  Effect.all(
    [
      Metric.update(Metric.withAttributes(cronRuns, { cron: name, outcome }), 1),
      Metric.update(
        Metric.withAttributes(cronDuration, { cron: name }),
        Math.max(0, durationMs) / 1000,
      ),
    ],
    { concurrency: 1, discard: true },
  );

/**
 * Seeds `peal.cron.runs` with zero increments for every known cron on startup
 * so monitoring queries see active series immediately after a fresh deploy or
 * runner restart rather than returning empty series.
 */
export const initCronMetrics: Effect.Effect<void> = Effect.forEach(
  allCronNames,
  (cron) =>
    Effect.all(
      [
        Metric.update(Metric.withAttributes(cronRuns, { cron, outcome: "ok" }), 0),
        Metric.update(Metric.withAttributes(cronRuns, { cron, outcome: "failed" }), 0),
      ],
      { concurrency: 1, discard: true },
    ),
  { concurrency: 1, discard: true },
);

/**
 * One run of a cron's job, at the time it was scheduled for. A failed run
 * is logged by name and counted in {@link cronRuns}: the next one runs
 * anyway. A run that finished sets {@link cronLastSuccess} and increments
 * {@link cronRuns}.
 */
export const cronRun = <R>(name: string, definition: Job<R>) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    const time = yield* ClusterCron.CurrentScheduledTime;
    const result = yield* definition
      .run(DateTime.makeUnsafe(time.epochMilliseconds))
      .pipe(
        Effect.tapCause(() =>
          Effect.flatMap(Clock.currentTimeMillis, (ended) =>
            recordCronRun(name, "failed", Math.max(0, ended - started)),
          ),
        ),
      );
    const ended = yield* Clock.currentTimeMillis;
    const now = yield* DateTime.now;
    yield* Effect.all(
      [
        Metric.update(
          Metric.withAttributes(cronLastSuccess, { cron: name }),
          Math.floor(DateTime.toEpochMillis(now) / 1000),
        ),
        recordCronRun(name, "ok", Math.max(0, ended - started)),
      ],
      { concurrency: 1, discard: true },
    );

    return result;
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning(`The job ${name} failed`, cause)),
    Effect.asVoid,
  );

/**
 * A cron's Construction phase over a job: its services resolved once, then
 * the job at each time it was scheduled for, with nothing left to provide.
 */
export const cronJobOf = <R>(name: string, definition: Job<R>) =>
  Effect.map(Effect.context<R>(), (services) =>
    cronRun(name, definition).pipe(Effect.provide(services)),
  );

/** Runs a job now, as its schedule would: what the test route calls. */
export const runNow = (name: JobName) =>
  Effect.flatMap(DateTime.now, (now) => (jobs[name] as Job<JobServices>).run(now)).pipe(
    Effect.asVoid,
  );

/**
 * Every job in the local entry, each in a fiber on its own schedule, for as
 * long as the server runs: the local entry has no cluster, so no cron. A
 * run that fails is logged and the schedule goes on.
 */
export const LocalJobs = Layer.effectDiscard(
  Effect.forEach(
    Object.entries(jobs) as ReadonlyArray<[JobName, Job<JobServices>]>,
    ([name, definition]) =>
      Effect.flatMap(DateTime.now, (now) => definition.run(now)).pipe(
        Effect.catchCause((cause) => Effect.logWarning(`The job ${name} failed`, cause)),
        Effect.repeat(Schedule.cron(definition.cron)),
        Effect.forkScoped,
      ),
    { concurrency: 1, discard: true },
  ),
);

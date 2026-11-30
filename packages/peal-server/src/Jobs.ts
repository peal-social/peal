import { ClusterCron } from "effect/cluster";
import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { purge as adsPurge, sweep as adsSweep } from "./Ads/Sweep.ts";
import { purgeAt as analyticsPurge, purgeSchedule as analyticsPurgeSchedule } from "./Analytics/Purge.ts";
import { purgeInbox, sweepComments, sweepMessages, sweepReviews } from "./Inbox/Sweeps.ts";
import { SignInStore } from "./Platforms/Connect/SignInStore.ts";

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
 * Every scheduled job of the server's models. The media folder's orphan
 * sweep has its own cron module (`Media/OrphanSweepCron.ts`): it needs the
 * bucket and the folder's owner marker, which only a server on S3 has.
 */
export const jobs = {
  inboxComments: job({ cron: "2-59/10 * * * *", skipIfOlderThan: "8 minutes", run: sweepComments }),
  inboxReviews: job({ cron: "27 * * * *", skipIfOlderThan: "40 minutes", run: sweepReviews }),
  inboxMessages: job({ cron: "* * * * *", skipIfOlderThan: "1 minute", run: sweepMessages }),
  inboxRetention: job({ cron: "47 * * * *", skipIfOlderThan: "1 hour", run: purgeInbox }),
  analyticsPurge: job({ cron: analyticsPurgeSchedule, skipIfOlderThan: "1 day", run: analyticsPurge }),
  adsSweep: job({
    cron: "*/10 * * * *",
    skipIfOlderThan: "10 minutes",
    run: (now) => adsSweep(new Date(DateTime.toEpochMillis(now))).pipe(Effect.orDie),
  }),
  adsPurge: job({
    cron: "0 4 * * *",
    skipIfOlderThan: "1 day",
    run: (now) => adsPurge(new Date(DateTime.toEpochMillis(now))).pipe(Effect.orDie),
  }),
  signInsPurge: job({ cron: "11 * * * *", skipIfOlderThan: "1 hour", run: purgeSignIns }),
} as const;

export type JobName = keyof typeof jobs;

/** What every job reads: the services `hostPeal`'s `jobs` gives. */
export type JobServices = (typeof jobs)[JobName] extends Job<infer R> ? R : never;

/**
 * One run of a cron's job, at the time it was scheduled for. A failed run
 * is logged by name: the next one runs anyway.
 */
export const cronRun = <R>(name: string, definition: Job<R>) =>
  Effect.gen(function* () {
    const time = yield* ClusterCron.CurrentScheduledTime;
    return yield* definition.run(DateTime.makeUnsafe(time.epochMilliseconds));
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning(`The job ${name} failed`, cause)),
    Effect.asVoid,
  );

/**
 * A cron's Construction phase over a job: its services resolved once, then
 * the job at each time it was scheduled for, with nothing left to provide.
 */
export const cronJobOf = <R>(name: string, definition: Job<R>) =>
  Effect.map(Effect.context<R>(), (services) => cronRun(name, definition).pipe(Effect.provide(services)));

/** Runs a job now, as its schedule would: what the test route calls. */
export const runNow = (name: JobName) =>
  Effect.flatMap(DateTime.now, (now) => (jobs[name] as Job<JobServices>).run(now)).pipe(Effect.asVoid);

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
    { discard: true },
  ),
);

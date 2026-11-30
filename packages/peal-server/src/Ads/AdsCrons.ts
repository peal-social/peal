import * as Cluster from "@alchemy.run/effect-cluster";
import { ClusterCron } from "effect/cluster";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { purge, sweep } from "./Sweep.ts";

/**
 * The sweep that reads what the networks hold of each connected ad
 * account, every ten minutes, a batch at a time (`Sweep.ts`). Declared
 * bare: the wiring gives it its schedule and pool with
 * `AdsSweep.make({ main, cron: "*\/10 * * * *", skipIfOlderThan: "10 minutes" }, sweepJob.pipe(...))`.
 */
export class AdsSweep extends Cluster.Cron<AdsSweep>()("AdsSweep") {}

/** The retention sweep of the days read, once a day (`0 4 * * *`). */
export class AdsPurge extends Cluster.Cron<AdsPurge>()("AdsPurge") {}

/**
 * A cron's implementation over one of the sweeps: resolves what it reads
 * once per runner (the `sweeping` services `hostAds` answers), and returns
 * the job, which runs at the time it was scheduled for.
 */
const jobOf = <A, E, R>(run: (now: Date) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<R>();
    return Effect.gen(function* () {
      const scheduled = yield* ClusterCron.CurrentScheduledTime;
      yield* run(new Date(DateTime.toEpochMillis(scheduled))).pipe(Effect.provide(context), Effect.asVoid);
    });
  });

export const sweepJob = jobOf(sweep);
export const purgeJob = jobOf(purge);
